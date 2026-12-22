import { defineErrors, isErrorTag, throws } from 'faultline';

const E = defineErrors('E', { A: { status: 400 }, B: { status: 400 } });
const loadA = throws([E.A], async (id: string) => { if (id) throw E.A(); return 1; });
const loadB = throws([E.B], async (id: string) => { if (id) throw E.B(); return 1; });
declare const ids: string[];
declare const later: (work: () => Promise<unknown>) => void;

export const awaited = throws([E.A], async () => {
  await Promise.all(ids.map(async (id) => {
    await loadA(id);
    await loadB(id); // line 12
  }));
});
export const returned = throws([E.A], async () =>
  Promise.all(ids.map(async (id) => loadB(id)))); // line 16
export const thrown = throws([E.A], async () => {
  await Promise.all([...ids.map(async (id) => {
    if (id) throw E.B(); // line 19
  })]);
});
export const nested = throws([E.A], async (rows: string[][]) => {
  await Promise.all(rows.map(async (row) => {
    await Promise.all(row.map(async (id) => { await loadB(id); })); // line 24
  }));
});
export const caughtInside = throws([E.A], async () => {
  await Promise.all(ids.map(async (id) => {
    try { await loadB(id); } catch (e) { throw E.A().withCause(e); }
  }));
});
export const caughtOutside = throws([E.A], async () => {
  try {
    await Promise.all(ids.map(async (id) => { await loadB(id); }));
    await Promise.all(ids.map(async (id) => loadB(id)));
  } catch (e) { throw E.A().withCause(e); }
});
export const notCaught = throws([E.A], async () => {
  try {
    return Promise.all(ids.map(async (id) => { await loadB(id); })); // line 40
  } catch (e) { throw E.A().withCause(e); }
});
export const elsewhere = throws([E.A], async () => {
  later(async () => { await loadB('1'); });
  await Promise.allSettled(ids.map(async (id) => { await loadB(id); }));
  ids.map(async (id) => { await loadB(id); });
});

export async function dropped() {
  try {
    await Promise.all(ids.map(async (id) => { await loadA(id); }));
  } catch { return null; } // line 52
}
export async function handled() {
  try {
    await Promise.all(ids.map(async (id) => { await loadA(id); }));
  } catch (e) { if (!isErrorTag(e, E.A)) throw e; }
}
export async function notAwaited() {
  try { later(async () => { await loadA('1'); }); } catch { return null; }
}
