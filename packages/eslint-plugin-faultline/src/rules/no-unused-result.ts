import type { TSESTree } from '@typescript-eslint/utils';
import type { Checker, Type } from '@typescript/native/sync';
import { createRule } from '../utils/create-rule';
import { getTypeServices } from '../utils/type-services';

/** Expressions that can produce a Result nobody receives. Assignments, for one, do not. */
const PRODUCES_VALUE = new Set<string>([
  'AwaitExpression',
  'CallExpression',
  'ChainExpression',
  'ConditionalExpression',
  'LogicalExpression',
]);

/** Whether a value of this type is a Result, or a list of them. */
function containsResult(checker: Checker, type: Type): boolean {
  if (type.isUnionType()) return type.getTypes().some((member) => containsResult(checker, member));

  // What `Promise.all` resolves to
  if (type.isTypeReference() && isList(checker, type)) {
    return checker.getTypeArguments(type).some((element) => containsResult(checker, element));
  }

  const discriminant = type.getProperty('_type');
  if (!discriminant || !type.getProperty('unwrapOr')) return false;
  const value = checker.getTypeOfSymbol(discriminant);
  return value.isStringLiteralType() && (value.value === 'ok' || value.value === 'err');
}

const isList = (checker: Checker, type: Type): boolean =>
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
  create(context) {
    const services = getTypeServices(context);
    if (!services) return {};
    const { checker, toTs } = services;

    return {
      ExpressionStatement({ expression }) {
        if (!PRODUCES_VALUE.has(expression.type) || endsInTapError(expression)) return;

        const type = checker.getTypeAtLocation(toTs(expression));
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
