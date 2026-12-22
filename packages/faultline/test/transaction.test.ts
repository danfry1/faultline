import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { defineErrors, err, gen, ok, transaction, type Infer, type Result } from '../src/index';

const E = defineErrors('T', { A: {}, B: {} });

function open() {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE t (v INTEGER UNIQUE)');
  return {
    db,
    add: (v: number) => void db.run('INSERT INTO t VALUES (?)', [v]),
    count: () => db.query<{ n: number }, []>('SELECT count(*) AS n FROM t').get()!.n,
  };
}

/** Like drizzle and Prisma: passes a handle, rolls back and rethrows. */
function fakeDb(options: { wrap?: boolean; retries?: number; commit?: () => void } = {}) {
  const log: string[] = [];
  const run = async <T>(work: (tx: { id: number }) => Promise<T>): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      log.push('begin');
      try {
        const value = await work({ id: attempt });
        options.commit?.();
        log.push('commit');
        return value;
      } catch (e) {
        log.push('rollback');
        if (attempt < (options.retries ?? 0)) continue;
        throw options.wrap ? new Error('wrapped', { cause: e }) : e;
      }
    }
  };
  return { run, log };
}

describe('transaction', () => {
  test('a real database keeps nothing after an err, and everything after an ok', () => {
    const { db, add, count } = open();
    const attemptAdd = (v: number, fail: boolean) =>
      transaction((settle) =>
        db.transaction(() => {
          add(v);
          return settle(fail ? err(E.A()) : ok(v));
        })(),
      );

    const failed = attemptAdd(1, true);
    expect(failed).toMatchObject({ _type: 'err', error: { _tag: 'T.A' } });
    expect(count()).toBe(0);
    expect(attemptAdd(1, false)).toMatchObject({ _type: 'ok', value: 1 });
    expect(count()).toBe(1);
    // An exception is not an err
    expect(() => attemptAdd(1, false)).toThrow('UNIQUE');
    expect(count()).toBe(1);
  });

  test('async, with gen and a transaction handle', async () => {
    const { run, log } = fakeDb();
    const error = E.B();
    const result: Result<number, Infer<typeof E>> = await transaction((settle) =>
      run((tx) => settle(gen(async function* () {
        const id = yield* await Promise.resolve(ok(tx.id));
        if (id === 0) yield* err(error);
        return id;
      }))),
    );
    expect(result._type === 'err' && result.error).toBe(error);
    expect(log).toEqual(['begin', 'rollback']);
    expect(await transaction((settle) => run(async (tx) => settle(ok(tx.id))))).toMatchObject({ value: 0 });
  });

  test('an err survives a library that wraps what the callback throws', async () => {
    const { run } = fakeDb({ wrap: true });
    expect(await transaction((settle) => run(async () => settle(err(E.A()))))).toMatchObject({ error: { _tag: 'T.A' } });
  });

  test('the outcome is that of the last attempt when the library retries', async () => {
    const { run, log } = fakeDb({ retries: 1 });
    const result = await transaction((settle) =>
      run(async (tx) => settle(tx.id === 0 ? err(E.A()) : ok('second'))),
    );
    expect(result).toMatchObject({ _type: 'ok', value: 'second' });
    expect(log).toEqual(['begin', 'rollback', 'begin', 'commit']);
  });

  test('exceptions propagate: in the work, in a commit, or in the rollback of an err', async () => {
    const { run } = fakeDb({ commit: () => { throw new Error('commit failed'); } });
    await expect(transaction((settle) => run(async (tx) => { if (tx.id === 0) throw new Error('bug'); return settle(ok(1)); }))).rejects.toThrow('bug');
    await expect(transaction((settle) => run(async () => settle(ok(1))))).rejects.toThrow('commit failed');
    const brokenRollback = async <T>(work: () => Promise<T>): Promise<T> => {
      try { return await work(); } catch { throw new Error('connection lost'); }
    };
    await expect(transaction((settle) => brokenRollback(async () => settle(err(E.A()))))).rejects.toThrow('connection lost');
  });

  test('an err is not lost if the library swallows the throw', async () => {
    const swallow = async <T>(work: () => Promise<T>) => work().catch(() => undefined as T);
    expect(await transaction((settle) => swallow(async () => settle(err(E.A()))))).toMatchObject({ error: { _tag: 'T.A' } });
  });
});
