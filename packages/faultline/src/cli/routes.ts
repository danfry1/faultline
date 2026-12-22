import type * as TS from '@typescript/native/ast';
import type { Checker } from '@typescript/native/sync';
import { objectsIn } from './api-docs';
import { ts } from './compiler';
import { isFunctionLiteral, isText, property, unwrap } from './syntax';

/** Frameworks that give the errors of a route to a handler. */
export type Framework = 'express' | 'hono' | 'fastify';

const ROUTE_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'all', 'on', 'use', 'route', 'openapi']);
const CANDIDATES = new Set([...ROUTE_METHODS, 'register', 'basePath', 'onError', 'setErrorHandler']);

/** A call on an app or a router, before it is known what its arguments are. */
export interface AppCall {
  readonly framework: Framework;
  /** The app or router it is called on. */
  readonly app: TS.Expression;
  readonly does: 'route' | 'middleware' | 'mount' | 'base path' | 'handle errors';
  /** `GET`, for a route. */
  readonly method?: string;
  readonly path?: string;
  /** The functions or routers that it is given. */
  readonly given: readonly TS.Expression[];
}

/** Which framework an app or router belongs to, by what only it can do. */
function frameworkOf(app: TS.Expression, checker: Checker): Framework | undefined {
  const type = checker.getTypeAtLocation(app);
  if (type.getProperty('setErrorHandler')) return 'fastify';
  if (type.getProperty('onError') && type.getProperty('get')) return 'hono';
  if (type.getProperty('use') && type.getProperty('param') && type.getProperty('get')) return 'express';
  return undefined;
}

const isObject = (node: TS.Expression): boolean => ts.isObjectLiteralExpression(unwrap(node));

/** The text of a path, or the code that makes it. */
const pathText = (node: TS.Expression | undefined): string | undefined => node && (isText(node) ? node.text : node.getText());

const methodText = (node: TS.Expression | undefined): string =>
  !node
    ? 'ALL'
    : ts.isArrayLiteralExpression(node)
      ? node.elements.map((element) => methodText(element)).join('|')
      : (pathText(node) ?? '').toUpperCase();

const parameterCount = (node: TS.Expression, checker: Checker): number =>
  Math.max(0, ...checker.getTypeAtLocation(node).getCallSignatures().map((signature) => signature.getParameters().length));

/** Reads a call such as `app.get('/users', …)`, `app.use(router)` or `app.onError(…)`. */
export function readAppCall(call: TS.CallExpression, checker: Checker): AppCall | undefined {
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || !CANDIDATES.has(callee.name.text)) return undefined;
  const name = callee.name.text;
  const args = [...call.arguments];
  const [first, second] = args;
  if (!first) return undefined;

  // `router.route('/users').get(…).post(…)` in Express has the path in front
  let target = unwrap(callee.expression);
  while (ts.isCallExpression(target) && ts.isPropertyAccessExpression(target.expression)) {
    const [path] = target.arguments;
    const app = target.expression.expression;
    if (target.expression.name.text === 'route' && target.arguments.length === 1 && path && frameworkOf(app, checker) === 'express') {
      return { framework: 'express', app, does: 'route', method: name.toUpperCase(), path: pathText(path), given: args };
    }
    target = unwrap(app);
  }

  const app = callee.expression;
  const framework = frameworkOf(app, checker);
  if (!framework) return undefined;
  const isMountable = (node: TS.Expression | undefined): node is TS.Expression => !!node && frameworkOf(node, checker) === framework;

  if (name === 'onError' || name === 'setErrorHandler') return { framework, app, does: 'handle errors', given: [first] };
  // Hono makes another app of it: `const v1 = app.basePath('/v1')`
  if (name === 'basePath') return framework === 'hono' ? { framework, app, does: 'base path', path: pathText(first), given: [call] } : undefined;
  if (name === 'register') {
    const prefix = property(second, 'prefix');
    return framework === 'fastify' ? { framework, app, does: 'mount', path: pathText(prefix), given: [first] } : undefined;
  }
  if (name === 'openapi') {
    // `app.openapi(createRoute({ method, path, responses }), handler)` in @hono/zod-openapi
    const [route] = objectsIn(first, checker);
    const path = pathText(property(route, 'path'))?.replace(/\{(\w+)\}/g, ':$1');
    return framework === 'hono' && path && second
      ? { framework, app, does: 'route', method: methodText(property(route, 'method')), path, given: args.slice(1) }
      : undefined;
  }
  if (name === 'route') {
    if (framework === 'fastify') {
      const handler = property(first, 'handler');
      return handler && { framework, app, does: 'route', method: methodText(property(first, 'method')), path: pathText(property(first, 'url')), given: [handler] };
    }
    return isMountable(second) ? { framework, app, does: 'mount', path: pathText(first), given: [second] } : undefined;
  }
  if (name === 'use') {
    if (framework === 'fastify') return undefined;
    const hasPath = !ts.isIdentifier(first) && !ts.isCallExpression(first) && !isFunctionLiteral(unwrap(first)) && !isMountable(first);
    const given = hasPath ? args.slice(1) : args;
    const path = hasPath ? pathText(first) : undefined;
    if (given.some(isMountable)) return { framework, app, does: 'mount', path, given: given.filter(isMountable) };
    // What makes a function an error handler in Express is that it has four parameters
    const isHandler = framework === 'express' && given.some((node) => parameterCount(node, checker) === 4);
    return { framework, app, does: isHandler ? 'handle errors' : 'middleware', path, given };
  }
  if (name === 'on' && (framework !== 'hono' || !second)) return undefined;
  const [method, path, rest] = name === 'on' ? [methodText(first), second, args.slice(2)] : [name.toUpperCase(), first, args.slice(1)];
  // `app.get('setting')` reads a setting in Express
  if (rest.length === 0) return undefined;
  const given = rest.flatMap((node) => (isObject(node) ? property(node, 'handler') ?? [] : [node]));
  return { framework, app, does: 'route', method, path: pathText(path), given };
}

/** `/users/` and `/:id` to `/users/:id`. */
export function joinPaths(...paths: readonly (string | undefined)[]): string {
  const joined = paths.flatMap((path) => (path ?? '').split('/')).filter(Boolean).join('/');
  return `/${joined}`;
}
