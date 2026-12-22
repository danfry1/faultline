import { defineErrors, err, isErrorTag, throws, toProblemDetails, type Infer, type Result } from 'faultline';

const E = defineErrors('E', { A: { status: 400 }, B: { status: 400 } });
const load = throws(E, async (id: string) => {
  if (id === 'a') throw E.A();
  if (id === 'b') throw E.B();
  return id;
});
declare function safe(): Promise<Result<number, Infer<typeof E>>>;
declare function log(e: unknown): void;

export async function dropsB() {
  try {
    return await load('x');
  } catch (e) {
    if (isErrorTag(e, E.A)) return 'a';
    return 'something else';
  }
}

export async function dropsBByString() {
  try { return await load('x'); } catch (e) { return isErrorTag(e, 'E.A') ? 'a' : 'other'; }
}

export async function fine() {
  try { await load('x'); } catch (e) { if (isErrorTag(e, E.A)) return 1; if (isErrorTag(e, E.B)) return 2; }
  try { await load('x'); } catch (e) { if (isErrorTag(e, E)) return 1; }
  try { await load('x'); } catch (e) { if (isErrorTag(e, E.A)) return 1; throw e; }
  try { await load('x'); } catch (e) { if (isErrorTag(e, E.A)) return 1; log(e); }
  try { await load('x'); } catch (e) { return toProblemDetails(e); }
  // A Result does not throw, and an error that is only created is not thrown
  try { await safe().then(log); } catch { return 0; }
  try { log(err(E.A())); } catch { return 0; }
  // The inner catch already deals with it
  try { try { await load('x'); } catch (e) { log(isErrorTag(e, E) && e.code); } } catch { return 0; }
}

export async function innerFinallyStillThrows() {
  try {
    try { await load('x'); } finally { log(1); }
  } catch {
    return 0;
  }
}

export function thrownHere(flag: boolean) {
  try {
    if (flag) throw E.A();
  } catch {
    return 0;
  }
}
