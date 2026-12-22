import { ESLintUtils, TSESTree } from '@typescript-eslint/utils';
import ts from 'typescript';
import { analyzeCatch, isRethrow } from '../utils/catch-clause';
import { extractErrorTagsFromType, extractThrownTags } from '../utils/type-analysis';

const createRule = ESLintUtils.RuleCreator(
  (name) => `https://faultline.dev/rules/${name}`,
);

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

/** Error tags in the return types of a function type's signatures. */
function getDeclaredErrorTags(checker: ts.TypeChecker, type: ts.Type): string[] {
  const tags = type
    .getCallSignatures()
    .flatMap((sig) => extractErrorTagsFromType(checker, checker.getReturnTypeOfSignature(sig)));
  return [...new Set(tags)];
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

/**
 * Gets the error tag from a throw argument if it's an AppError factory call.
 * Returns the tag string or undefined if it can't be determined.
 */
function getThrowTag(
  checker: ts.TypeChecker,
  throwExpr: ts.Expression,
): string | undefined {
  const type = checker.getTypeAtLocation(throwExpr);

  // Check if the type has a _tag property with a string literal value
  const tagProp = type.getProperty('_tag');
  if (!tagProp) return undefined;

  const tagType = checker.getTypeOfSymbol(tagProp);
  if (tagType.isStringLiteral()) {
    return tagType.value;
  }

  return undefined;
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
  defaultOptions: [],
  create(context) {
    let services: ReturnType<typeof ESLintUtils.getParserServices>;
    let checker: ts.TypeChecker;
    try {
      services = ESLintUtils.getParserServices(context);
      checker = services.program!.getTypeChecker();
    } catch {
      return {};
    }

    /** The error tags the function around `node` declares, if it declares any. */
    function getEnclosingFunctionErrorTags(node: TSESTree.Node): string[] | undefined {
      let current: TSESTree.Node | undefined = node;
      while (current && !isFunction(current)) current = current.parent;
      if (!current) return undefined;

      const fn = services.esTreeNodeToTSNodeMap.get(current);
      const { parent } = current;
      const types: (ts.Type | undefined)[] = [];

      // throws(Errors, async () => …) declares them on what it returns
      if (parent?.type === 'CallExpression' && nameOf(parent.callee) === 'throws') {
        types.push(checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(parent)));
      }
      // The type expected here, e.g. of a variable or a class property
      if (ts.isExpression(fn)) types.push(checker.getContextualType(fn));
      types.push(checker.getTypeAtLocation(fn));

      return types
        .map((type) => (type ? getDeclaredErrorTags(checker, type) : []))
        .find((tags) => tags.length > 0);
    }

    /** Whether an error with this tag, thrown at `node`, is dealt with inside the same function. */
    function isCaught(node: TSESTree.Node, tag: string): boolean {
      let child = node;
      while (child.parent && !isFunction(child)) {
        const { parent } = child;
        if (parent.type === 'TryStatement' && parent.block === child && parent.handler) {
          const { rethrows, testedTags } = analyzeCatch(
            parent.handler,
            context.sourceCode.visitorKeys,
            checker,
            (n) => services.esTreeNodeToTSNodeMap.get(n),
          );
          if (!rethrows || testedTags.has(tag)) return true;
        }
        child = parent;
      }
      return false;
    }

    /** The overload being called, or every overload if an `any` argument could match them all. */
    function calledSignatures(call: ts.CallExpression): readonly ts.Signature[] {
      const isAny = (arg: ts.Expression): boolean =>
        (checker.getTypeAtLocation(arg).flags & ts.TypeFlags.Any) !== 0;
      if (call.arguments.some(isAny)) {
        return checker.getTypeAtLocation(call.expression).getCallSignatures();
      }
      const signature = checker.getResolvedSignature(call);
      return signature ? [signature] : [];
    }

    /** `at` is where the error surfaces, or `undefined` if no catch in this function can see it. */
    function checkCall(call: TSESTree.CallExpression, at?: TSESTree.Node): void {
      const declaredTags = getEnclosingFunctionErrorTags(call);
      if (!declaredTags) return;

      const undeclaredTags = [
        ...new Set(
          calledSignatures(services.esTreeNodeToTSNodeMap.get(call)).flatMap((signature) =>
            extractThrownTags(checker, checker.getReturnTypeOfSignature(signature)),
          ),
        ),
      ].filter((tag) => !declaredTags.includes(tag) && !(at && isCaught(at, tag)));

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

        // Get the tag of the thrown expression
        const tsThrowExpr = services.esTreeNodeToTSNodeMap.get(node.argument);
        if (!tsThrowExpr) return;
        const thrownTag = getThrowTag(checker, tsThrowExpr as ts.Expression);

        if (thrownTag) {
          // Known tag — check if it matches declared tags
          if (!declaredTags.includes(thrownTag) && !isCaught(node, thrownTag)) {
            context.report({
              node: node.argument,
              messageId: 'mismatch',
              data: {
                thrownTag,
                declaredTags: declaredTags.join(', '),
              },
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
