import { ESLintUtils } from '@typescript-eslint/utils';
import type { TSESTree } from '@typescript-eslint/utils';
import type ts from 'typescript';

const createRule = ESLintUtils.RuleCreator(
  (name) => `https://faultline.dev/rules/${name}`,
);

/** Expressions that can produce a Result nobody receives. Assignments, for one, do not. */
const PRODUCES_VALUE = new Set<string>([
  'AwaitExpression',
  'CallExpression',
  'ChainExpression',
  'ConditionalExpression',
  'LogicalExpression',
]);

/** Whether a value of this type is a Result, or a list of them. */
function containsResult(checker: ts.TypeChecker, type: ts.Type): boolean {
  if (type.isUnion()) return type.types.some((member) => containsResult(checker, member));

  // What `Promise.all` resolves to
  if (isList(checker, type)) {
    return checker
      .getTypeArguments(type as ts.TypeReference)
      .some((element) => containsResult(checker, element));
  }

  const discriminant = type.getProperty('_type');
  if (!discriminant || !type.getProperty('unwrapOr')) return false;
  const value = checker.getTypeOfSymbol(discriminant);
  return value.isStringLiteral() && (value.value === 'ok' || value.value === 'err');
}

const isList = (checker: ts.TypeChecker, type: ts.Type): boolean =>
  checker.isArrayType(type) || checker.isTupleType(type);

/** `result.tapError(log)` as a statement does handle the error. */
function endsInTapError(expression: TSESTree.Expression): boolean {
  return (
    expression.type === 'CallExpression' &&
    expression.callee.type === 'MemberExpression' &&
    expression.callee.property.type === 'Identifier' &&
    expression.callee.property.name === 'tapError'
  );
}

export const noUnusedResult = createRule({
  name: 'no-unused-result',
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallows ignoring a returned Result, which silently discards its error.',
    },
    messages: {
      unusedResult:
        'This Result is ignored, so its error is lost. Handle it, return it, or discard it explicitly with `void`.',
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
      // No type information: nothing can be known
      return {};
    }

    return {
      ExpressionStatement({ expression }) {
        if (!PRODUCES_VALUE.has(expression.type) || endsInTapError(expression)) return;

        const type = checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(expression));
        const resolved = checker.getAwaitedType(type) ?? type;
        // `results.reverse()` returns a list that is still held elsewhere; an awaited one is new
        const isHeldList = resolved === type && expression.type !== 'AwaitExpression' && isList(checker, type);
        if (!isHeldList && containsResult(checker, resolved)) {
          context.report({ node: expression, messageId: 'unusedResult' });
        }
      },
    };
  },
});
