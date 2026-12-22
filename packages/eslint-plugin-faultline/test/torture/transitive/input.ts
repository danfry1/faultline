import { defineErrors, isErrorTag, throws, type Infer, type TypedPromise } from 'faultline';

const E = defineErrors('E', { A: {}, B: {} });
declare function throwsB(): TypedPromise<number, Infer<typeof E.B>>;
declare function throwsAB(): TypedPromise<number, Infer<typeof E>>;
declare const flag: boolean;

export const direct = throws(E.A, async () => {
  if (flag) throw E.A();
  if (flag) throw E.B();
  await throwsB();
  return 1;
});

export const shapes = throws([E.A], async () => {
  await (flag ? throwsB() : 1);
  await Promise.all([throwsB(), 1]);
  if (flag) return throwsB();
  return (await throwsB()) + 1;
});

export const concise = throws(E.A, () => throwsB());

export class Service {
  load = throws(E.A, async (id: string) => {
    if (id) throw E.B();
    return id;
  });
}

export const handled = throws(E.A, async () => {
  try {
    await throwsB();
    if (flag) throw E.B();
  } catch (e) {
    if (isErrorTag(e, E.B)) return 0;
    throw E.A();
  }
  await Promise.allSettled([throwsB()]);
  await throwsB().catch(() => 0);
  const later = async () => throwsB();
  void later;
  return 1;
});

export const stillEscapes = throws(E.A, async () => {
  try {
    if (flag) return 1;
  } catch {
    await throwsB();
  } finally {
    await throwsB();
  }
  try {
    await throwsB();
  } finally {
    void 0;
  }
  return 2;
});

export const covered = throws(E, async () => (await throwsAB()) + 1);

export const rethrown = throws(E.A, async () => {
  try {
    await throwsB();
  } catch (e) {
    throw e;
  }
  try {
    await throwsB();
  } catch (e) {
    if (isErrorTag(e, E.B)) return 0;
    throw e;
  }
  return 1;
});
