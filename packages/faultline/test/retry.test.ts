import { describe, expect, test } from 'bun:test';
import { defineErrors, err, ok, retry, SystemErrors, type Infer, type Result } from '../src/index';

const Bank = defineErrors('Bank', {
  Down: { status: 503, message: (data: { wait: number }) => `Back in ${data.wait}` },
  Declined: { status: 402 },
});
type BankError = Infer<typeof Bank>;

/** Fails with each of these in turn, then succeeds. */
function bank(...failures: BankError[]) {
  let calls = 0;
  return {
    pay: async (): Promise<Result<number, BankError>> => {
      const failure = failures[calls++];
      return failure ? err(failure) : ok(calls);
    },
    calls: () => calls,
  };
}
const down = () => Bank.Down({ wait: 1 });

describe('retry', () => {
  test('runs again until it succeeds', async () => {
    const { pay, calls } = bank(down(), down());
    expect(await retry(pay, { on: Bank.Down, delay: 0 })).toMatchObject({ _type: 'ok', value: 3 });
    expect(calls()).toBe(3);
  });

  test('returns another error at once', async () => {
    for (const on of [Bank.Down, [Bank.Down], (error: BankError) => error._tag === 'Bank.Down']) {
      const { pay, calls } = bank(down(), Bank.Declined(), down());
      expect(await retry(pay, { on, delay: 0 })).toMatchObject({ error: { _tag: 'Bank.Declined' } });
      expect(calls()).toBe(2);
    }
  });

  test('takes a whole group', async () => {
    const { pay } = bank(down(), Bank.Declined());
    expect(await retry(pay, { on: Bank, delay: 0 })).toMatchObject({ value: 3 });
  });

  test('returns the last error after the last attempt', async () => {
    const last = down();
    for (const [attempts, expected] of [[undefined, 3], [2, 2], [1, 1], [0, 1], [Number.NaN, 1]] as const) {
      const { pay, calls } = bank(...Array.from({ length: expected - 1 }, down), last, down());
      expect(await retry(pay, { on: Bank.Down, delay: 0, attempts })).toMatchObject({ error: last });
      expect(calls()).toBe(expected);
    }
  });

  test('waits as long as the error says', async () => {
    const seen: unknown[] = [];
    const { pay } = bank(Bank.Down({ wait: 20 }), Bank.Down({ wait: 30 }));
    const start = performance.now();
    await retry(pay, {
      on: Bank.Down,
      delay: (error, attempt) => {
        seen.push([error._tag, attempt]);
        return error._tag === 'Bank.Down' ? error.data.wait : 0;
      },
    });
    expect(performance.now() - start).toBeGreaterThan(45);
    expect(seen).toEqual([['Bank.Down', 1], ['Bank.Down', 2]]);
  });

  test('waits longer each time, but not forever', async () => {
    const waits: number[] = [];
    const real = globalThis.setTimeout;
    globalThis.setTimeout = ((run: () => void, wait: number) => (waits.push(wait), real(run, 0))) as typeof setTimeout;
    try {
      await retry(async () => err(down()), { on: Bank.Down, attempts: 10 });
    } finally {
      globalThis.setTimeout = real;
    }
    expect(waits).toHaveLength(9);
    [200, 400, 800, 1_600, 3_200, 6_400, 10_000, 10_000, 10_000].forEach((middle, i) => {
      expect(waits[i]).toBeGreaterThanOrEqual(middle * 0.75);
      expect(waits[i]).toBeLessThanOrEqual(middle * 1.25);
    });
  });

  test('a signal ends the wait, and the work', async () => {
    const { pay, calls } = bank(down(), down());
    expect(await retry(pay, { on: Bank.Down, delay: 60_000, signal: AbortSignal.timeout(5) }))
      .toMatchObject({ error: { _tag: 'System.Timeout' } });
    expect(calls()).toBe(1);

    const controller = new AbortController();
    const never = retry((signal) => {
      expect(signal).toBe(controller.signal);
      return new Promise<Result<number, BankError>>(() => {});
    }, { on: Bank.Down, signal: controller.signal });
    controller.abort();
    expect(await never).toMatchObject({ error: { _tag: 'System.Cancelled' } });
  });

  test('does not start when the signal is already aborted', async () => {
    const { pay, calls } = bank();
    expect(await retry(pay, { on: Bank.Down, signal: AbortSignal.abort() })).toMatchObject({ error: { _tag: 'System.Cancelled' } });
    expect(calls()).toBe(0);
  });

  test('each attempt can have a time limit of its own', async () => {
    let calls = 0;
    const slow = async (): Promise<Result<number, Infer<typeof SystemErrors.Timeout>>> =>
      ++calls < 3 ? err(SystemErrors.Timeout({})) : ok(calls);
    expect(await retry(slow, { on: SystemErrors.Timeout, delay: 0 })).toMatchObject({ value: 3 });
  });

  test('a function that throws is a bug, and is not run again', async () => {
    let calls = 0;
    const broken = (): Result<number, BankError> => {
      calls++;
      throw new TypeError('broken');
    };
    await expect(retry(broken, { on: Bank.Down })).rejects.toThrow('broken');
    await expect(retry(broken, { on: Bank.Down, signal: new AbortController().signal })).rejects.toThrow('broken');
    expect(calls).toBe(2);
  });
});
