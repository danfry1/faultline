import type { TSESTree } from '@typescript-eslint/utils';
import { ts } from '../utils/compiler';
import { errorTags, factoryTags, thrownTags } from '../utils/type-analysis';
import { analyzeCatch, rejectionHandlerOf, walkNode } from '../utils/catch-clause';
import type { Handler } from '../utils/catch-clause';
import { createRule } from '../utils/create-rule';
import { getTypeServices } from '../utils/type-services';

interface Failure { readonly tag: string; readonly functionName: string }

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
    },
    schema: [],
  },
  create(context) {
    const services = getTypeServices(context);
    if (!services) return {};
    const { checker, toTs } = services;

    /** What to call a function in a message: `this.repo.find`, or only `find` when it is a long expression. */
    const nameOf = (callee: TSESTree.Node): string => {
      const text = context.sourceCode.getText(callee);
      if (/^[\w$.#]+$/.test(text)) return text;
      return callee.type === 'MemberExpression' && callee.property.type === 'Identifier'
        ? callee.property.name
        : '(unknown)';
    };

    const thrownBy = (call: TSESTree.CallExpression): string[] =>
      thrownTags(checker, [checker.getResolvedSignature(toTs(call))]);

    return {
      // load(id).catch(() => null)
      CallExpression(node: TSESTree.CallExpression) {
        const fn = rejectionHandlerOf(node);
        // A handler defined elsewhere is given the error, and is not analyzed
        if (fn?.type !== 'ArrowFunctionExpression' && fn?.type !== 'FunctionExpression') return;
        // In `load().then(use).catch(…)`, report once for the chain
        const { callee } = node;
        if (callee.type === 'MemberExpression' && rejectionHandlerOf(callee.object) === fn) return;
        const functionName = nameOf(callee);
        checkHandler(
          { node: fn, param: fn.params[0], body: fn.body },
          thrownBy(node).map((tag) => ({ tag, functionName })),
        );
      },

      TryStatement(node: TSESTree.TryStatement) {
        if (!node.handler) return;

        // Step 1: Collect all function calls in the try block and extract their error tags
        const tryErrorTags: Failure[] = [];

        walkNode(context.sourceCode.visitorKeys, node.block, (astNode) => {
          // Don't descend into async function literals — throws inside async closures
          // are wrapped in rejected promises and cannot synchronously escape to the
          // enclosing catch block (e.g., setTimeout callbacks, .map handlers, etc.).
          // Synchronous closures (e.g., inline lambdas passed to generic helpers) are
          // intentionally NOT skipped because their throws can propagate synchronously.
          if (
            (astNode.type === 'FunctionExpression' || astNode.type === 'ArrowFunctionExpression') &&
            (astNode as TSESTree.FunctionExpression | TSESTree.ArrowFunctionExpression).async
          ) {
            return false;
          }

          // A nested try with its own catch deals with its own errors; the rest of it does not
          if (astNode !== node.block && astNode.parent?.type === 'TryStatement') {
            if (astNode.parent.block === astNode && astNode.parent.handler) return false;
          }

          let tags: string[] = [];
          let functionName = '(unknown)';

          if (astNode.type === 'ThrowStatement' && astNode.argument) {
            const thrown = toTs(astNode.argument);
            tags = errorTags(checker, checker.getTypeAtLocation(thrown));
            functionName = 'throw';
          } else if (astNode.type === 'CallExpression') {
            // `.catch(…)` in the try block deals with the errors itself
            if (rejectionHandlerOf(astNode)) return;
            tags = thrownBy(astNode);
            functionName = nameOf(astNode.callee);
          }

          for (const tag of tags) {
            if (!tryErrorTags.some((t) => t.tag === tag)) {
              tryErrorTags.push({ tag, functionName });
            }
          }
        });

        checkHandler({ node: node.handler, param: node.handler.param, body: node.handler.body }, tryErrorTags);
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
      const { testedTags, passedOn, rethrows, wraps } = analyzeCatch(
        handler,
        context.sourceCode.visitorKeys,
        { checker, toTs },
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
              const tags = factoryTags(checker, elemType);
              for (const tag of tags) coveredTags.add(tag);
            }
          } else {
            // Single source: narrowError(e, UserErrors)
            const sourcesType = checker.getTypeAtLocation(tsSourcesNode);
            const tags = factoryTags(checker, sourcesType);
            for (const tag of tags) coveredTags.add(tag);
          }
        }

        // Step 4: Find missing tags
        const missingTags = tryErrorTags.filter((t) => !coveredTags.has(t.tag));

        if (missingTags.length > 0) {
          const uniqueMissing = [...new Set(missingTags.map((m) => m.tag))];
          const details = missingTags
            .filter((m, i, arr) => arr.findIndex((x) => x.tag === m.tag) === i)
            .map((m) => `${m.functionName === 'throw' ? 'the try block throws' : `${m.functionName}() can throw`} ${m.tag}`)
            .join('; ');

          for (const call of narrowErrorCalls) {
            context.report({
              node: call,
              messageId: 'uncoveredCatch',
              data: {
                missingTags: uniqueMissing.join(', '),
                details,
              },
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
          });
        }
      } else if (!hasTypedHandling && !rethrows && !wraps) {
        const uniqueTags = [...new Set(tryErrorTags.map((t) => t.tag))];
        const functionNames = [...new Set(tryErrorTags.map((t) => t.functionName))];

        context.report({
          node: handler.node,
          messageId: 'uncheckedCatch',
          data: {
            functionNames: functionNames.join(', '),
            tags: uniqueTags.join(', '),
          },
        });
      }
    }
  },
});
