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

/** Where the errors of an inline callback surface, in the function around it. */
export interface CallbackExit {
  /** `Promise.all(…)` */
  readonly list: TSESTree.CallExpression;
  /** The `await` in front of it, whose surrounding `try` can catch the errors. */
  readonly awaited: TSESTree.AwaitExpression | undefined;
}

/**
 * For the callback in `Promise.all(ids.map(async (id) => …))`: an `async` function without a
 * declaration, so its type does not tell what it rejects with, but its errors end up in the list.
 */
export function callbackExit(fn: TSESTree.Node): CallbackExit | undefined {
  if ((fn.type !== 'ArrowFunctionExpression' && fn.type !== 'FunctionExpression') || !fn.async) return undefined;
  const map = fn.parent;
  if (map.type !== 'CallExpression' || map.arguments[0] !== fn || nameOf(map.callee) !== 'map') return undefined;

  // Up through `[...ids.map(…)] as const` to the call it is given to
  let node: TSESTree.Node = map;
  while (['ArrayExpression', 'SpreadElement', 'TSAsExpression'].includes(node.parent?.type ?? '')) node = node.parent!;
  const list = node.parent;
  if (list?.type !== 'CallExpression' || list.arguments[0] !== node || !promiseList(list)) return undefined;

  const { parent } = list;
  if (parent.type === 'AwaitExpression') return { list, awaited: parent };
  const isReturned =
    parent.type === 'ReturnStatement' || (parent.type === 'ArrowFunctionExpression' && parent.body === list);
  return isReturned ? { list, awaited: undefined } : undefined;
}

/** The tags that the type of a promise, or a list of promises, declares. */
export function* declaredRejections(
  { checker, toTs }: TypeServices,
  { kind, node }: Rejecting,
): Question<string[]> {
  const type = yield* checker.getTypeAtLocation.gen(toTs(node));
  return yield* (kind === 'list' ? listRejectionTags : rejectionTags)(checker, type);
}
