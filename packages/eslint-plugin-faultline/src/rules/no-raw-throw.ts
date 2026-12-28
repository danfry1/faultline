import type { TSESTree } from '@typescript-eslint/utils';
import { isCaughtValue } from '../utils/catch-clause';
import { createRule } from '../utils/create-rule';
import { canHaveMembers, errorCarrier, sourceTags } from '../utils/type-analysis';
import type { Question } from '../utils/type-analysis';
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
 * Anything else is allowed only if its type is a typed error, as for a helper that creates one.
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

/** Expressions that are known not to be a typed error, without asking the compiler. */
const UNTYPED = new Set<string>(['NewExpression', 'Literal', 'TemplateLiteral', 'ObjectExpression', 'ArrayExpression']);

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
        'This throws something without a type. Throw an error from defineErrors() instead.',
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

    /** Whether it is a typed error, or a definition that was not called, as in `throw UserErrors.NotFound`. */
    function kindOf(argument: TSESTree.Expression): 'error' | 'definition' | undefined {
      if (UNTYPED.has(argument.type)) return undefined;
      const services = getTypeServices(context);
      if (!services) return undefined;
      const { checker, toTs, ask } = services;
      const node = toTs(argument);
      function* kind(): Question<'error' | 'definition' | undefined> {
        const type = yield* checker.getTypeAtLocation.gen(node);
        if (canHaveMembers(type) && (yield* errorCarrier(checker, type)) === 'error') return 'error';
        return (yield* sourceTags(checker, node)).length > 0 ? 'definition' : undefined;
      }
      return ask([kind()])[0];
    }

    function check(node: TSESTree.ThrowStatement, argument: TSESTree.Expression): void {
      // `throw failed ? Errors.Failed() : new Error()` throws either
      if (argument.type === 'ConditionalExpression') {
        check(node, argument.consequent);
        check(node, argument.alternate);
        return;
      }
      // `throw e` passes on an error that someone else threw
      if (isCaughtValue(argument)) return;
      if (allowAppErrors && isLikelyAppErrorFactory(argument)) return;

      const kind = kindOf(argument);
      if (kind === 'error' && allowAppErrors) return;
      context.report(
        kind === 'definition'
          ? { node, messageId: 'notCalled', data: { name: context.sourceCode.getText(argument) } }
          : { node, messageId: allowAppErrors ? 'noRawThrowUseFactory' : 'noRawThrow' },
      );
    }

    return {
      ThrowStatement(node) {
        if (!isUnreachable(node)) check(node, node.argument);
      },
    };
  },
});
