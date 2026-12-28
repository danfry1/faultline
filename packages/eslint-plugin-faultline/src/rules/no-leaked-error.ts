import type { TSESTree } from '@typescript-eslint/utils';
import { isCaughtValue } from '../utils/catch-clause';
import { createRule } from '../utils/create-rule';
import { nameOf } from '../utils/rejections';
import { canHaveMembers, carrierIn, isUntyped } from '../utils/type-analysis';
import type { Carrier, Question } from '../utils/type-analysis';
import { getTypeServices } from '../utils/type-services';

const isStringify = ({ callee }: TSESTree.CallExpression): boolean =>
  callee.type === 'MemberExpression' && nameOf(callee.object) === 'JSON' && nameOf(callee) === 'stringify';

/** The values that end up in the JSON of `node`. */
function valuesIn(node: TSESTree.Node | null | undefined): TSESTree.Node[] {
  switch (node?.type) {
    case undefined:
    case 'Literal':
    case 'TemplateLiteral':
      return [];
    case 'ObjectExpression':
      return node.properties.flatMap((property) => valuesIn(property.type === 'Property' ? property.value : property.argument));
    case 'ArrayExpression':
      return node.elements.flatMap((element) => valuesIn(element?.type === 'SpreadElement' ? element.argument : element));
    case 'ConditionalExpression':
      return [node.consequent, node.alternate].flatMap(valuesIn);
    case 'LogicalExpression':
      return [node.left, node.right].flatMap(valuesIn);
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSNonNullExpression':
      return valuesIn(node.expression);
    case 'CallExpression':
      if (isStringify(node)) return valuesIn(node.arguments[0]);
      // `error.toJSON()` is what sending the error does anyway
      if (node.callee.type === 'MemberExpression' && nameOf(node.callee) === 'toJSON') return [node.callee.object];
      return [node];
    default:
      return [node!];
  }
}

export const noLeakedError = createRule({
  name: 'no-leaked-error',
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallows sending an error or a Result to a client as it is, which includes its private data.',
    },
    messages: {
      leakedError:
        'This sends the error to the client with its data, context and causes. Send toErrorResponse(error) or toProblemDetails(error) instead.',
      leakedResult:
        'This sends the Result to the client, and an error in it with its data, context and causes. Return toResponse(result), or send its value.',
      leakedErrorIn:
        'This sends the error in `{{path}}` to the client with its data, context and causes. Send toErrorResponse(error) instead, or toProblemDetails(error) in its place.',
      leakedResultIn:
        'This sends the Result in `{{path}}` to the client, and an error in it with its data, context and causes. Send its value, or toClientResult(result) in its place.',
      leakedCaught:
        'This sends whatever was thrown to the client. If that is a typed error, its data, context and causes are in it. Send toErrorResponse({{name}}) or toProblemDetails({{name}}) instead.',
    },
    schema: [],
  },
  create(context) {
    const services = getTypeServices(context);
    if (!services) return {};
    const { checker, toTs, ask } = services;
    const sent: { readonly value: TSESTree.Node; readonly by?: TSESTree.Node }[] = [];

    function* carried({ value, by }: (typeof sent)[number]): Question<Carrier | 'caught' | undefined> {
      const type = yield* checker.getTypeAtLocation.gen(toTs(value));
      const carrier = isUntyped(type) && isCaughtValue(value) ? 'caught' : canHaveMembers(type) ? yield* carrierIn(checker, type) : undefined;
      if (!carrier || !by) return carrier;
      // A queue has `send` too, but only a response has headers
      const target = yield* checker.getTypeAtLocation.gen(toTs(by));
      if (!canHaveMembers(target)) return undefined;
      return (yield* target.getProperty.gen('setHeader')) || (yield* target.getProperty.gen('header')) ? carrier : undefined;
    }

    return {
      CallExpression(node: TSESTree.CallExpression) {
        const { callee, arguments: [body] } = node;
        if (callee.type !== 'MemberExpression' || !body) return;
        const method = nameOf(callee);
        // Response.json(…), res.json(…), c.json(…)
        if (method === 'json') sent.push(...valuesIn(body).map((value) => ({ value })));
        // res.send(…), reply.send(…), res.end(JSON.stringify(…))
        if (method === 'send' || method === 'end') sent.push(...valuesIn(body).map((value) => ({ value, by: callee.object })));
      },

      NewExpression({ callee, arguments: [body] }: TSESTree.NewExpression) {
        // Without JSON.stringify it is sent as text, which has the message only
        if (!['Response', 'NextResponse'].includes(nameOf(callee) ?? '') || body?.type !== 'CallExpression' || !isStringify(body)) return;
        sent.push(...valuesIn(body).map((value) => ({ value })));
      },

      'Program:exit'() {
        const answers = ask(sent.map(carried));
        sent.forEach(({ value }, i) => {
          const carrier = answers[i];
          if (!carrier) return;
          if (carrier === 'caught') {
            context.report({ node: value, messageId: 'leakedCaught', data: { name: context.sourceCode.getText(value) } });
            return;
          }
          const messageId = carrier.kind === 'error' ? 'leakedError' : 'leakedResult';
          if (carrier.path.length === 0) context.report({ node: value, messageId });
          else context.report({ node: value, messageId: `${messageId}In`, data: { path: carrier.path.join('.') } });
        });
      },
    };
  },
});
