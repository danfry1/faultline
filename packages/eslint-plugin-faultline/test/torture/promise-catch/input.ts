import { defineErrors, fromUnknown, isErrorTag, throws } from 'faultline';

const E = defineErrors('E', { A: { status: 400 }, B: { status: 400 } });
declare const log: (entry: unknown) => void;
class Repo {
  find = throws([E.A, E.B], async (id: string) => {
    if (id) throw E.A();
    throw E.B();
  });
}
const repo = new Repo();

export const dropped = () => repo.find('1').catch(() => null); // line 13
export const droppedLater = () => repo.find('1').then((x) => x).catch(() => null); // line 14
export const half = () => repo.find('1').catch((e) => (isErrorTag(e, E.A) ? 1 : 2)); // line 15
export const second = () => repo.find('1').then((x) => x, () => null); // line 16
export const both = () => repo.find('1').catch((e) => (isErrorTag(e, E) ? 1 : 2));
export const typed = () => repo.find('1').catch((e) => fromUnknown(e));
export const named = () => repo.find('1').catch(log);
export const again = () => repo.find('1').catch((e) => { throw e; });
export const untyped = () => fetch('/').catch(() => null);

export async function keepsCause() {
  try { return await repo.find('1'); } catch (e) { throw E.B().withCause(e); } // line 24
}
export async function keepsCauseInNative() {
  try { return await repo.find('1'); } catch (e) { throw new Error('no', { cause: e }); } // line 27
}
export async function losesCause() {
  try { return await repo.find('1'); } catch (e) { throw new Error(String(e)); } // line 30
}
export async function handledInside() {
  try { return await repo.find('1').catch(log); } catch { return null; } // line 33
}
// The caught error does not escape: E.B is thrown in its place
export const replaced = throws([E.B], async () => {
  try { return await repo.find('1'); } catch (e) { throw E.B().withCause(e); } // line 37
});

declare const respond: (error: unknown, status: number) => Response;
declare const logger: { error(entry: unknown): void };
export async function delegates() {
  try { return await repo.find('1'); } catch (e) { return respond(e, 500); } // line 43
}
export async function delegatesInObject() {
  try { return await repo.find('1'); } catch (e) { return Response.json({ error: e }); } // line 46
}
export async function onlyLogs() {
  try { return await repo.find('1'); } catch (e) { logger.error({ err: e }); return null; } // line 49
}
export async function onlyPrints() {
  try { return await repo.find('1'); } catch (e) { return respond(String(e), 500); } // line 52
}
export function assertNever(value: never): never {
  throw new Error(`Unexpected ${String(value)}`); // line 55
}
