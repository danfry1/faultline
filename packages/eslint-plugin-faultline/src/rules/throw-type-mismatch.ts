import type { TSESTree } from '@typescript-eslint/utils';
import type { Signature, Type } from '@typescript/native/sync';
import { analyzeCatch, isRethrow } from '../utils/catch-clause';
import { errorTags, isAny, thrownTags } from '../utils/type-analysis';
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
    const { checker, toTs } = services;

    /** The error tags the function around `node` declares, if it declares any. */
    function getEnclosingFunctionErrorTags(node: TSESTree.Node): string[] | undefined {
      let current: TSESTree.Node | undefined = node;
      while (current && !isFunction(current)) current = current.parent;
      if (!current) return undefined;

      const fn = toTs(current);
      const { parent } = current;
      const types: (Type | undefined)[] = [];

      // throws(Errors, async () => …) declares them on what it returns
      if (parent?.type === 'CallExpression' && nameOf(parent.callee) === 'throws') {
        types.push(checker.getTypeAtLocation(toTs(parent)));
      }
      // The type expected here, e.g. of a variable or a class property
      if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) types.push(checker.getContextualType(fn));
      types.push(checker.getTypeAtLocation(fn));

      return types
        .map((type) => (type ? thrownTags(checker, type.getCallSignatures()) : []))
        .find((tags) => tags.length > 0);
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
            { checker, toTs },
          );
          if (!rethrows || testedTags.has(tag)) return true;
        }
        child = parent;
      }
      return false;
    }

    /** The overload being called, or every overload if an `any` argument could match them all. */
    function calledSignatures(call: TSESTree.CallExpression): readonly Signature[] {
      return call.arguments.some((arg) => arg.type !== 'SpreadElement' && isAny(checker.getTypeAtLocation(toTs(arg))))
        ? checker.getTypeAtLocation(toTs(call.callee)).getCallSignatures()
        : [checker.getResolvedSignature(toTs(call))];
    }

    /** `at` is where the error surfaces, or `undefined` if no catch in this function can see it. */
    function checkCall(call: TSESTree.CallExpression, at?: TSESTree.Node): void {
      const declaredTags = getEnclosingFunctionErrorTags(call);
      if (!declaredTags) return;

      const undeclaredTags = thrownTags(checker, calledSignatures(call)).filter(
        (tag) => !declaredTags.includes(tag) && !(at && isCaught(at, tag)),
      );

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

    return {
      ThrowStatement(node: TSESTree.ThrowStatement) {
        if (!node.argument || isRethrow(node)) return;

        const declaredTags = getEnclosingFunctionErrorTags(node);
        if (!declaredTags || declaredTags.length === 0) return;

        const thrown = errorTags(checker, checker.getTypeAtLocation(toTs(node.argument)));

        if (thrown.length > 0) {
          const undeclared = thrown.filter((tag) => !declaredTags.includes(tag) && !isCaught(node, tag));
          if (undeclared.length > 0) {
            context.report({
              node: node.argument,
              messageId: 'mismatch',
              data: { thrownTag: undeclared.join(', '), declaredTags: declaredTags.join(', ') },
            });
          }
        } else {
          // Can't determine the tag — might be `new Error()`, a variable, or a literal
          // Report for NewExpression, Literal, and Identifier (variable whose type is unresolvable,
          // e.g. typed as unknown/any). Exclude CallExpression — might be a factory we can't resolve.
          if (
            node.argument.type === 'NewExpression' ||
            node.argument.type === 'Literal' ||
            node.argument.type === 'Identifier'
          ) {
            context.report({
              node: node.argument,
              messageId: 'undeclaredThrow',
              data: {
                declaredTags: declaredTags.join(', '),
              },
            });
          }
        }
      },

      // Errors of awaited and returned calls propagate to the caller of this function

      AwaitExpression(node: TSESTree.AwaitExpression) {
        for (const call of rejectingCalls(node.argument)) checkCall(call, node);
      },

      // A promise returned without await is not caught by a surrounding try
      ReturnStatement(node: TSESTree.ReturnStatement) {
        if (node.argument) for (const call of rejectingCalls(node.argument)) checkCall(call);
      },

      ArrowFunctionExpression(node: TSESTree.ArrowFunctionExpression) {
        if (node.body.type === 'BlockStatement') return;
        for (const call of rejectingCalls(node.body)) checkCall(call);
      },
    };
  },
});
