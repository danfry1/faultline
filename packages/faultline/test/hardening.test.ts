import { afterEach, describe, expect, test } from 'bun:test';
import {
  all, configureErrors, defineBoundary, defineErrors, deserializeError, err,
  fromUnknown, getFactoryMeta, isAppError, match, ok, resetErrorConfig, serializeError,
  type AppError, type Result,
} from '../src/index';

const Errors = defineErrors('T', {
  Any: { status: 400, message: (_data: unknown) => 'any' },
  Plain: {},
  HTTPError: {},
});

const wire = (value: unknown): any => JSON.parse(JSON.stringify(value));
const envelope = { _format: 'faultline', _version: 1, _tag: 'X.Y', code: 'X_Y', message: 'm' };

function revive(input: unknown): AppError {
  const result = deserializeError(input);
  if (result._type === 'err') throw result.error;
  return result.value;
}

afterEach(() => resetErrorConfig());

describe('serialization never fails or loses data', () => {
  test('a value referenced twice is not a cycle', () => {
    const shared = { id: 1 };
    const error = Errors.Any({ a: shared, b: shared }).withContext({ meta: { a: shared, b: shared } });
    const expected = { a: { id: 1 }, b: { id: 1 } };

    expect(wire(error).data).toEqual(expected);
    expect(wire(error).context[0].meta).toEqual(expected);
    configureErrors({ redactPaths: ['**.none'] });
    expect(wire(error).data).toEqual(expected);
  });

  test('a real cycle is still cut', () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(wire(Errors.Any(loop)).data).toEqual({ self: '[Circular]' });
  });

  test('hostile values are replaced, not thrown', () => {
    const data = {
      date: new Date(Number.NaN),
      get boom() { throw new Error('getter'); },
      odd: new (class { toString(): string { throw new Error('toString'); } })(),
      map: new Map([[Object.create(null), 1]]),
    };
    expect(wire(Errors.Any(data)).data).toEqual({
      date: 'Invalid Date',
      boom: '[Unserializable]',
      odd: '[Unserializable]',
      map: { '[Unserializable]': 1 },
    });
    expect(wire(Errors.Plain().withCause(Object.create(null))).cause.kind).toBe('cause');
  });

  test('very deep data and cause chains are truncated', () => {
    let data: unknown = {};
    let cause = new Error('leaf');
    for (let i = 0; i < 20_000; i++) {
      data = { data };
      cause = new Error('link', { cause });
    }
    expect(JSON.stringify(Errors.Any(data).withCause(cause))).toContain('[Truncated]');
  });

  test('__proto__ keys stay visible to redaction', () => {
    configureErrors({ redactPaths: ['**.password'] });
    const error = Errors.Any(JSON.parse('{"__proto__":{"password":"hunter2"}}'));
    expect(JSON.stringify(error)).toContain('"__proto__":{"password":"[REDACTED]"}');
  });

  test('cyclic causes terminate', () => {
    const inner = new Error('inner');
    const outer = Errors.Plain().withCause(inner);
    inner.cause = outer;
    expect(wire(outer).cause.cause).toEqual({ kind: 'cause', message: '[Circular]' });
  });

  test('native cause chains, codes and AggregateErrors are kept', () => {
    const root = Object.assign(new Error('refused'), { code: 'ECONNREFUSED' });
    const cause = new AggregateError([Errors.Plain()], 'outer', { cause: root });
    const json = wire(Errors.Plain().withCause(cause)).cause;

    expect(json.cause).toMatchObject({ message: 'refused', code: 'ECONNREFUSED' });
    expect(json.errors[0]._tag).toBe('T.Plain');
  });

  test('combined errors round-trip with their members', () => {
    const combined = all([err(Errors.Any({ id: 1 })), ok(1), err(Errors.Plain())]);
    if (combined._type !== 'err') throw new Error('expected err');

    const { errors } = revive(wire(combined.error)).data as { errors: { index: number; error: AppError }[] };
    expect(errors.map((entry) => entry.index)).toEqual([0, 2]);
    expect(errors.every((entry) => isAppError(entry.error))).toBe(true);
    expect(errors[0]!.error.data).toEqual({ id: 1 });
  });

  test('a native cause survives repeated round trips', () => {
    const once = wire(Errors.Plain().withCause(new Error('db down')));
    expect(wire(revive(once)).cause).toEqual(once.cause);
  });
});

