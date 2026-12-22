import type { TSESTree } from '@typescript-eslint/utils';
import type ts from 'typescript';
import { extractErrorTagsFromOutputType } from './type-analysis';

type VisitorKeys = Record<string, readonly string[] | undefined>;

/**
 * Visits a node and its descendants by the source code's visitor keys, which
 * avoids the circular `parent` pointers. Return `false` to skip a node's children.
 */
export function walkNode(
  visitorKeys: VisitorKeys,
  node: TSESTree.Node,
  callback: (n: TSESTree.Node) => boolean | void,
): void {
  if (callback(node) === false) return;

  for (const key of visitorKeys[node.type] ?? []) {
    // Visitor keys name properties that hold a node or a list of nodes
    const child = (node as unknown as Record<string, unknown>)[key];
    for (const item of Array.isArray(child) ? child : [child]) {
      if (item && typeof item === 'object' && 'type' in item) {
        walkNode(visitorKeys, item as TSESTree.Node, callback);
      }
    }
  }
}

/** Whether `throw e` rethrows the `e` of a catch clause, `.catch(e => …)` or `.then(…, e => …)`. */
export function isRethrow(node: TSESTree.ThrowStatement): boolean {
  const { argument } = node;
  if (argument?.type !== 'Identifier') return false;
  const isThrown = (param: TSESTree.Node | null | undefined): boolean =>
    param?.type === 'Identifier' && param.name === argument.name;

  for (let current: TSESTree.Node | undefined = node.parent; current; current = current.parent) {
    if (current.type === 'CatchClause' && isThrown(current.param)) return true;
    if (
      (current.type === 'ArrowFunctionExpression' || current.type === 'FunctionExpression') &&
      current.params.some(isThrown)
    ) {
      return isRejectionHandler(current);
    }
  }
  return false;
}

function isRejectionHandler(fn: TSESTree.ArrowFunctionExpression | TSESTree.FunctionExpression): boolean {
  const call = fn.parent;
  if (call.type !== 'CallExpression' || call.callee.type !== 'MemberExpression') return false;
  const { property } = call.callee;
  if (property.type !== 'Identifier') return false;
  return (
    (property.name === 'catch' && call.arguments[0] === fn) ||
    (property.name === 'then' && call.arguments[1] === fn)
  );
}

export interface CatchUsage {
  /** Tags tested with `isErrorTag`. */
  readonly testedTags: ReadonlySet<string>;
  readonly rethrows: boolean;
  /** Whether the error is rethrown or given to something other than `isErrorTag`. */
  readonly passedOn: boolean;
}

/** What a catch clause does with the error it caught. */
export function analyzeCatch(
  handler: TSESTree.CatchClause,
  visitorKeys: VisitorKeys,
  checker: ts.TypeChecker,
  toTsNode: (node: TSESTree.Node) => ts.Node,
): CatchUsage {
  const name = handler.param?.type === 'Identifier' ? handler.param.name : undefined;
  const isCaughtError = (n: TSESTree.Node | null | undefined): boolean =>
    n?.type === 'Identifier' && n.name === name;

  const testedTags = new Set<string>();
  let rethrows = false;
  let given = false;

  walkNode(visitorKeys, handler.body, (node) => {
    if (node.type === 'ThrowStatement' && isCaughtError(node.argument)) rethrows = true;
    if (node.type !== 'CallExpression' && node.type !== 'NewExpression') return;

    if (node.callee.type === 'Identifier' && node.callee.name === 'isErrorTag') {
      const source = node.arguments[1];
      if (!source) return;
      const type = checker.getTypeAtLocation(toTsNode(source));
      const tags = type.isStringLiteral()
        ? [type.value]
        : extractErrorTagsFromOutputType(checker, type);
      for (const tag of tags) testedTags.add(tag);
    } else if (node.arguments.some((arg) => isCaughtError(arg))) {
      given = true;
    }
  });

  return { testedTags, rethrows, passedOn: rethrows || given };
}
