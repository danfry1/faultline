import type * as TS from '@typescript/native/ast';
import type { Checker } from '@typescript/native/sync';
import { ts } from './compiler';
import { isText, nameOf, nameText, property, unwrap } from './syntax';

/** The API docs of one operation, of which `errorResponses` makes the errors. */
export interface OperationDocs {
  /** The object that has the `responses`. */
  readonly id: string;
  /** The first `errorResponses(…)`, which is where to add an error. */
  readonly node: TS.Node;
  readonly tags: ReadonlySet<string>;
  /** Statuses that are written by hand: `404`, or `4XX`. */
  readonly statuses: ReadonlySet<string>;
  readonly combined: boolean;
}

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head']);

/** Unlike the position alone, this tells `a` and `a.b` apart. */
export const nodeId = (node: TS.Node): string => `${node.getSourceFile().fileName}:${node.pos}:${node.end}`;

/** What a name stands for: the value of the variable or property that it leads to. */
export function valueOf(expression: TS.Expression, checker: Checker, depth = 0): TS.Expression {
  const node = unwrap(expression);
  if (depth > 5 || !(ts.isIdentifier(node) || ts.isPropertyAccessExpression(node))) return node;
  let symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : node);
  if (symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
  const declaration = symbol?.declarations[0]?.resolve();
  const value = declaration && (ts.isVariableDeclaration(declaration) || ts.isPropertyAssignment(declaration)) ? declaration.initializer : undefined;
  return value ? valueOf(value, checker, depth + 1) : node;
}

/** The object literals that a call is given for its docs: `describeRoute({ … })`, `{ schema: { … } }` or a name for one. */
export function objectsIn(expression: TS.Expression, checker: Checker, depth = 0): TS.ObjectLiteralExpression[] {
  const node = valueOf(expression, checker);
  if (depth > 5) return [];
  if (ts.isCallExpression(node)) return node.arguments.flatMap((given) => objectsIn(given, checker, depth + 1));
  if (!ts.isObjectLiteralExpression(node)) return [];
  const schema = property(node, 'schema');
  return [node, ...(schema ? objectsIn(schema, checker, depth + 1) : [])];
}

/** Reads `responses: { 201: …, ...errorResponses(Errors) }`. Undefined without `errorResponses`, or if a part is not clear. */
export function readDocs(
  node: TS.Node,
  checker: Checker,
  sourceTags: (source: TS.Expression, checker: Checker) => readonly string[],
): OperationDocs | undefined {
  if (!ts.isPropertyAssignment(node) || !['responses', 'response'].includes(nameText(nameOf(node)) ?? '')) return undefined;
  const tags = new Set<string>();
  const statuses = new Set<string>();
  let first: TS.Node | undefined;
  let combined = false;

  /** Whether everything in it is understood. */
  const read = (expression: TS.Expression): boolean => {
    const value = valueOf(expression, checker);
    if (ts.isCallExpression(value)) {
      if (nameText(ts.isPropertyAccessExpression(value.expression) ? value.expression.name : value.expression) !== 'errorResponses') return false;
      const [source, options] = value.arguments;
      const found = source ? sourceTags(source, checker) : [];
      if (found.length === 0) return false;
      for (const tag of found) tags.add(tag);
      if (options) {
        const given = valueOf(options, checker);
        if (!ts.isObjectLiteralExpression(given)) return false;
        const flag = property(given, 'combined');
        // Anything but `false` may turn it on
        if (flag && flag.kind !== ts.SyntaxKind.FalseKeyword) combined = true;
      }
      first ??= value;
      return true;
    }
    if (!ts.isObjectLiteralExpression(value)) return false;
    return value.properties.every((member) => {
      if (ts.isSpreadAssignment(member)) return read(member.expression);
      const name = nameOf(member);
      const status = name && ts.isNumericLiteral(name) ? name.text : nameText(name);
      // `default` describes every other response
      if (!status || !/^[1-5](\d\d|XX)$/i.test(status)) return false;
      statuses.add(status.toUpperCase());
      return true;
    });
  };
  if (!read(node.initializer) || !first) return undefined;
  return { id: nodeId(node.parent), node: first, tags, statuses, combined };
}

/** Reads `'/users/{id}': { get: operation }`, as in the `paths` of a document. */
export function readPathItem(node: TS.Node, checker: Checker): { method: string; path: string; id: string }[] {
  if (!ts.isPropertyAssignment(node) || !isText(node.name) || !node.name.text.startsWith('/')) return [];
  const path = node.name.text;
  const item = valueOf(node.initializer, checker);
  if (!ts.isObjectLiteralExpression(item)) return [];
  return item.properties.flatMap((member) => {
    const method = nameText(nameOf(member));
    if (!method || !HTTP_METHODS.has(method) || !ts.isPropertyAssignment(member)) return [];
    return [{ method: method.toUpperCase(), path, id: nodeId(valueOf(member.initializer, checker)) }];
  });
}

/** The same for `/users/:id`, `/users/{userId}` and `/users/:id(\\d+)`. */
export const pathShape = (path: string): string =>
  path.split('/').filter(Boolean).map((part) => (/^[:{]/.test(part) ? ':' : part)).join('/');

/** Whether the docs say that a client can get this error. */
export function covers(docs: OperationDocs, tag: string, status: number): boolean {
  return docs.tags.has(tag) || docs.statuses.has(String(status)) || docs.statuses.has(`${Math.floor(status / 100)}XX`);
}
