import type { TSESTree } from '@typescript-eslint/utils';
import { ts } from '../utils/compiler';
import { errorTags, factoryTags, thrownTags } from '../utils/type-analysis';
import type { Question } from '../utils/type-analysis';
import { analyzeCatch, rejectionHandlerOf, walkNode } from '../utils/catch-clause';
import type { Handler } from '../utils/catch-clause';
import { callbackExit, declaredRejections, promiseList, rejectingParts } from '../utils/rejections';
import { addToSources, rethrow } from '../utils/suggestions';
import { createRule } from '../utils/create-rule';
import { getTypeServices } from '../utils/type-services';

interface Failure { readonly tag: string; readonly functionName: string }

/** Code that can fail, and the question which errors it throws. */
interface Source { readonly functionName: string; readonly tags: Question<string[]> }

export const uncoveredCatch = createRule({
  name: 'uncovered-catch',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Ensures narrowError() in catch blocks covers all error types from the try block.',
    },
    messages: {
      uncoveredCatch:
        'narrowError() is missing coverage for: [{{missingTags}}]. {{details}}. Add the missing error groups.',
      uncheckedCatch:
        'This catch handles errors from {{functionNames}} which can throw [{{tags}}] but does not use narrowError() or isErrorTag() for typed handling.',
      droppedError:
        'This catch does not handle [{{tags}}] from {{functionNames}}. Handle it, rethrow it, or pass the error on.',
      addToNarrowed: 'Add {{errors}} to narrowError()',
      keepForThese: 'Keep this for {{errors}}, and rethrow anything else',
      rethrowThese: 'Rethrow {{errors}}',
    },
    hasSuggestions: true,
    schema: [],
  },
  create(context) {
    const opened = getTypeServices(context);
    if (!opened) return {};
    const services = opened;
    const { checker, toTs, ask } = services;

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

    const handlers: { readonly handler: Handler; readonly sources: readonly Source[] }[] = [];

    return {
      // load(id).catch(() => null)
      CallExpression(node: TSESTree.CallExpression) {
        const fn = rejectionHandlerOf(node);
        // A handler defined elsewhere is given the error, and is not analyzed
        if (fn?.type !== 'ArrowFunctionExpression' && fn?.type !== 'FunctionExpression') return;
        // In `load().then(use).catch(…)`, report once for the chain
        const { callee } = node;
        if (callee.type === 'MemberExpression' && rejectionHandlerOf(callee.object) === fn) return;
        handlers.push({
          handler: { node: fn, param: fn.params[0], body: fn.body },
          sources: [
            { functionName: nameOf(callee), tags: thrownBy(node) },
            // Promise.all(ids.map(load)).catch(…)
            ...(promiseList(node) ? promisesIn(node) : []),
          ],
        });
      },

      TryStatement(node: TSESTree.TryStatement) {
        if (!node.handler) return;

        // Step 1: Collect everything in the try block that can throw
        const sources: Source[] = [];

        walkNode(context.sourceCode.visitorKeys, node.block, (astNode) => {
          // Don't descend into async function literals — throws inside async closures
          // are wrapped in rejected promises and cannot synchronously escape to the
          // enclosing catch block (e.g., setTimeout callbacks, .map handlers, etc.).
          // Synchronous closures (e.g., inline lambdas passed to generic helpers) are
          // intentionally NOT skipped because their throws can propagate synchronously.
          if (
            (astNode.type === 'FunctionExpression' || astNode.type === 'ArrowFunctionExpression') &&
            astNode.async &&
            // `await Promise.all(ids.map(async (id) => …))` brings them back
            !callbackExit(astNode)?.awaited
          ) {
            return false;
          }

          // A nested try with its own catch deals with its own errors; the rest of it does not
          if (astNode !== node.block && astNode.parent?.type === 'TryStatement') {
            if (astNode.parent.block === astNode && astNode.parent.handler) return false;
          }

          if (astNode.type === 'ThrowStatement' && astNode.argument) {
            sources.push({ functionName: 'throw', tags: typeTags(astNode.argument) });
          } else if (astNode.type === 'AwaitExpression') {
            sources.push(...promisesIn(astNode.argument));
          } else if (astNode.type === 'CallExpression') {
            // `.catch(…)` in the try block deals with the errors itself
            if (rejectionHandlerOf(astNode)) return;
            sources.push({ functionName: nameOf(astNode.callee), tags: thrownBy(astNode) });
          }
        });

        handlers.push({
          handler: { node: node.handler, param: node.handler.param, body: node.handler.body },
          sources,
        });
      },

      'Program:exit'() {
        const answers = ask(handlers.flatMap(({ sources }) => sources.map(({ tags }) => tags)));
        let next = 0;
        for (const { handler, sources } of handlers) {
          const failures = new Map<string, Failure>();
          for (const { functionName } of sources) {
            for (const tag of answers[next++] ?? []) {
              if (!failures.has(tag)) failures.set(tag, { tag, functionName });
            }
          }
          checkHandler(handler, [...failures.values()]);
        }
      },
    };

    function checkHandler(handler: Handler, tryErrorTags: readonly Failure[]): void {
      if (tryErrorTags.length === 0) return;

      // Step 2: Check the catch block for narrowError() and other typed handling calls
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
        // Step 3: Resolve covered tags from narrowError sources
        const coveredTags = new Set<string>();

        for (const call of narrowErrorCalls) {
          const sourcesArg = call.arguments[1];
          if (!sourcesArg) continue;
          const tsSourcesNode = toTs(sourcesArg);

          // Resolve covered tags from each element in the sources array/value
          if (ts.isArrayLiteralExpression(tsSourcesNode)) {
            for (const element of tsSourcesNode.elements) {
              const elemType = checker.getTypeAtLocation(element);
              const tags = ask([factoryTags(checker, elemType)]).flat();
              for (const tag of tags) coveredTags.add(tag);
            }
          } else {
            // Single source: narrowError(e, UserErrors)
            const sourcesType = checker.getTypeAtLocation(tsSourcesNode);
            const tags = ask([factoryTags(checker, sourcesType)]).flat();
            for (const tag of tags) coveredTags.add(tag);
          }
        }

        // Step 4: Find missing tags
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
