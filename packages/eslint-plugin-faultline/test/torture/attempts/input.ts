import { attempt as run, attemptAsync, defineErrors, narrowError, SystemErrors, throws } from 'faultline';

const E = defineErrors('E', { A: { status: 400 }, B: { status: 400 } });
const F = defineErrors('F', { C: {} });
const load = throws(E, async (id: string) => {
  if (id) throw E.A();
  throw E.B();
});
const late = throws([SystemErrors.Unexpected], async () => { throw SystemErrors.Unexpected({}); });
const list = [E.A, E.B];
const constant = [E.A, F] as const;
const options = { errors: E };

export const hidden = () => attemptAsync(() => load('1')); // line 14
export const hiddenInBlock = () => attemptAsync(async (signal) => { await fetch('/', { signal }); return await load('1'); }); // line 15
export const hiddenReference = () => attemptAsync(late.name ? load : load); // line 16
export const hiddenByName = () => attemptAsync(load.bind(null, '1')); // line 17
export const half = () => attemptAsync(() => load('1'), { errors: E.A }); // line 18
export const halfOfConstant = () => attemptAsync(() => load('1'), { errors: constant }); // line 19
export const thrown = () => run(() => { throw E.A(); }); // line 20
export const pending = (promise: ReturnType<typeof load>) => attemptAsync(() => promise); // line 21
export const withSignal = (signal: AbortSignal) => attemptAsync(() => load('1'), { signal }); // line 22

export const group = () => attemptAsync(() => load('1'), { errors: E });
export const both = () => attemptAsync(() => load('1'), { errors: [E.A, E.B] });
export const listed = () => attemptAsync(() => load('1'), { errors: list }); // line 26
export const spread = () => attemptAsync(() => load('1'), { errors: [...list, F] }); // line 27
export const mapped = () => attemptAsync(() => load('1'), { mapUnknown: () => F.C() }); // line 28
export const elsewhere = () => attemptAsync(() => load('1'), options); // line 29
export const spreadOptions = () => attemptAsync(() => load('1'), { ...options }); // line 30
export const unexpected = () => attemptAsync(() => late()); // line 31
export const untyped = () => run(() => JSON.parse('1') as unknown); // line 32
export const handled = () => attemptAsync(() => load('1').catch((e) => { throw e; }), { errors: E }); // line 33

// `attemptAsync` does not throw what the function in it does
export async function insideTry() {
  try { return await attemptAsync(() => load('1'), { errors: E }); } catch { return null; } // line 37
}
export async function narrowsList() {
  try { return await load('1'); } catch (e) { return narrowError(e, list); } // line 40
}
export async function nested() {
  return attemptAsync(async () => {
    const inner = await attemptAsync(() => load('1')); // line 44
    return inner;
  });
}

// Not the one of this library
export namespace Other {
  const attemptAsync = (fn: () => Promise<unknown>) => fn();
  void attemptAsync;
}
