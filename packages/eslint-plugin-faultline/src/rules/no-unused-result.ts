import type { TSESTree } from '@typescript-eslint/utils';
import type { Checker, Type } from '@typescript/native/sync';
import { createRule } from '../utils/create-rule';
import { canHaveMembers, containsResult, isList } from '../utils/type-analysis';
import type { Question } from '../utils/type-analysis';
import { getTypeServices } from '../utils/type-services';

/** Expressions that can produce a Result nobody receives. Assignments, for one, do not. */
const PRODUCES_VALUE = new Set<string>([
  'AwaitExpression',
  'CallExpression',
  'ChainExpression',
  'ConditionalExpression',
  'LogicalExpression',
]);

/** `result.tapError(log)` as a statement does handle the error. */
function endsInTapError(expression: TSESTree.Expression): boolean {
  return (
    expression.type === 'CallExpression' &&
    expression.callee.type === 'MemberExpression' &&
    expression.callee.property.type === 'Identifier' &&
    expression.callee.property.name === 'tapError'
  );
}

function* ignoresResult(checker: Checker, type: Type, isAwaited: boolean): Question<boolean> {
  const resolved = (yield* checker.getAwaitedType.gen(type)) ?? type;
  // `results.reverse()` returns a list that is still held elsewhere; an awaited one is new
  if (resolved === type && !isAwaited && (yield* isList(checker, type))) return false;
  return yield* containsResult(checker, resolved);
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
    const { checker, toTs, ask } = services;
    const statements: TSESTree.Expression[] = [];

    return {
      ExpressionStatement({ expression }) {
        if (PRODUCES_VALUE.has(expression.type) && !endsInTapError(expression)) statements.push(expression);
      },

      'Program:exit'() {
        if (statements.length === 0) return;
        const types = checker.getTypeAtLocation(statements.map(toTs));
        // Most statements are calls that return nothing
        const candidates = statements.flatMap((expression, i) => {
          const type = types[i];
          return type && canHaveMembers(type) ? [{ expression, type }] : [];
        });
        const ignored = ask(
          candidates.map(({ expression, type }) => ignoresResult(checker, type, expression.type === 'AwaitExpression')),
        );
        candidates.forEach(({ expression }, i) => {
          if (ignored[i]) context.report({ node: expression, messageId: 'unusedResult' });
        });
      },
    };
  },
});
