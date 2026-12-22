import type { TSESTree } from '@typescript-eslint/utils';
import type { TypeServices } from './type-services';
import { factoryTags } from './type-analysis';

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
  /** Whether an error thrown in its place keeps it, for example as its cause. */
  readonly wraps: boolean;
  /** Whether the error is rethrown or given to something other than `isErrorTag`. */
  readonly passedOn: boolean;
  /** Whether it is given to a function that can handle it, so not one that only logs or prints it. */
  readonly delegated: boolean;
}

/** The code that receives a caught error: a catch clause, or a function given to `.catch()`. */
export interface Handler {
  readonly node: TSESTree.Node;
  readonly param: TSESTree.Node | null | undefined;
  readonly body: TSESTree.Node;
}

/** The function that handles the rejection of this promise, as in `promise.catch(fn)`. */
export function rejectionHandlerOf(promise: TSESTree.Node): TSESTree.Node | undefined {
  const member = promise.parent;
  if (member?.type !== 'MemberExpression' || member.object !== promise) return undefined;
  const call = member.parent;
  if (call.type !== 'CallExpression' || call.callee !== member || member.property.type !== 'Identifier') {
    return undefined;
  }
  switch (member.property.name) {
    case 'catch': return call.arguments[0];
    case 'then': return call.arguments[1] ?? rejectionHandlerOf(call);
    case 'finally': return rejectionHandlerOf(call);
    default: return undefined;
  }
}

const LOG_METHODS = new Set(['debug', 'error', 'info', 'log', 'trace', 'warn']);

/** `console.error(e)`, `logger.warn(e)`, `log(e)`, `String(e)` and `JSON.stringify(e)`: the error is lost after these. */
function onlyPrints({ callee }: TSESTree.CallExpression | TSESTree.NewExpression): boolean {
  if (callee.type === 'Identifier') return callee.name === 'String' || LOG_METHODS.has(callee.name);
  if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier') return false;
  const { object, property } = callee;
  return (
    LOG_METHODS.has(property.name) ||
    (object.type === 'Identifier' && (object.name === 'console' || (object.name === 'JSON' && property.name === 'stringify')))
  );
}

/** What a handler does with the error it caught. */
export function analyzeCatch(
  handler: Handler,
  visitorKeys: VisitorKeys,
  { checker, toTs, ask }: TypeServices,
): CatchUsage {
  const name = handler.param?.type === 'Identifier' ? handler.param.name : undefined;
  const isCaughtError = (n: TSESTree.Node | null | undefined): boolean =>
    n?.type === 'Identifier' && n.name === name;

  /** Whether `new AppFailure(e)`, `new Error('…', { cause: e })` or `X.Failed().withCause(e)` is given the error. */
  const isGivenError = (call: TSESTree.Node | null | undefined): boolean =>
    (call?.type === 'NewExpression' || call?.type === 'CallExpression') &&
    call.arguments.some((arg) =>
      isCaughtError(arg) ||
      (arg.type === 'ObjectExpression' &&
        arg.properties.some((p) => p.type === 'Property' && isCaughtError(p.value))),
    );

  const testedTags = new Set<string>();
  let rethrows = false;
  let wraps = false;
  let given = false;
  let delegated = false;

  walkNode(visitorKeys, handler.body, (node) => {
    if (node.type === 'ThrowStatement') {
      if (isCaughtError(node.argument)) rethrows = true;
      else if (isGivenError(node.argument)) wraps = true;
    }
    if (node.type !== 'CallExpression' && node.type !== 'NewExpression') return;

    if (node.callee.type === 'Identifier' && node.callee.name === 'isErrorTag') {
      const source = node.arguments[1];
      if (!source) return;
      const type = checker.getTypeAtLocation(toTs(source));
      const tags = type.isStringLiteralType()
        ? [type.value]
        : ask([factoryTags(checker, type)]).flat();
      for (const tag of tags) testedTags.add(tag);
    } else if (isGivenError(node)) {
      given = true;
      if (!onlyPrints(node)) delegated = true;
    }
  });

  return { testedTags, rethrows, wraps, passedOn: rethrows || wraps || given, delegated };
}