describe('redaction', () => {
  test('applies to thrown values that are not AppErrors', () => {
    configureErrors({ redactPaths: ['**.password'] });
    expect(JSON.stringify(serializeError({ password: 'hunter2' }))).not.toContain('hunter2');
    expect(JSON.stringify(Errors.Plain().withCause({ password: 'hunter2' }))).not.toContain('hunter2');
  });

  test('applies to members of a combined error', () => {
    configureErrors({ redactPaths: ['data.password'] });
    expect(JSON.stringify(all([err(Errors.Any({ password: 'hunter2' }))]))).not.toContain('hunter2');
  });
});

describe('untrusted input', () => {
  test('malformed optional fields are dropped, not thrown on', () => {
    expect(revive({ ...envelope, context: 'nope', status: '404' })).toMatchObject({ context: [], status: undefined });
    expect(revive({ ...envelope, context: [null, 1, { operation: 'o' }] }).context).toEqual([{ operation: 'o' }]);
  });

  test('a version mismatch says so', () => {
    const result = deserializeError({ ...envelope, _version: 9 });
    expect(result._type === 'err' && result.error.message).toContain('expected 1, got 9');
  });

  test('a deep cause chain does not overflow', () => {
    let input: unknown = envelope;
    for (let i = 0; i < 20_000; i++) input = { ...envelope, cause: input };
    expect(isAppError(revive(input))).toBe(true);
  });

  test.each(['ok', 'constructor', 'toString', '__proto__'])('tag %p cannot select a handler', (_tag) => {
    const error = revive({ ...envelope, _tag });
    const result = err(error) as Result<string, AppError>;

    expect(match(result, { ok: () => 'ok', _: () => 'wildcard' })).toBe('wildcard');
    expect(defineBoundary({ name: 'b', from: Errors, map: {} as never }).try(error as never)._type).toBe('err');
  });

  test('an unhandled tag keeps the original error as the cause', () => {
    const error = Errors.Plain();
    expect(() => match(err(error) as Result<never, AppError>, { ok: () => 1 } as never)).toThrow('T.Plain');
    try {
      match(err(error) as Result<never, AppError>, { ok: () => 1 } as never);
    } catch (thrown) {
      expect((thrown as Error).cause).toBe(error);
    }
  });
});

describe('stacks', () => {
  test('start at the code that created the error', () => {
    const [, first] = Errors.Plain().stack!.split('\n');
    expect(first).toContain('hardening.test.ts');
  });

  test('captureStack: false keeps the header and restores the global limit', () => {
    const before = Error.stackTraceLimit;
    configureErrors({ captureStack: false });
    expect(Errors.Any({}).stack).toBe('T.Any: any');
    expect(Error.stackTraceLimit).toBe(before);
  });

  test('are captured in production', () => {
    const { stdout } = Bun.spawnSync({
      cmd: [process.execPath, '-e', `
        const { defineErrors } = await import(${JSON.stringify(`${import.meta.dir}/../src/index.ts`)});
        const E = defineErrors('T', { A: {} });
        console.log(E.A().stack.includes('    at '));
      `],
      env: { ...process.env, NODE_ENV: 'production' },
    });
    expect(stdout.toString().trim()).toBe('true');
  });
});

describe('error creation', () => {
  test('a throwing message renderer does not replace the error', () => {
    const Bad = defineErrors('Bad', { Data: { message: (d: { a: { b: string } }) => d.a.b } });
    const error = Bad.Data({} as never);
    expect(error._tag).toBe('Bad.Data');
    expect(error.message).toBe('Bad data');
  });

  test('derived errors keep their factory metadata', () => {
    const expected = { tag: 'T.Any', code: 'T_ANY', status: 400 };
    expect(getFactoryMeta(Errors.Any({}))).toEqual(expected);
    expect(getFactoryMeta(Errors.Any({}).withContext({ operation: 'o' }))).toEqual(expected);
  });

  test('runtime codes match the literal types', () => {
    const code: 'T_HTTPERROR' = Errors.HTTPError().code;
    expect(code).toBe('T_HTTPERROR');
  });
});

test('fromUnknown returns an AppError unchanged', () => {
  const error = Errors.Plain();
  expect(fromUnknown(error as unknown)).toBe(error);
});
