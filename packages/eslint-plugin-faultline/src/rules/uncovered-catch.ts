import type { TSESTree } from '@typescript-eslint/utils';
import { canHaveMembers, errorTags, sourceTags, thrownTags } from '../utils/type-analysis';
import type { Question } from '../utils/type-analysis';
import { analyzeCatch, rejectionHandlerOf, walkNode } from '../utils/catch-clause';
import type { Handler } from '../utils/catch-clause';
import { callbackExit, declaredRejections, promiseList, rejectingParts } from '../utils/rejections';
import { addErrorsOption, addToSources, rethrow } from '../utils/suggestions';
import { createRule } from '../utils/create-rule';
import { getTypeServices } from '../utils/type-services';

interface Failure { readonly tag: string; readonly functionName: string }

/** Code that can fail, and the question which errors it throws. */
interface Source { readonly functionName: string; readonly tags: Question<string[]> }

const isInlineFunction = (node: TSESTree.Node): node is TSESTree.ArrowFunctionExpression | TSESTree.FunctionExpression =>
  node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression';

/** An object whose properties can all be seen. */
const isPlainObject = (node: TSESTree.Node): node is TSESTree.ObjectExpression =>
  node.type === 'ObjectExpression' && node.properties.every((property) => property.type === 'Property' && !property.computed);

const propertyOf = (node: TSESTree.Node | undefined, name: string): TSESTree.Property | undefined =>
  node?.type === 'ObjectExpression'
    ? node.properties.find((property): property is TSESTree.Property =>
        property.type === 'Property' && property.key.type === 'Identifier' && property.key.name === name)
    : undefined;

type Options = [{ only?: 'attempt' }?];

export const uncoveredCatch = createRule<
  | 'uncoveredCatch' | 'uncheckedCatch' | 'droppedError' | 'hiddenError'
  | 'keepErrors' | 'addToNarrowed' | 'keepForThese' | 'rethrowThese',
  Options
