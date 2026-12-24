import type { TSESTree } from '@typescript-eslint/utils';
import { walkNode } from '../utils/catch-clause';
import { createRule } from '../utils/create-rule';
import { canHaveMembers, errorTags, literalValues } from '../utils/type-analysis';
import type { Question } from '../utils/type-analysis';
import { getTypeServices } from '../utils/type-services';

interface TagSwitch {
  readonly node: TSESTree.SwitchStatement;
  /** The `error` of `switch (error._tag)`. */
  readonly error: TSESTree.Expression;
}

/** The `error` of `error._tag` or `error?._tag`. */
function taggedValue(discriminant: TSESTree.Expression): TSESTree.Expression | undefined {
  const member = discriminant.type === 'ChainExpression' ? discriminant.expression : discriminant;
  if (member.type !== 'MemberExpression' || member.computed || member.property.type !== 'Identifier') return undefined;
  return member.property.name === '_tag' ? member.object : undefined;
}

/** The `a` of `a.b.c`. */
function ownerOf(node: TSESTree.Node): string | undefined {
  if (node.type === 'MemberExpression') return ownerOf(node.object);
  return node.type === 'Identifier' ? node.name : undefined;
}

/** Whether the code after `statement` never runs. */
function exits(statement: TSESTree.Statement | undefined): boolean {
  switch (statement?.type) {
    case 'ReturnStatement':
    case 'ThrowStatement':
    case 'ContinueStatement':
      return true;
    case 'BlockStatement':
      return exits(statement.body.at(-1));
    case 'IfStatement':
      return exits(statement.consequent) && exits(statement.alternate ?? undefined);
    default:
      return false;
  }
}

/** Whether only the errors without a case get past the switch, to code that is there for them. */
function leavesTheRest({ discriminant, cases, parent }: TSESTree.SwitchStatement): boolean {
  // `switch (check()?._tag)` lets a success past as well
  if (discriminant.type === 'ChainExpression') return false;
  // An empty case shares the code of the next one
  const allExit = cases.every(({ consequent }, i) => exits(consequent.at(-1)) || (consequent.length === 0 && i < cases.length - 1));
  if (!allExit || parent.type !== 'BlockStatement') return false;
  return (parent.body.at(-1)?.range[0] ?? 0) > discriminant.range[1];
}

export const uncoveredSwitch = createRule({
  name: 'uncovered-switch',
  meta: {
    type: 'problem',
    docs: {
      description: 'Requires a switch over the tag of an error to have a case for every error, or to pass the others on.',
    },
    messages: {
      uncoveredCases: 'This switch has no case for {{tags}}, so nothing happens. Add what is missing, or a `default`.',
    },
    schema: [],
  },
  create(context) {
    const services = getTypeServices(context);
    if (!services) return {};
    const { checker, toTs, ask } = services;
    const { sourceCode } = context;
    const switches: TagSwitch[] = [];

    /**
     * Whether the code after the switch deals with the other errors: it uses the error, as in
     * `return err(error)`, or a variable that the cases change, as in `let text = 'Failed'`.
     */
    function isHandledAfter({ node, error }: TagSwitch): boolean {
      let scope: TSESTree.Node = node;
      while (scope.parent && !('params' in scope)) scope = scope.parent;
      const text = sourceCode.getText(error);
      const owner = ownerOf(error);
      const changed = new Set<string | undefined>();
      walkNode(sourceCode.visitorKeys, node, (child) => {
        if (child.type === 'AssignmentExpression') changed.add(ownerOf(child.left));
      });

      let used = false;
      walkNode(sourceCode.visitorKeys, scope, (child) => {
        if (used || child.range[1] <= node.range[1]) return false;
        if (child.range[0] < node.range[1]) return true;
        // `return result` passes on the `result.error` of the switch, but `result.value` does not
        const isWholeOwner =
          child.type === 'Identifier' && child.name === owner && !(child.parent.type === 'MemberExpression' && child.parent.object === child);
        const isChanged = child.type === 'Identifier' && changed.has(child.name);
        if (isWholeOwner || isChanged || sourceCode.getText(child) === text) used = true;
        return !used;
      });
      return used;
    }

    function* uncoveredTags({ node, error }: TagSwitch): Question<string[]> {
      const type = yield* checker.getTypeAtLocation.gen(toTs(error));
      const missing = new Set(canHaveMembers(type) ? yield* errorTags(checker, type) : []);
      if (missing.size === 0) return [];
      for (const { test } of node.cases) {
        if (test?.type === 'Literal') {
          missing.delete(String(test.value));
          continue;
        }
        const values = yield* literalValues(checker, yield* checker.getTypeAtLocation.gen(toTs(test!)));
        // A case that can be anything may be the missing one
        if (values.length !== 1) return [];
        missing.delete(values[0]!);
      }
      return [...missing];
    }

    return {
      SwitchStatement(node) {
        const error = taggedValue(node.discriminant);
        if (error && node.cases.every(({ test }) => test) && !leavesTheRest(node)) switches.push({ node, error });
      },

      'Program:exit'() {
        const answers = ask(switches.map(uncoveredTags));
        switches.forEach((found, i) => {
          const tags = answers[i] ?? [];
          if (tags.length === 0 || isHandledAfter(found)) return;
          context.report({ node: found.node.discriminant, messageId: 'uncoveredCases', data: { tags: tags.join(', ') } });
        });
      },
    };
  },
});
