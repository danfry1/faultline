// The parts of each framework's types that the routes here use

export interface Req { params: Record<string, string>; path: string }
export interface Res { headersSent: boolean; json(body: unknown): void; status(code: number): Res }
export type Next = (error?: unknown) => void;
export type RequestHandler = (req: Req, res: Res, next: Next) => unknown;
export type ErrorRequestHandler = (error: any, req: Req, res: Res, next: Next) => unknown;
export declare const createMiddleware: (handler: HonoHandler) => HonoHandler;
interface Route { get(...handlers: RequestHandler[]): Route; post(...handlers: RequestHandler[]): Route }
export interface Router extends RequestHandler {
  param(name: string, handler: RequestHandler): this;
  use(...handlers: (RequestHandler | ErrorRequestHandler)[]): this;
  use(path: string, ...handlers: RequestHandler[]): this;
  get(name: string): unknown;
  get(path: string, ...handlers: RequestHandler[]): this;
  post(path: string, ...handlers: RequestHandler[]): this;
  route(path: string): Route;
}
export declare const express: { (): Router; Router(): Router };

export interface Context { req: { path: string; param(name: string): string }; json(body: unknown, status?: number): Response }
type HonoHandler = (c: Context, next: () => Promise<void>) => Promise<Response | void> | Response;
export declare class Hono {
  get(path: string, ...handlers: HonoHandler[]): this;
  post(path: string, ...handlers: HonoHandler[]): this;
  delete(path: string, ...handlers: HonoHandler[]): this;
  on(method: string | string[], path: string, ...handlers: HonoHandler[]): this;
  use(...handlers: HonoHandler[]): this;
  use(path: string, ...handlers: HonoHandler[]): this;
  route(path: string, app: Hono): this;
  basePath(path: string): Hono;
  onError(handler: (error: Error, c: Context) => Response | Promise<Response>): this;
}

export interface Reply { status(code: number): Reply; send(body: unknown): Reply }
type FastifyHandler = (request: { url: string; params: unknown }, reply: Reply) => unknown;
type Plugin = (app: Fastify, options: object) => Promise<void>;
export interface Fastify {
  get(path: string, handler: FastifyHandler): this;
  get(path: string, options: object, handler: FastifyHandler): this;
  route(options: { method: string | string[]; url: string; handler: FastifyHandler }): this;
  register(plugin: Plugin, options?: { prefix?: string }): this;
  setErrorHandler(handler: (error: Error & { statusCode?: number }, request: { url: string }, reply: Reply) => unknown): this;
}
export declare const fastify: () => Fastify;

// What `@hono/zod-openapi` and `hono-openapi` add
interface RouteConfig { method: string; path: string; responses: object }
export declare const createRoute: <R extends RouteConfig>(route: R) => R;
export declare class OpenAPIHono extends Hono {
  openapi(route: RouteConfig, handler: HonoHandler, hook?: (result: { success: boolean }) => void): this;
}
export declare const describeRoute: (docs: { responses: object }) => HonoHandler;
