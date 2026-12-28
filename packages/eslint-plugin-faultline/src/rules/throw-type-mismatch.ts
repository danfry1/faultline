import type { TSESTree } from '@typescript-eslint/utils';
import type { Type } from '@typescript/native/sync';
import { analyzeCatch, isCaughtValue } from '../utils/catch-clause';
import { canHaveMembers, errorTags, isAny, thrownTags } from '../utils/type-analysis';
import type { Question } from '../utils/type-analysis';
import { callbackExit, declaredRejections, nameOf, rejectingParts } from '../utils/rejections';
import type { Rejecting } from '../utils/rejections';
import { addToSources } from '../utils/suggestions';
import { createRule } from '../utils/create-rule';
import { ts } from '../utils/compiler';
import { getTypeServices } from '../utils/type-services';

type FunctionNode =
  | TSESTree.FunctionDeclaration
  | TSESTree.FunctionExpression
  | TSESTree.ArrowFunctionExpression;

function isFunction(node: TSESTree.Node): node is FunctionNode {
  return (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
  );
}

function enclosingFunction(node: TSESTree.Node): FunctionNode | undefined {
  let current: TSESTree.Node | undefined = node;
  while (current && !isFunction(current)) current = current.parent;
  return current;
}

/**
 * The function whose caller gets the errors of `node`, and where they surface in it: not at `at`
 * if that is in a callback given to `Promise.all(ids.map(…))`.
 */
function receivingFunction(
  node: TSESTree.Node,
  at?: TSESTree.Node,
): { readonly fn: FunctionNode; readonly at: TSESTree.Node | undefined } | undefined {
  const fn = enclosingFunction(node);
  const exit = fn && callbackExit(fn);
  if (exit) return receivingFunction(exit.list, at ?? exit.awaited);
  return fn && { fn, at };
}

/** Arguments whose type cannot be `any`, or that have none of their own. */
const NEVER_ANY = new Set<string>([
  'ArrayExpression',
  'ArrowFunctionExpression',
  'FunctionExpression',
  'Literal',
  'ObjectExpression',
  'SpreadElement',
  'TemplateLiteral',
]);

/** Something whose error reaches the caller of `fn`, unless a catch around `at` handles it. */
interface Failure {
  readonly source: Rejecting;
  readonly fn: FunctionNode;
  readonly at: TSESTree.Node | undefined;
}

