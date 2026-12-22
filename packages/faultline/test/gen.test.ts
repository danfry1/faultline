import { describe, expect, test } from 'bun:test';
import { defineErrors, err, gen, ok, type Result, type Infer } from '../src/index';

const Errors = defineErrors('T', { A: {}, B: {} });
type A = Infer<typeof Errors.A>;
const fail = (): Result<number, A> => err(Errors.A());
const one = (): Result<number, A> => ok(1);

describe('gen', () => {
  test('unwraps each step and wraps the return value', async () => {
    expect(gen(function* () { return (yield* one()) + (yield* one()); })).toMatchObject({ _type: 'ok', value: 2 });
    expect(await gen(async function* () { return (yield* await Promise.resolve(one())) + (yield* one()); })).toMatchObject({ value: 2 });
  });

  test('stops at the first err and runs finally blocks, but not catch blocks', async () => {
    const seen: string[] = [];
    const sync = gen(function* () {
      try {
        yield* fail();
        seen.push('after');
      } catch {
        seen.push('catch');
      } finally {
        seen.push('finally');
      }
      return 1;
    });
    const async_ = await gen(async function* () {
      try {
        yield* await Promise.resolve(fail());
        seen.push('after');
      } finally {
        await Bun.sleep(1);
        seen.push('async finally');
      }
      return 1;
    });

    expect(sync).toMatchObject({ _type: 'err', error: { _tag: 'T.A' } });
    expect(async_).toMatchObject({ _type: 'err', error: { _tag: 'T.A' } });
    expect(seen).toEqual(['finally', 'async finally']);
  });

  test('cleanup finishes when a step fails inside finally', async () => {
    const seen: string[] = [];
    const sync = gen(function* () {
      try {
        try { yield* fail(); } finally { yield* err(Errors.B()); }
      } finally { seen.push('sync'); }
    });
    const async = await gen(async function* () {
      try {
        try { yield* fail(); } finally { yield* err(Errors.B()); }
      } finally { seen.push('async'); }
    });
    expect(seen).toEqual(['sync', 'async']);
    expect([sync, async]).toMatchObject([{ error: { _tag: 'T.A' } }, { error: { _tag: 'T.A' } }]);
  });

  test('a returned Result is not nested', () => {
    expect(gen(function* () { yield* one(); return err(Errors.B()); })).toMatchObject({ _type: 'err', error: { _tag: 'T.B' } });
    expect(gen(function* () { return ok(3); })).toMatchObject({ _type: 'ok', value: 3 });
    expect(gen(function* () {})).toMatchObject({ _type: 'ok', value: undefined });
  });

  test('keeps the same error instance', () => {
    const error = Errors.A();
    const result = gen(function* () { yield* err(error); });
    expect(result._type === 'err' && result.error).toBe(error);
  });

  test('exceptions propagate: they are bugs, not errors', async () => {
    expect(() => gen(function* () { throw new Error('bug'); })).toThrow('bug');
    await expect(gen(async function* () { throw new Error('bug'); })).rejects.toThrow('bug');
  });

  test('spreading a Result outside gen fails loudly for an err', () => {
    expect(() => [...fail()]).toThrow('inside gen()');
  });
});
