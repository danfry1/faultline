import { defineErrors, throws } from 'faultline';

const E = defineErrors('E', { A: { status: 400 }, B: { status: 400 } });
const loadA = throws([E.A], async (id: string) => { if (id) throw E.A(); return 1; });
const loadB = throws([E.B], async (id: string) => { if (id) throw E.B(); return 1; });
declare const ids: string[];
declare const cache: { entry: ReturnType<typeof loadB> };

export const stored = throws([E.A], async () => {
  const a = loadA('1');
  const b = loadB('1');
  return (await a) + (await b); // line 12
});
export const mapped = throws([E.A], async () => {
  await Promise.all(ids.map(loadA));
  return await Promise.all(ids.map(loadB)); // line 16
});
export const listed = throws([E.A], async () => {
  const b = loadB('1');
  return await Promise.all([loadA('1'), b]); // line 20
});
export const spread = throws([E.A], async () => Promise.all([...ids.map(loadB)])); // line 22
export const property = throws([E.A], async () => await cache.entry); // line 23
export const caughtLater = throws([E.A], async () => {
  const b = loadB('1');
  try { return await b; } catch (e) { throw E.A().withCause(e); }
});
export const settled = throws([E.A], async () => {
  const b = loadB('1').catch(() => 0); // line 29
  return await b;
});

export async function dropsStored() {
  const a = loadA('1');
  try { return await a; } catch { return null; } // line 35
}
export async function dropsList() {
  try { return await Promise.all(ids.map(loadA)); } catch { return null; } // line 38
}
export const dropsListLater = () => Promise.all(ids.map(loadA)).catch(() => null); // line 40
export async function untyped() {
  const a = fetch('/');
  try { return await a; } catch { return null; }
}
// Clears a cache when it fails; whoever awaits the promise gets the error
export function observes() {
  const a = loadA('1');
  a.catch(() => { ids.length = 0; });
  return a;
}
