import { afterEach, describe, expect, test } from 'bun:test';
import { createContext, runInContext } from 'node:vm';
import {
  all, attempt, attemptAsync, configureErrors, defineBoundary, defineErrors, deserializeError,
  deserializeResult, err, fromUnknown, isErrorTag, ok, resetErrorConfig, serializeError,
  toProblemDetails, type AppError, type Result,
} from '../src/index';
import { MAX_SERIALIZE_NODES } from '../src/redaction';

const Errors = defineErrors('T', {
  Any: { status: 400, message: (_data: unknown) => 'any' },
  Plain: {},
  Other: {},
});

const errorOf = <E extends AppError>(result: Result<unknown, E>): E => {
  if (result._type !== 'err') throw new Error('expected err');
  return result.error;
};
const dataOf = (data: unknown): any => JSON.parse(JSON.stringify(Errors.Any(data))).data;

afterEach(() => resetErrorConfig());

describe('redaction', () => {
  test.each(['data.creds.*', 'data.creds.**', '**.creds.*', 'data.*', '**'])('%p redacts what is below it', (path) => {
    configureErrors({ redactPaths: [path] });
    expect(JSON.stringify(Errors.Any({ creds: { pw: 'hunter2', nested: ['hunter2'] } }))).not.toContain('hunter2');
  });

  test('sees inside map-like objects and class instances', () => {
    configureErrors({ redactPaths: ['**.password'] });
    class Login { user = 'ann'; password = 'hunter2'; }
    const data = dataOf({ params: new URLSearchParams({ password: 'hunter2', q: '1' }), login: new Login() });
    expect(data).toEqual({
      params: { password: '[REDACTED]', q: '1' },
      login: { user: 'ann', password: '[REDACTED]' },
    });
  });
});

describe('serialization', () => {
  test('keeps class instances and values from another realm', () => {
    const foreign = runInContext('({ date: new Date(0), map: new Map([["a", 1]]), list: [1], plain: { b: 2 } })', createContext());
    expect(dataOf(foreign)).toEqual({ date: '1970-01-01T00:00:00.000Z', map: { a: 1 }, list: [1], plain: { b: 2 } });
    expect(dataOf({ url: new URL('https://example.com/a'), bytes: new Uint8Array(4) })).toEqual({
      url: 'https://example.com/a',
      bytes: '[Uint8Array: 4 bytes]',
    });
  });

  test('a densely linked graph does not explode', () => {
    configureErrors({ redactPaths: ['**.password'] });
    const people = Array.from({ length: 30 }, (_, id) => ({ id, friends: [] as unknown[] }));
    for (const person of people) person.friends = people.filter((other) => other !== person);

    const json = JSON.stringify(Errors.Any(people));
    expect(json.length).toBeLessThan(MAX_SERIALIZE_NODES * 50);
    expect(json).toContain('[Truncated]');
  });

  test('an error reachable through both data and cause does not explode', () => {
    let error: AppError = Errors.Plain();
    for (let i = 0; i < 30; i++) error = Errors.Any({ error }).withCause(error);
    expect(JSON.stringify(error).length).toBeLessThan(MAX_SERIALIZE_NODES * 200);
  });

  const throwing = (key: string) =>
    Object.defineProperty(new Error('x'), key, { get() { throw new Error('getter'); } });
  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };
  test.each([
    ['message getter', () => throwing('message')],
    ['stack getter', () => throwing('stack')],
    ['cause getter', () => throwing('cause')],
    ['constructor getter', () => ({ get constructor() { throw new Error('getter'); } })],
    ['kind getter', () => ({ get kind() { throw new Error('getter'); } })],
    ['revoked proxy', revoked],
    ['bigint message', () => Object.assign(new Error('x'), { message: 10n })],
    ['circular message', () => { const e: any = new Error('x'); e.message = e; return e; }],
  ])('survives a thrown value with a hostile %s', (_name, make) => {
    expect(() => JSON.stringify(serializeError(make()))).not.toThrow();
    expect(() => JSON.stringify(Errors.Plain().withCause(make()))).not.toThrow();
    expect(toProblemDetails(make()).status).toBe(500);
  });
});

describe('untrusted input', () => {
  const envelope = { _format: 'faultline', _version: 1, _tag: 'X.Y', code: 'X_Y', message: 'm' };

  test('deserializers return an err instead of throwing', () => {
    let meta: unknown = {};
    for (let i = 0; i < 20_000; i++) meta = { meta };
    expect(deserializeError({ ...envelope, context: [{ meta }] })._type).toBe('ok');
    expect(deserializeResult({ _format: 'faultline-result', _version: 1, _type: { toString: 1, valueOf: 1 } })._type).toBe('err');
  });

  test.each([[[null]], [[{}]], [[{ error: { status: 404 } }]], [[]]])('malformed combined data %j is an opaque 500', (errors) => {
    const result = deserializeError({ ...envelope, _tag: 'System.Combined', data: { errors } });
    if (result._type !== 'ok') throw new Error('expected ok');
    expect(toProblemDetails(result.value)).toEqual({ type: 'about:blank', title: 'Internal Server Error', status: 500 });
  });

  test('boundary.try reports a throwing handler or a foreign value as a violation', () => {
    const boundary = defineBoundary({
      name: 'b',
      from: Errors.Any,
      map: { 'T.Any': (e) => Errors.Any((e.data as { id: { x: string } }).id.x) },
    });
    const original = Errors.Any(undefined);
    const violation = errorOf(boundary.try(original));
    expect(violation._tag).toBe('System.BoundaryViolation');
    expect(violation.cause).toBe(original);
    expect(errorOf(boundary.try(null as never))._tag).toBe('System.BoundaryViolation');
  });
});

describe('mapping functions', () => {
  test('a factory can be passed directly, and the original is kept as the cause', async () => {
    const original = new Error('original');
    const sync = attempt(() => { throw original; }, { mapUnknown: Errors.Plain });
    const async_ = await attemptAsync(async () => { throw original; }, { mapUnknown: Errors.Plain });

    for (const result of [sync, async_]) {
      expect(errorOf(result)).toMatchObject({ _tag: 'T.Plain', cause: original });
    }
    expect(errorOf(err(Errors.Any(1)).mapErr(Errors.Plain))._tag).toBe('T.Plain');
  });

  test('a cause set by the mapper wins', () => {
    const chosen = new Error('chosen');
    const result = attempt(() => { throw new Error('original'); }, { mapUnknown: () => Errors.Plain().withCause(chosen) });
    expect(errorOf(result).cause).toBe(chosen);
  });
});

test('isErrorTag accepts a group', () => {
  expect(isErrorTag(Errors.Plain(), Errors)).toBe(true);
  expect(isErrorTag(fromUnknown('x'), Errors)).toBe(false);
});
