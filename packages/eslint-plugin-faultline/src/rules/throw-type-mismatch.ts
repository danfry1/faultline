import type { TSESTree } from '@typescript-eslint/utils';
import type { Type } from '@typescript/native/sync';
import { analyzeCatch, isRethrow } from '../utils/catch-clause';
import { canHaveMembers, errorTags, isAny, thrownTags } from '../utils/type-analysis';
import type { Question } from '../utils/type-analysis';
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

/** A call whose error reaches the caller of `fn`, unless a catch around `at` handles it. */
interface Call {
  readonly call: TSESTree.CallExpression;
  readonly fn: FunctionNode;
  readonly at: TSESTree.Node | undefined;
}

const nameOf = (callee: TSESTree.Node): string | undefined =>
  callee.type === 'Identifier'
    ? callee.name
    : callee.type === 'MemberExpression' && callee.property.type === 'Identifier'
      ? callee.property.name
      : undefined;

/** `Promise.all([...])` and `Promise.race([...])` reject with the error of any element. */
function promiseListElements(call: TSESTree.CallExpression): TSESTree.Node[] | undefined {
  const { callee } = call;
  const isList =
    callee.type === 'MemberExpression' &&
    callee.object.type === 'Identifier' &&
    callee.object.name === 'Promise' &&
    ['all', 'race'].includes(nameOf(callee) ?? '');
  const [list] = call.arguments;
  let inner: TSESTree.Node | undefined = list;
  while (inner?.type === 'TSAsExpression') inner = inner.expression;
  return isList && inner?.type === 'ArrayExpression'
    ? inner.elements.filter((element) => element !== null)
    : undefined;
}

/** The calls whose rejection becomes the rejection of `node`. Nested awaits are visited on their own. */
function rejectingCalls(node: TSESTree.Node): TSESTree.CallExpression[] {
  switch (node.type) {
    case 'CallExpression':
      return promiseListElements(node)?.flatMap(rejectingCalls) ?? [node];
    case 'ConditionalExpression':
      return [node.consequent, node.alternate].flatMap(rejectingCalls);
    case 'LogicalExpression':
      return [node.left, node.right].flatMap(rejectingCalls);
    case 'TSAsExpression':
    case 'TSNonNullExpression':
    case 'TSSatisfiesExpression':
    case 'ChainExpression':
      return rejectingCalls(node.expression);
    default:
      return [];
  }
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
        '{{calleeName}}() can throw [{{undeclaredTags}}] which are not declared in this function\'s errors [{{declaredTags}}]. Declare or catch them.',
    },
    schema: [],
  },
  create(context) {
    const services = getTypeServices(context);
    if (!services) return {};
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
      while (child.parent && !isFunction(child)) {
        const { parent } = child;
        if (parent.type === 'TryStatement' && parent.block === child && parent.handler) {
          const { rethrows, testedTags } = analyzeCatch(
            { node: parent.handler, param: parent.handler.param, body: parent.handler.body },
            context.sourceCode.visitorKeys,
            { checker, toTs, ask },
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

    function checkCall({ call, at }: Call, thrown: readonly string[], declaredTags: readonly string[]): void {
      const undeclaredTags = thrown.filter((tag) => !declaredTags.includes(tag) && !(at && isCaught(at, tag)));

      if (undeclaredTags.length > 0) {
        context.report({
          node: call,
          messageId: 'transitiveError',
          data: {
            calleeName: nameOf(call.callee) ?? 'callee',
            undeclaredTags: undeclaredTags.join(', '),
            declaredTags: declaredTags.join(', '),
          },
        });
      }
    }

    function checkThrow(node: TSESTree.Node, thrown: readonly string[], declaredTags: readonly string[]): void {
      if (thrown.length > 0) {
        const undeclared = thrown.filter((tag) => !declaredTags.includes(tag) && !isCaught(node, tag));
        if (undeclared.length > 0) {
          context.report({
            node,
            messageId: 'mismatch',
            data: { thrownTag: undeclared.join(', '), declaredTags: declaredTags.join(', ') },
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

    const calls: Call[] = [];
    const throws: { readonly argument: TSESTree.Node; readonly fn: FunctionNode }[] = [];

    /** `at` is where the error surfaces, or `undefined` if no catch in this function can see it. */
    function addCalls(expression: TSESTree.Node, at?: TSESTree.Node): void {
      for (const call of rejectingCalls(expression)) {
        const fn = enclosingFunction(call);
        if (fn) calls.push({ call, fn, at });
      }
    }

    return {
      ThrowStatement(node: TSESTree.ThrowStatement) {
        if (!node.argument || isRethrow(node)) return;
        const fn = enclosingFunction(node);
        if (fn) throws.push({ argument: node.argument, fn });
      },

      // Errors of awaited and returned calls propagate to the caller of this function

      AwaitExpression(node: TSESTree.AwaitExpression) {
        addCalls(node.argument, node);
      },

      // A promise returned without await is not caught by a surrounding try
      ReturnStatement(node: TSESTree.ReturnStatement) {
        if (node.argument) addCalls(node.argument);
      },

      ArrowFunctionExpression(node: TSESTree.ArrowFunctionExpression) {
        if (node.body.type !== 'BlockStatement') addCalls(node.body);
      },

      'Program:exit'() {
        const thrown = ask(calls.map(({ call }) => tagsThrownBy(call)));
        // Most calls throw no typed error, so most functions need no look
        const failing = calls.flatMap((call, i) => (thrown[i]?.length ? [{ call, tags: thrown[i] }] : []));
        const declared = declaredTags(new Set([...failing.map(({ call }) => call.fn), ...throws.map(({ fn }) => fn)]));

        for (const { call, tags } of failing) {
          const declaredHere = declared.get(call.fn);
          if (declaredHere) checkCall(call, tags, declaredHere);
        }

        const checkedThrows = throws.filter(({ fn }) => declared.has(fn));
        const thrownHere = ask(checkedThrows.map(({ argument }) => typeTags(argument)));
        checkedThrows.forEach(({ argument, fn }, i) => checkThrow(argument, thrownHere[i] ?? [], declared.get(fn) ?? []));
      },
    };
  },
});
