import { all, defineErrors, err, isErr, ok, serializeError, throws, toClientResult, toErrorResponse, toProblemDetails, type AppError, type Result } from 'faultline';

const E = defineErrors('E', { A: { status: 400 }, B: { status: 500, message: (data: { host: string }) => data.host } });
declare const find: (id: string) => Result<{ id: string }, ReturnType<typeof E.B>>;
declare const wide: AppError;
declare const unknown: unknown;
const load = throws(E, async (id: string) => { if (id) throw E.A(); return id; });

interface Express { status(code: number): Express; setHeader(name: string, value: string): void; json(body: unknown): void; send(body: unknown): void; end(body: string): void }
interface Fastify { code(code: number): Fastify; header(name: string, value: string): Fastify; send(body: unknown): void }
interface Hono { json(body: unknown, status?: number): Response }
interface Queue { send(message: unknown): void }
declare const res: Express;
declare const reply: Fastify;
declare const c: Hono;
declare const queue: Queue;

export const web = () => Response.json(find('1')); // line 18
export const webError = () => Response.json(E.A(), { status: 400 }); // line 19
export const text = () => new Response(JSON.stringify(find('1'))); // line 20
export const hono = () => c.json({ error: wide }, 500); // line 21
export const express = () => res.status(400).json(E.A()); // line 22
export const expressSend = () => res.send({ ok: false, ...wide }); // line 23
export const node = () => res.end(JSON.stringify({ errors: [wide] })); // line 24
export const fastify = () => reply.code(400).send(E.A()); // line 25
export const json = () => Response.json(wide.toJSON()); // line 26
export const combined = () => Response.json(all([find('1'), find('2')])); // line 27
export const list = (results: Result<number, AppError>[]) => Response.json({ results }); // line 28
export const either = (failed: boolean) => c.json(failed ? E.A() : { id: 1 }); // line 29
export const caught = () => load('1').catch((e) => { res.json(e); }); // line 30
export function afterCheck() {
  const result = find('1');
  if (isErr(result)) return Response.json(result.error, { status: 500 }); // line 33
  return Response.json(result.value); // line 34
}

export const value = () => Response.json(ok(1).value); // line 37
export const safe = () => toErrorResponse(E.A()); // line 38
export const problem = () => res.status(400).json(toProblemDetails(E.A())); // line 39
export const parts = () => c.json({ code: wide.code, message: wide.message }); // line 40
export const trusted = () => Response.json(serializeError(wide)); // line 41
export const queued = () => queue.send(wide); // line 42
export const untyped = () => res.json(unknown); // line 43
export const read = (response: Response) => response.json(); // line 44
export const stored = () => JSON.stringify(err(E.A())); // line 45

interface Tree { name: string; children: Tree[]; parent?: Tree }
interface Outcome { id: string; failure?: { reason: string; error: AppError } }
declare const tree: Tree;
declare const outcome: Outcome;
const describe = (error: AppError) => ({ ok: false, error });
class Page { constructor(readonly error: AppError) {} toJSON() { return { code: this.error.code }; } }

export const throughVariable = () => {
  const body = { error: E.A() };
  res.status(400).json(body); // line 56
};
export const throughFunction = () => c.json(describe(wide), 500); // line 58
export const throughParameter = (body: { result: Result<number, AppError> }) => Response.json(body); // line 59
export const nested = () => reply.send(outcome); // line 60
export const listed = (rows: { id: string; error: AppError | null }[]) => Response.json({ rows }); // line 61
export const listedVariable = (rows: { id: string; error: AppError | null }[]) => Response.json(rows); // line 62
export const stringified = () => {
  const body = { errors: [wide] };
  return new Response(JSON.stringify(body)); // line 65
};

export const recursive = () => Response.json(tree); // line 68
export const ownJson = () => Response.json({ page: new Page(wide) }); // line 69
export const safeVariable = () => {
  const body = { error: toProblemDetails(wide), at: new Date(), retry: () => wide };
  return Response.json(body); // line 72
};
export const clientResult = () => Response.json({ result: toClientResult(find('1')) }); // line 74
export const partsInVariable = () => {
  const { code, message } = wide;
  const body = { code, message, details: { factory: E.A } };
  return c.json(body); // line 78
};
export const toQueue = () => {
  const job = { error: wide };
  queue.send(job); // line 82
};
type Json = string | number | null | Json[] | { [key: string]: Json };
export const recursiveList = (body: Json) => Response.json(body); // line 85

declare function work(): Promise<{ id: string }>;
export async function sendsWhatItCaught() {
  try {
    res.json(await work());
  } catch (e) {
    if (typeof e === 'string') return res.json(e); // line 92
    if (e instanceof Error) return res.json({ message: e.message }); // line 93
    console.error(JSON.stringify(e)); // line 94
    res.status(500).json({ ok: false, error: e }); // line 95
  }
}
export const inCallback = () => work().then((user) => Response.json(user), (reason) => Response.json(reason)); // line 98
export const inCatch = () => work().catch((e: unknown) => reply.code(500).send(e)); // line 99
export async function safely() {
  try {
    return await work();
  } catch (e) {
    queue.send(e); // line 104
    return [e].map((e: unknown) => res.json(e)).length ? toErrorResponse(e) : res.json(toProblemDetails(e)); // line 105
  }
}
