import { ESLintUtils, TSESTree } from '@typescript-eslint/utils';
import ts from 'typescript';
import {
  extractErrorTagsFromType,
  extractThrownTags,
  extractErrorTagsFromOutputType,
} from '../utils/type-analysis';
import { analyzeCatch, walkNode } from '../utils/catch-clause';

const createRule = ESLintUtils.RuleCreator(
  (name) => `https://faultline.dev/rules/${name}`,
);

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
        'Catch block handles errors from {{functionNames}} which can throw [{{tags}}] but does not use narrowError() or isErrorTag() for typed handling.',
      droppedError:
        'This catch block does not handle [{{tags}}] from {{functionNames}}. Handle it, rethrow it, or pass the error on.',
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    let services: ReturnType<typeof ESLintUtils.getParserServices>;
    let checker: import('typescript').TypeChecker;
    try {
      services = ESLintUtils.getParserServices(context);
      checker = services.program!.getTypeChecker();
    } catch {
      // Type-aware linting not available — skip rule
      return {};
    }

    return {
      TryStatement(node: TSESTree.TryStatement) {
        if (!node.handler) return;

        // Step 1: Collect all function calls in the try block and extract their error tags
        const tryErrorTags: Array<{ tag: string; functionName: string }> = [];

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
          const tsNode = services.esTreeNodeToTSNodeMap.get(astNode);

          if (astNode.type === 'ThrowStatement' && astNode.argument) {
            const thrown = services.esTreeNodeToTSNodeMap.get(astNode.argument);
            tags = extractErrorTagsFromType(checker, checker.getTypeAtLocation(thrown));
            functionName = 'throw';
          } else if (ts.isCallExpression(tsNode) && astNode.type === 'CallExpression') {
            const signature = checker.getResolvedSignature(tsNode);
            if (!signature) return;
            tags = extractThrownTags(checker, checker.getReturnTypeOfSignature(signature));

            if (astNode.callee.type === 'Identifier') {
              functionName = astNode.callee.name;
            } else if (astNode.callee.type === 'MemberExpression' && astNode.callee.property.type === 'Identifier') {
              functionName = `${astNode.callee.object.type === 'Identifier' ? astNode.callee.object.name : '?'}.${astNode.callee.property.name}`;
            }
          }

          for (const tag of tags) {
            if (!tryErrorTags.some((t) => t.tag === tag)) {
              tryErrorTags.push({ tag, functionName });
            }
          }
        });

        if (tryErrorTags.length === 0) return;

        // Step 2: Check the catch block for narrowError() and other typed handling calls
        const catchBody = node.handler.body;

        const typedHandlingNames = new Set([
          'narrowError', 'isErrorTag', 'isAppError', 'fromUnknown', 'toProblemDetails', 'serializeError',
        ]);
        const narrowErrorCalls: TSESTree.CallExpression[] = [];
        let hasTypedHandling = false;
        const { testedTags, passedOn, rethrows } = analyzeCatch(
          node.handler,
          context.sourceCode.visitorKeys,
          checker,
          (n) => services.esTreeNodeToTSNodeMap.get(n),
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
            const tsSourcesNode = services.esTreeNodeToTSNodeMap.get(sourcesArg);

            // Resolve covered tags from each element in the sources array/value
            if (ts.isArrayLiteralExpression(tsSourcesNode)) {
              for (const element of tsSourcesNode.elements) {
                const elemType = checker.getTypeAtLocation(element);
                const tags = extractErrorTagsFromOutputType(checker, elemType);
                for (const tag of tags) coveredTags.add(tag);
              }
            } else {
              // Single source: narrowError(e, UserErrors)
              const sourcesType = checker.getTypeAtLocation(tsSourcesNode);
              const tags = extractErrorTagsFromOutputType(checker, sourcesType);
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
              node: node.handler,
              messageId: 'droppedError',
              data: {
                tags: dropped.map((t) => t.tag).join(', '),
                functionNames: [...new Set(dropped.map((t) => t.functionName))].join(', '),
              },
            });
          }
        } else if (!hasTypedHandling && !rethrows) {
          const uniqueTags = [...new Set(tryErrorTags.map((t) => t.tag))];
          const functionNames = [...new Set(tryErrorTags.map((t) => t.functionName))];

          context.report({
            node: node.handler,
            messageId: 'uncheckedCatch',
            data: {
              functionNames: functionNames.join(', '),
              tags: uniqueTags.join(', '),
            },
          });
        }
      },
    };
  },
});