export const throwTypeMismatch = createRule({
  name: 'throw-type-mismatch',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Ensures a function that declares the errors it throws does not throw others.',
    },
    messages: {
      mismatch:
        'Thrown error "{{thrownTag}}" is not one of the errors this function declares: [{{declaredTags}}].',
      undeclaredThrow:
        'Function declares that it throws [{{declaredTags}}] but this throw statement could not be verified. Consider using a typed error factory.',
      transitiveError:
        '{{source}} can throw [{{undeclaredTags}}] which are not declared in this function\'s errors [{{declaredTags}}]. Declare or catch them.',
      addToThrows: 'Add {{errors}} to the errors that it declares',
    },
    hasSuggestions: true,
    schema: [],
  },
  create(context) {
    const opened = getTypeServices(context);
    if (!opened) return {};
    const services = opened;
    const { checker, toTs, ask } = services;

    /** What declares the errors of a function, the most specific first. */
    function declarations(fn: FunctionNode): Question<Type | undefined>[] {
      const node = toTs(fn);
      const { parent } = fn;
      const questions: Question<Type | undefined>[] = [];

      // throws(Errors, async () => …) declares them on what it returns
      if (parent?.type === 'CallExpression' && nameOf(parent.callee) === 'throws') {
        questions.push(checker.getTypeAtLocation.gen(toTs(parent)));
      }
      // The type expected here, e.g. of a variable or a class property
      if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) questions.push(checker.getContextualType.gen(node));
      questions.push(checker.getTypeAtLocation.gen(node));
      return questions;
    }

    function* tagsDeclaredBy(declaration: Question<Type | undefined>): Question<string[]> {
      const type = yield* declaration;
      if (!type || !canHaveMembers(type)) return [];
      return yield* thrownTags(checker, yield* type.getCallSignatures.gen());
    }

    /** The error tags that functions declare, for those that declare any. */
    function declaredTags(functions: ReadonlySet<FunctionNode>): Map<FunctionNode, string[]> {
      const questions = [...functions].flatMap((fn) =>
        declarations(fn).map((declaration) => ({ fn, tags: tagsDeclaredBy(declaration) })),
      );
      const answers = ask(questions.map(({ tags }) => tags));
      const declared = new Map<FunctionNode, string[]>();
      questions.forEach(({ fn }, i) => {
        const tags = answers[i];
        if (tags && tags.length > 0 && !declared.has(fn)) declared.set(fn, tags);
      });
      return declared;
    }

    /** Whether an error with this tag, thrown at `node`, is dealt with inside the same function. */
    function isCaught(node: TSESTree.Node, tag: string): boolean {
      let child = node;
      while (child.parent) {
        if (isFunction(child)) {
          const awaited = callbackExit(child)?.awaited;
          if (!awaited) return false;
          child = awaited;
        }
        const { parent } = child;
        if (!parent) return false;
        if (parent.type === 'TryStatement' && parent.block === child && parent.handler) {
          const { rethrows, testedTags } = analyzeCatch(
            { node: parent.handler, param: parent.handler.param, body: parent.handler.body },
            context.sourceCode.visitorKeys,
            services,
          );
          if (!rethrows || testedTags.has(tag)) return true;
        }
        child = parent;
      }
      return false;
    }

    /** What the overload being called throws, or every overload if an `any` argument could match them all. */
    function* tagsThrownBy(call: TSESTree.CallExpression): Question<string[]> {
      const args = call.arguments.filter((arg) => !NEVER_ANY.has(arg.type)).map(toTs);
      const types = args.length > 0 ? yield* checker.getTypeAtLocation.gen(args) : [];
      const signatures = types.some(isAny)
        ? yield* (yield* checker.getTypeAtLocation.gen(toTs(call.callee))).getCallSignatures.gen()
        : [yield* checker.getResolvedSignature.gen(toTs(call))];
      return yield* thrownTags(checker, signatures);
    }

    const nameOfSource = ({ kind, node }: Rejecting): string => {
      if (kind === 'list') return 'A promise in this list';
      return kind === 'call' ? `${nameOf(node.callee) ?? 'callee'}()` : (nameOf(node) ?? 'This promise');
    };

    /** Adds errors to `throws(…)`. Other declarations, such as an interface, may have more users. */
    const suggestDeclaring = (fn: FunctionNode, tags: readonly string[]) => {
      const { parent } = fn;
      if (parent?.type !== 'CallExpression' || nameOf(parent.callee) !== 'throws' || parent.arguments[1] !== fn) return [];
      return addToSources(context.sourceCode, services, parent.arguments[0], tags, 'addToThrows');
    };

    function checkFailure({ source, fn, at }: Failure, thrown: readonly string[], declaredTags: readonly string[]): void {
      const undeclaredTags = thrown.filter((tag) => !declaredTags.includes(tag) && !(at && isCaught(at, tag)));

      if (undeclaredTags.length > 0) {
        context.report({
          node: source.node,
          messageId: 'transitiveError',
          data: {
            source: nameOfSource(source),
            undeclaredTags: undeclaredTags.join(', '),
            declaredTags: declaredTags.join(', '),
          },
          suggest: suggestDeclaring(fn, undeclaredTags),
        });
      }
    }

    function checkThrow(node: TSESTree.Node, fn: FunctionNode, thrown: readonly string[], declaredTags: readonly string[]): void {
      if (thrown.length > 0) {
        const undeclared = thrown.filter((tag) => !declaredTags.includes(tag) && !isCaught(node, tag));
        if (undeclared.length > 0) {
          context.report({
            node,
            messageId: 'mismatch',
            data: { thrownTag: undeclared.join(', '), declaredTags: declaredTags.join(', ') },
            suggest: suggestDeclaring(fn, undeclared),
          });
        }
      } else if (node.type === 'NewExpression' || node.type === 'Literal' || node.type === 'Identifier') {
        // The tag is unknown: `new Error()`, a literal, or a variable of type unknown. A call
        // is not reported, as it might be a factory that cannot be resolved.
        context.report({ node, messageId: 'undeclaredThrow', data: { declaredTags: declaredTags.join(', ') } });
      }
    }

    function* typeTags(thrown: TSESTree.Node): Question<string[]> {
      return yield* errorTags(checker, yield* checker.getTypeAtLocation.gen(toTs(thrown)));
    }

    const failures: Failure[] = [];
    const throws: { readonly argument: TSESTree.Node; readonly fn: FunctionNode }[] = [];

    /** `at` is where the error surfaces, or `undefined` if no catch in this function can see it. */
    function addFailures(expression: TSESTree.Node, at?: TSESTree.Node): void {
      const receiver = receivingFunction(expression, at);
      if (!receiver) return;
      for (const source of rejectingParts(expression)) {
        failures.push({ source, ...receiver });
      }
    }

    return {
      ThrowStatement(node: TSESTree.ThrowStatement) {
        if (!node.argument || isCaughtValue(node.argument)) return;
        const receiver = receivingFunction(node);
        if (receiver) throws.push({ argument: node.argument, fn: receiver.fn });
      },

      // Errors of awaited and returned promises propagate to the caller of this function

      AwaitExpression(node: TSESTree.AwaitExpression) {
        addFailures(node.argument, node);
      },

      // A promise returned without await is not caught by a surrounding try
      ReturnStatement(node: TSESTree.ReturnStatement) {
        if (node.argument) addFailures(node.argument);
      },

      ArrowFunctionExpression(node: TSESTree.ArrowFunctionExpression) {
        if (node.body.type !== 'BlockStatement') addFailures(node.body);
      },

      'Program:exit'() {
        const thrown = ask(failures.map(({ source }) =>
          source.kind === 'call' ? tagsThrownBy(source.node) : declaredRejections(services, source)));
        // Most of them throw no typed error, so most functions need no look
        const failing = failures.flatMap((failure, i) => (thrown[i]?.length ? [{ failure, tags: thrown[i] }] : []));
        const declared = declaredTags(new Set([...failing.map(({ failure }) => failure.fn), ...throws.map(({ fn }) => fn)]));

        for (const { failure, tags } of failing) {
          const declaredHere = declared.get(failure.fn);
          if (declaredHere) checkFailure(failure, tags, declaredHere);
        }

        const checkedThrows = throws.filter(({ fn }) => declared.has(fn));
        const thrownHere = ask(checkedThrows.map(({ argument }) => typeTags(argument)));
        checkedThrows.forEach(({ argument, fn }, i) => checkThrow(argument, fn, thrownHere[i] ?? [], declared.get(fn) ?? []));
      },
    };
  },
});