>({
  name: 'uncovered-catch',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Ensures that catch blocks, narrowError() and attempt() keep every error that the code in them declares.',
    },
    messages: {
      uncoveredCatch:
        'narrowError() is missing coverage for: [{{missingTags}}]. {{details}}. Add the missing error groups.',
      uncheckedCatch:
        'This catch handles errors from {{functionNames}} which can throw [{{tags}}] but does not use narrowError() or isErrorTag() for typed handling.',
      droppedError:
        'This catch does not handle [{{tags}}] from {{functionNames}}. Handle it, rethrow it, or pass the error on.',
      hiddenError:
        'This turns [{{tags}}] from {{functionNames}} into System.Unexpected. Name them in the `errors` option to keep them.',
      keepErrors: 'Keep {{errors}}',
      addToNarrowed: 'Add {{errors}} to narrowError()',
      keepForThese: 'Keep this for {{errors}}, and rethrow anything else',
      rethrowThese: 'Rethrow {{errors}}',
    },
    hasSuggestions: true,
    schema: [
      {
        type: 'object',
        properties: {
          only: {
            type: 'string',
            enum: ['attempt'],
            description: 'Checks calls of attempt() and attemptAsync(), and leaves catch blocks alone.',
          },
        },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const opened = getTypeServices(context);
    if (!opened) return {};
    const services = opened;
    const { checker, toTs, ask } = services;
    const checksCatches = context.options[0]?.only !== 'attempt';

    /** What to call a function in a message: `this.repo.find`, or only `find` when it is a long expression. */
    const nameOf = (callee: TSESTree.Node): string => {
      const text = context.sourceCode.getText(callee);
      if (/^[\w$.#]+$/.test(text)) return text;
      return callee.type === 'MemberExpression' && callee.property.type === 'Identifier'
        ? callee.property.name
        : '(unknown)';
    };

    function* thrownBy(call: TSESTree.CallExpression): Question<string[]> {
      return yield* thrownTags(checker, [yield* checker.getResolvedSignature.gen(toTs(call))]);
    }

    function* typeTags(expression: TSESTree.Node): Question<string[]> {
      return yield* errorTags(checker, yield* checker.getTypeAtLocation.gen(toTs(expression)));
    }

    /** Promises that were started elsewhere and fail here, such as `user` in `await user`. */
    const promisesIn = (awaited: TSESTree.Node): Source[] =>
      rejectingParts(awaited).flatMap((part) =>
        part.kind === 'call'
          ? []
          : [{
              functionName: nameOf(part.node.type === 'CallExpression' ? part.node.callee : part.node),
              tags: declaredRejections(services, part),
            }]);

    /** Everything in a `try` block, or in a function given to `attempt`, that can throw. */
    function sourcesIn(block: TSESTree.Node): Source[] {
      const sources: Source[] = [];

      walkNode(context.sourceCode.visitorKeys, block, (astNode) => {
        // Don't descend into async function literals — throws inside async closures
        // are wrapped in rejected promises and cannot synchronously escape to the
        // enclosing catch block (e.g., setTimeout callbacks, .map handlers, etc.).
        // Synchronous closures (e.g., inline lambdas passed to generic helpers) are
        // intentionally NOT skipped because their throws can propagate synchronously.
        if (
          isInlineFunction(astNode) &&
          astNode.async &&
          // `await Promise.all(ids.map(async (id) => …))` brings them back
          !callbackExit(astNode)?.awaited
        ) {
          return false;
        }

        // A nested try with its own catch deals with its own errors; the rest of it does not
        if (astNode !== block && astNode.parent?.type === 'TryStatement') {
          if (astNode.parent.block === astNode && astNode.parent.handler) return false;
        }

        if (astNode.type === 'ThrowStatement' && astNode.argument) {
          sources.push({ functionName: 'throw', tags: typeTags(astNode.argument) });
        } else if (astNode.type === 'AwaitExpression') {
          sources.push(...promisesIn(astNode.argument));
        } else if (astNode.type === 'CallExpression') {
          // `attempt(…)` never throws what the function in it does
          if (isAttempt(astNode)) return false;
          // `.catch(…)` in the try block deals with the errors itself
          if (rejectionHandlerOf(astNode)) return;
          sources.push({ functionName: nameOf(astNode.callee), tags: thrownBy(astNode) });
        }
      });
      return sources;
    }

    /** What `attempt` and `attemptAsync` are called here. Other libraries have an `attempt` too. */
    const attemptNames = new Set(context.sourceCode.ast.body.flatMap((statement) =>
      statement.type === 'ImportDeclaration' && statement.source.value === 'faultline'
        ? statement.specifiers.flatMap((specifier) =>
            specifier.type === 'ImportSpecifier' &&
            specifier.imported.type === 'Identifier' &&
            ['attempt', 'attemptAsync'].includes(specifier.imported.name)
              ? [specifier.local.name]
              : [])
        : []));
    const isAttempt = ({ callee }: TSESTree.CallExpression): boolean =>
      callee.type === 'Identifier' && attemptNames.has(callee.name);

    function* referenceTags(fn: TSESTree.Node): Question<string[]> {
      const type = yield* checker.getTypeAtLocation.gen(toTs(fn));
      return canHaveMembers(type) ? yield* thrownTags(checker, yield* type.getCallSignatures.gen()) : [];
    }

    /** The errors that the function given to `attempt` can throw. */
    function attemptedSources(fn: TSESTree.Node): Source[] {
      if (!isInlineFunction(fn)) return [{ functionName: nameOf(fn), tags: referenceTags(fn) }];
      // `() => pending` rejects as well
      return [...sourcesIn(fn.body), ...(fn.body.type === 'BlockStatement' ? [] : promisesIn(fn.body))];
    }

    /** Code that can fail, and what to do once its errors are known. */
    const checks: { readonly sources: readonly Source[]; readonly check: (failures: readonly Failure[]) => void }[] = [];

    return {
      // load(id).catch(() => null)
      CallExpression(node: TSESTree.CallExpression) {
        if (isAttempt(node)) {
          const [fn, options] = node.arguments;
          // `mapUnknown` is given the errors, and options from elsewhere are not known
          if (!fn || fn.type === 'SpreadElement' || (options && !isPlainObject(options)) || propertyOf(options, 'mapUnknown')) return;
          checks.push({ sources: attemptedSources(fn), check: (failures) => checkAttempt(node, failures) });
          return;
        }

        const fn = checksCatches ? rejectionHandlerOf(node) : undefined;
        // A handler defined elsewhere is given the error, and is not analyzed
        if (!fn || !isInlineFunction(fn)) return;
        // In `load().then(use).catch(…)`, report once for the chain
        const { callee } = node;
        if (callee.type === 'MemberExpression' && rejectionHandlerOf(callee.object) === fn) return;
        const handler: Handler = { node: fn, param: fn.params[0], body: fn.body };
        checks.push({
          check: (failures) => checkHandler(handler, failures),
          sources: [
            { functionName: nameOf(callee), tags: thrownBy(node) },
            // Promise.all(ids.map(load)).catch(…)
            ...(promiseList(node) ? promisesIn(node) : []),
          ],
        });
      },

      TryStatement(node: TSESTree.TryStatement) {
        if (!node.handler || !checksCatches) return;

        const handler: Handler = { node: node.handler, param: node.handler.param, body: node.handler.body };
        checks.push({ sources: sourcesIn(node.block), check: (failures) => checkHandler(handler, failures) });
      },

      'Program:exit'() {
        const answers = ask(checks.flatMap(({ sources }) => sources.map(({ tags }) => tags)));
        let next = 0;
        for (const { sources, check } of checks) {
          const failures = new Map<string, Failure>();
          for (const { functionName } of sources) {
            for (const tag of answers[next++] ?? []) {
              if (!failures.has(tag)) failures.set(tag, { tag, functionName });
            }
          }
          if (failures.size > 0) check([...failures.values()]);
        }
      },
    };

    function checkAttempt(call: TSESTree.CallExpression, failures: readonly Failure[]): void {
      const option = propertyOf(call.arguments[1], 'errors');
      const errors = option?.value;
      const kept = errors ? ask([sourceTags(checker, toTs(errors))]).flat() : [];
      // An unexpected error stays one
      const hidden = failures.filter(({ tag }) => !kept.includes(tag) && tag !== 'System.Unexpected');
      if (hidden.length === 0) return;

      const tags = hidden.map(({ tag }) => tag);
      context.report({
        node: call,
        messageId: 'hiddenError',
        data: {
          tags: tags.join(', '),
          functionNames: [...new Set(hidden.map(({ functionName }) => (functionName === 'throw' ? 'a throw in it' : functionName)))].join(', '),
        },
        // `{ errors }` would need another name
        suggest: option?.shorthand ? [] : errors
          ? addToSources(context.sourceCode, services, errors, tags, 'keepErrors')
          : addErrorsOption(context.sourceCode, services, call, tags, 'keepErrors'),
      });
    }

    function checkHandler(handler: Handler, tryErrorTags: readonly Failure[]): void {
      // Check the catch block for narrowError() and other typed handling calls
      const catchBody = handler.body;

      const typedHandlingNames = new Set([
        'narrowError', 'isErrorTag', 'isAppError', 'fromUnknown', 'toProblemDetails', 'serializeError',
      ]);
      const narrowErrorCalls: TSESTree.CallExpression[] = [];
      let hasTypedHandling = false;
      const { testedTags, passedOn, rethrows, wraps, delegated } = analyzeCatch(
        handler,
        context.sourceCode.visitorKeys,
        services,
      );

      walkNode(context.sourceCode.visitorKeys, catchBody, (astNode) => {
        if (
          astNode.type === 'CallExpression' &&
          astNode.callee.type === 'Identifier'
        ) {
          if (astNode.callee.name === 'narrowError' && astNode.arguments.length >= 2) {
            narrowErrorCalls.push(astNode);
          }
          if (typedHandlingNames.has(astNode.callee.name)) {
            hasTypedHandling = true;
          }
        }
      });

      if (narrowErrorCalls.length > 0) {
        const sources = narrowErrorCalls.flatMap(({ arguments: [, given] }) => (given ? [sourceTags(checker, toTs(given))] : []));
        const coveredTags = new Set(ask(sources).flat());

        const missingTags = tryErrorTags.filter((t) => !coveredTags.has(t.tag));

        if (missingTags.length > 0) {
          const uniqueMissing = [...new Set(missingTags.map((m) => m.tag))];
          const details = missingTags
            .filter((m, i, arr) => arr.findIndex((x) => x.tag === m.tag) === i)
            .map((m) => `${m.functionName === 'throw' ? 'the try block throws' : `${m.functionName} can throw`} ${m.tag}`)
            .join('; ');

          for (const call of narrowErrorCalls) {
            context.report({
              node: call,
              messageId: 'uncoveredCatch',
              data: {
                missingTags: uniqueMissing.join(', '),
                details,
              },
              suggest: addToSources(context.sourceCode, services, call.arguments[1], uniqueMissing, 'addToNarrowed'),
            });
          }
        }
      } else if (testedTags.size > 0) {
        const dropped = tryErrorTags.filter((t) => !testedTags.has(t.tag));
        if (dropped.length > 0 && !passedOn) {
          context.report({
            node: handler.node,
            messageId: 'droppedError',
            data: {
              tags: dropped.map((t) => t.tag).join(', '),
              functionNames: [...new Set(dropped.map((t) => t.functionName))].join(', '),
            },
            suggest: rethrow(context.sourceCode, services, handler, dropped.map((t) => t.tag), 'these', 'rethrowThese'),
          });
        }
      } else if (!hasTypedHandling && !rethrows && !wraps && !delegated) {
        const uniqueTags = [...new Set(tryErrorTags.map((t) => t.tag))];
        const functionNames = [...new Set(tryErrorTags.map((t) => t.functionName))];

        context.report({
          node: handler.node,
          messageId: 'uncheckedCatch',
          data: {
            functionNames: functionNames.join(', '),
            tags: uniqueTags.join(', '),
          },
          suggest: [
            ...rethrow(context.sourceCode, services, handler, uniqueTags, 'others', 'keepForThese'),
            ...rethrow(context.sourceCode, services, handler, uniqueTags, 'these', 'rethrowThese'),
          ],
        });
      }
    }
  },
});
