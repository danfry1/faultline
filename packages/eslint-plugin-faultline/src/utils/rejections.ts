import type { TSESTree } from '@typescript-eslint/utils';
import type { TypeServices } from './type-services';
import { listRejectionTags, rejectionTags } from './type-analysis';
import type { Question } from './type-analysis';

/** Something whose rejection reaches whoever awaits it. */
export type Rejecting =
  | { readonly kind: 'call'; readonly node: TSESTree.CallExpression }
  /** A promise that was started earlier: `const user = loadUser(); …; await user`. */
  | { readonly kind: 'promise'; readonly node: TSESTree.Node }
  /** The list in `Promise.all(ids.map(load))`. */
  | { readonly kind: 'list'; readonly node: TSESTree.Node };

export const nameOf = (callee: TSESTree.Node): string | undefined =>
  callee.type === 'Identifier'
    ? callee.name
    : callee.type === 'MemberExpression' && callee.property.type === 'Identifier'
      ? callee.property.name
      : undefined;

/** The list given to `Promise.all` and `Promise.race`, which reject with the error of any element. */
export function promiseList({ callee, arguments: [list] }: TSESTree.CallExpression): TSESTree.Node | undefined {
  const isList =
    callee.type === 'MemberExpression' &&
    callee.object.type === 'Identifier' &&
    callee.object.name === 'Promise' &&
    ['all', 'race'].includes(nameOf(callee) ?? '');
  let inner: TSESTree.Node | undefined = list;
  while (inner?.type === 'TSAsExpression') inner = inner.expression;
  return isList ? inner : undefined;
}

/** What makes `node` reject when it does. Nested awaits are visited on their own. */
export function rejectingParts(node: TSESTree.Node): Rejecting[] {
  switch (node.type) {
    case 'CallExpression': {
      const list = promiseList(node);
      if (!list) return [{ kind: 'call', node }];
      return list.type === 'ArrayExpression'
        ? list.elements.flatMap((element): Rejecting[] => {
            if (!element) return [];
            return element.type === 'SpreadElement'
              ? [{ kind: 'list', node: element.argument }]
              : rejectingParts(element);
          })
        : [{ kind: 'list', node: list }];
    }
    case 'Identifier':
    case 'MemberExpression':
      return [{ kind: 'promise', node }];
    case 'ConditionalExpression':
      return [node.consequent, node.alternate].flatMap(rejectingParts);
    case 'LogicalExpression':
      return [node.left, node.right].flatMap(rejectingParts);
    case 'TSAsExpression':
    case 'TSNonNullExpression':
    case 'TSSatisfiesExpression':
    case 'ChainExpression':
      return rejectingParts(node.expression);
    default:
      return [];
  }
}

/** The tags that the type of a promise, or a list of promises, declares. */
export function* declaredRejections(
  { checker, toTs }: TypeServices,
  { kind, node }: Rejecting,
): Question<string[]> {
  const type = yield* checker.getTypeAtLocation.gen(toTs(node));
  return yield* (kind === 'list' ? listRejectionTags : rejectionTags)(checker, type);
}
