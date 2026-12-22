import type { TSESTree } from '@typescript-eslint/utils';
import { isRethrow } from '../utils/catch-clause';
import { createRule } from '../utils/create-rule';
import { sourceTags } from '../utils/type-analysis';
import { getTypeServices } from '../utils/type-services';

type Options = [{ allowAppErrors?: boolean }?];

/**
 * Checks if a throw argument looks like an AppError factory call.
 *
 * Allows:
 * - Member expression calls: `UserErrors.NotFound(...)`, `SystemErrors.Timeout(...)`
 * - Chained calls: `UserErrors.NotFound(...).withCause(...).withContext(...)`
 * - PascalCase function calls: `NotFound(...)` (single factories from defineError)
 * - `fromUnknown(...)` and `narrowError(...)`
 *
 * Does NOT allow (still flagged):
 * - Lowercase bare function calls: `doSomething()`, `createError()`
 * - Constructor calls: `new Error(...)`
 * - Literals, variables other than a rethrown catch parameter, etc.
 */
function isLikelyAppErrorFactory(argument: TSESTree.Expression): boolean {
  if (argument.type !== 'CallExpression') return false;

  const callee = argument.callee;

  // Member expression call: UserErrors.NotFound(...) or error.withCause(...)
  if (callee.type === 'MemberExpression') return true;

  // PascalCase identifier call: NotFound(...) — single factory from defineError
  if (callee.type === 'Identifier' && /^[A-Z]/.test(callee.name)) return true;

  // faultline's own converters return an AppError
  if (callee.type === 'Identifier' && ['fromUnknown', 'narrowError'].includes(callee.name)) return true;

  return false;
}

/** Whether the function around it takes a `never`, as `assertNever(value: never)` does: the throw cannot happen. */
function isUnreachable(node: TSESTree.ThrowStatement): boolean {
  for (let current: TSESTree.Node | undefined = node.parent; current; current = current.parent) {
    if (
      current.type !== 'FunctionDeclaration' &&
      current.type !== 'FunctionExpression' &&
      current.type !== 'ArrowFunctionExpression'
    ) continue;
    return current.params.some(
      (param) => param.type === 'Identifier' && param.typeAnnotation?.typeAnnotation.type === 'TSNeverKeyword',
    );
  }
  return false;
}

export const noRawThrow = createRule<'noRawThrow' | 'noRawThrowUseFactory' | 'notCalled', Options>({
  name: 'no-raw-throw',
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Warns on raw throw statements. Prefer typed errors via defineErrors() or use attempt()/attemptAsync().',
    },
    messages: {
      noRawThrow:
        'Raw throw detected. Prefer typed errors from defineErrors() or wrap with attempt()/attemptAsync().',
      noRawThrowUseFactory:
        'Raw throw of native Error. Use a typed error factory from defineErrors() instead.',
      notCalled:
        'This throws the definition, not an error. Call it: {{name}}(…).',
    },
    schema: [
      {
        type: 'object',
        properties: {
          allowAppErrors: {
            type: 'boolean',
            description:
              'When true, allows throwing values created by error factories (call expressions) ' +
              'while still warning on `new Error()`, literals, and other non-factory throws.',
          },
        },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const allowAppErrors = context.options[0]?.allowAppErrors ?? false;

    /** Whether this is `UserErrors.NotFound`, without the call that makes an error of it. */
    function isDefinition(argument: TSESTree.Expression): boolean {
      if (argument.type !== 'Identifier' && argument.type !== 'MemberExpression') return false;
      const services = getTypeServices(context);
      return services !== undefined && services.ask([sourceTags(services.checker, services.toTs(argument))]).flat().length > 0;
    }

    return {
      ThrowStatement(node) {
        const argument = node.argument;

        // `throw e` passes on an error that someone else threw
        if (isRethrow(node) || isUnreachable(node)) return;

        if (allowAppErrors && argument && isLikelyAppErrorFactory(argument)) {
          // Factory call (e.g., UserErrors.NotFound(...)) — allowed in allowAppErrors mode
          return;
        }

        if (argument && isDefinition(argument)) {
          context.report({ node, messageId: 'notCalled', data: { name: context.sourceCode.getText(argument) } });
          return;
        }

        context.report({
          node,
          messageId: allowAppErrors ? 'noRawThrowUseFactory' : 'noRawThrow',
        });
      },
    };
  },
});
