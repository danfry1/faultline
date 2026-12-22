import { describe, expect, test } from 'bun:test';
import { attempt, attemptAsync, defineErrors, type AppError, type Result } from '../src/index';

const Errors = defineErrors('Network', { Down: { status: 503 } });

const errorOf = <E extends AppError>(result: Result<unknown, E>): E => {
  if (result._type !== 'err') throw new Error('expected err');
  return result.error;
};
const never = () => new Promise<never>(() => {});

describe('attempt', () => {
  test('wraps the value or the throw', () => {
    expect(attempt(() => 42)).toMatchObject({ _type: 'ok', value: 42 });
    const cause = new Error('boom');
    expect(errorOf(attempt(() => { throw cause; }))).toMatchObject({ _tag: 'System.Unexpected', message: 'boom', cause });
  });

  test('mapUnknown can decline what it does not recognize', () => {
    const run = (thrown: unknown) =>
      errorOf(attempt(() => { throw thrown; }, { mapUnknown: (t) => (t === 'down' ? Errors.Down() : undefined) }));

    expect(run('down')).toMatchObject({ _tag: 'Network.Down', cause: 'down' });
    expect(run('other')).toMatchObject({ _tag: 'System.Unexpected', cause: 'other' });
  });
});

describe('errors', () => {
  const Other = defineErrors('Other', { Failed: { status: 409 }, Lost: {} });
  const down = Errors.Down();

  test('are kept as they are, and nothing else is', async () => {
    for (const errors of [Errors, Errors.Down, [Other, Errors.Down]]) {
      expect(errorOf(attempt(() => { throw down; }, { errors }))).toBe(down);
      expect(errorOf(await attemptAsync(() => Promise.reject(down), { errors }))).toBe(down);
    }
    for (const errors of [undefined, [], Other, Other.Lost]) {
      expect(errorOf(await attemptAsync(() => Promise.reject(down), { errors }))).toMatchObject({ _tag: 'System.Unexpected', cause: down });
    }
    // Only an error of this library, not one that looks like it
    expect(errorOf(attempt(() => { throw { _tag: 'Network.Down' }; }, { errors: Errors }))._tag).toBe('System.Unexpected');
  });

  test('mapUnknown gets the rest', async () => {
    const seen: unknown[] = [];
    const options = { errors: Errors, mapUnknown: (thrown: unknown) => { seen.push(thrown); return Other.Failed(); } };
    expect(errorOf(await attemptAsync(() => Promise.reject(down), options))).toBe(down);
    expect(errorOf(await attemptAsync(() => Promise.reject('gone'), options))).toMatchObject({ _tag: 'Other.Failed', cause: 'gone' });
    expect(seen).toEqual(['gone']);
  });

  test('do not hide that the signal was aborted', async () => {
    const signal = AbortSignal.abort('stop');
    expect(errorOf(await attemptAsync(() => Promise.reject(down), { errors: Errors, signal }))._tag).toBe('System.Cancelled');
  });
});

describe('attemptAsync', () => {
  test('wraps the value, a rejection, and a synchronous throw', async () => {
    expect(await attemptAsync(async () => 'value')).toMatchObject({ _type: 'ok', value: 'value' });
    expect(errorOf(await attemptAsync(() => Promise.reject(new Error('reset'))))._tag).toBe('System.Unexpected');
    expect(errorOf(await attemptAsync(() => { throw new Error('sync'); })).message).toBe('sync');
    expect(errorOf(await attemptAsync(() => Promise.reject(new Error('reset')), { mapUnknown: Errors.Down }))._tag).toBe('Network.Down');
  });

  test('runs immediately, once', async () => {
    let runs = 0;
    const pending = attemptAsync(async () => { runs++; });
    expect(runs).toBe(1);
    await pending;
    expect(runs).toBe(1);
  });

  test('hands the signal to the work', async () => {
    const { signal } = new AbortController();
    expect(await attemptAsync(async (s) => s === signal, { signal })).toMatchObject({ value: true });
  });
});

describe('aborting attemptAsync', () => {
  test('stops waiting, with the reason as the cause', async () => {
    const controller = new AbortController();
    const pending = attemptAsync(never, { signal: controller.signal });
    controller.abort('user navigated away');
    const error = errorOf(await pending);
    expect(error).toMatchObject({ _tag: 'System.Cancelled', cause: 'user navigated away' });
    expect(error.message).toContain('user navigated away');
  });

  test('AbortSignal.timeout becomes System.Timeout', async () => {
    expect(errorOf(await attemptAsync(never, { signal: AbortSignal.timeout(1) }))).toMatchObject({
      _tag: 'System.Timeout',
      cause: { name: 'TimeoutError' },
    });
  });

  test('does not start work when already aborted', async () => {
    let ran = false;
    const result = await attemptAsync(async () => { ran = true; }, { signal: AbortSignal.abort() });
    expect(ran).toBe(false);
    expect(errorOf(result)._tag).toBe('System.Cancelled');
  });

  test('is seen when the work itself aborts, even if it then throws', async () => {
    const hanging = new AbortController();
    expect(errorOf(await attemptAsync(() => { hanging.abort(); return never(); }, { signal: hanging.signal }))._tag).toBe('System.Cancelled');

    const throwing = new AbortController();
    const result = await attemptAsync(() => { throwing.abort(); throw new Error('real failure'); }, { signal: throwing.signal });
    expect(errorOf(result)).toMatchObject({ _tag: 'System.Unexpected', message: 'real failure' });
    await Bun.sleep(1); // an unhandled rejection would fail the test here
  });

  test('an AbortError from elsewhere is not a cancellation', async () => {
    const { signal } = new AbortController();
    const result = await attemptAsync(() => Promise.reject(new DOMException('remote', 'AbortError')), { signal });
    expect(errorOf(result)._tag).toBe('System.Unexpected');
  });

  test('late rejections are handled and listeners are removed', async () => {
    const controller = new AbortController();
    let listeners = 0;
    const { addEventListener, removeEventListener } = controller.signal;
    controller.signal.addEventListener = (...args: any[]) => { listeners++; (addEventListener as any).apply(controller.signal, args); };
    controller.signal.removeEventListener = (...args: any[]) => { listeners--; (removeEventListener as any).apply(controller.signal, args); };

    await attemptAsync(async () => 1, { signal: controller.signal });
    expect(listeners).toBe(0);

    const pending = attemptAsync(async () => { await Bun.sleep(5); throw new Error('late'); }, { signal: controller.signal });
    controller.abort();
    expect(errorOf(await pending)._tag).toBe('System.Cancelled');
    expect(listeners).toBe(0);
    await Bun.sleep(10);
  });
});
