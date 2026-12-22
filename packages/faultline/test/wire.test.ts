import { afterEach, describe, expect, test } from 'bun:test';
import {
  all, configureErrors, defineBoundary, defineErrors, err, fromProblemDetails, isAppError,
  isErr, resetErrorConfig, toProblemDetails, type AppError,
} from '../src/index';

const Errors = defineErrors('Signup', {
  Taken: {
    status: 409,
    message: (d: { email: string; existingUserId: string }) => `${d.email} is taken`,
    expose: ['email'],
  },
  Weak: {
    status: 422,
    message: (_: { rules: string[]; password: string }) => 'Password is too weak',
    expose: ['rules'],
  },
  Closed: { status: 403 },
  Hidden: { status: 404, message: (_: { secret: string }) => 'Not here' },
  Down: { status: 503, message: (d: { host: string }) => d.host },
});

/** What the client sees after the body went over the network. */
const send = (thrown: unknown): unknown => JSON.parse(JSON.stringify(toProblemDetails(thrown)));
const receive = (thrown: unknown) => fromProblemDetails(send(thrown), [Errors]);

afterEach(() => resetErrorConfig());

describe('toProblemDetails with expose', () => {
  test('sends the exposed fields and nothing else', () => {
    const body = send(Errors.Taken({ email: 'a@b.c', existingUserId: 'u_9' }));
    expect(body).toMatchObject({ code: 'SIGNUP_TAKEN', data: { email: 'a@b.c' } });
    expect(JSON.stringify(body)).not.toContain('u_9');
  });

  test('sends no data member unless something is exposed', () => {
    expect(send(Errors.Hidden({ secret: 'x' }))).not.toHaveProperty('data');
    expect(send(Errors.Closed())).not.toHaveProperty('data');
  });

  test('survives withCause, withContext and boundaries', () => {
    const error = Errors.Taken({ email: 'a@b.c', existingUserId: 'u_9' });
    const boundary = defineBoundary({
      name: 'b', from: Errors.Closed, map: { 'Signup.Closed': () => error },
    });
    for (const derived of [
      error.withCause(new Error('sql')),
      error.withContext({ operation: 'x' }),
      boundary(Errors.Closed()),
    ]) {
      expect(send(derived)).toMatchObject({ data: { email: 'a@b.c' } });
    }
  });

  test('a server error stays opaque even if a cast forces expose onto it', () => {
    const Forced = defineErrors('F', {
      Down: { status: 503 as number, message: (d: { host: string }) => d.host, expose: ['host'] },
    });
    expect(JSON.stringify(send(Forced.Down({ host: 'db.internal' })))).not.toContain('db.internal');
  });

  test('redaction still applies to exposed fields', () => {
    configureErrors({ redactPaths: ['**.email'] });
    expect(send(Errors.Taken({ email: 'a@b.c', existingUserId: '1' }))).toMatchObject({
      data: { email: '[REDACTED]' },
    });
  });

  test('malformed data does not throw', () => {
    for (const data of [null, undefined, 'text', 5]) {
      expect(() => toProblemDetails((Errors.Taken as (d: unknown) => AppError)(data))).not.toThrow();
    }
  });
});

describe('fromProblemDetails', () => {
  test('restores tag, code, status, message and exposed data', () => {
    const error = receive(Errors.Weak({ rules: ['length'], password: 'abc' }));
    expect(error).toMatchObject({
      _tag: 'Signup.Weak', code: 'SIGNUP_WEAK', status: 422, message: 'Password is too weak',
    });
    expect(error.data).toEqual({ rules: ['length'] });
    expect(isAppError(error)).toBe(true);
    if (error._tag === 'Signup.Weak') expect(error.data.rules[0]).toBe('length');
  });

  test('restores every member of a combined error, in order', () => {
    const result = all([
      err(Errors.Taken({ email: 'a@b.c', existingUserId: '1' })),
      err(Errors.Weak({ rules: ['digit'], password: 'p' })),
    ]);
    const error = receive(isErr(result) && result.error);
    if (error._tag !== 'System.Combined') throw new Error(error._tag);
    expect(error.data.errors.map((e) => [e.index, e.error._tag, e.error.data])).toEqual([
      [0, 'Signup.Taken', { email: 'a@b.c' }],
      [1, 'Signup.Weak', { rules: ['digit'] }],
    ]);
  });

  test('a member this client does not know keeps its message', () => {
    const error = fromProblemDetails(
      { code: 'SYSTEM_COMBINED', errors: [{ code: 'NEW_ONE', detail: 'Newer rule' }, null] },
      Errors,
    );
    if (error._tag !== 'System.Combined') throw new Error(error._tag);
    expect(error.data.errors.map((e) => [e.error._tag, e.error.message])).toEqual([
      ['System.Unexpected', 'Newer rule'],
      ['System.Unexpected', 'Unexpected error'],
    ]);
  });

  test('a 5xx becomes System.Unexpected with the body as cause', () => {
    const body = send(Errors.Down({ host: 'db' }));
    const error = fromProblemDetails(body, Errors);
    expect(error).toMatchObject({ _tag: 'System.Unexpected', message: 'Service Unavailable' });
    expect(error.cause).toEqual(body);
  });

  test('never throws on hostile or unrelated input', () => {
    const hostile = [
      undefined, null, '<html>', 5, [], {}, { code: 5 }, { code: 'constructor' }, { code: '__proto__' },
      { code: 'SYSTEM_COMBINED', errors: [] }, { code: 'SYSTEM_COMBINED', errors: 'x' },
      new Proxy({}, { get() { throw new Error('trap'); } }),
    ];
    for (const body of hostile) expect(fromProblemDetails(body, [Errors])._tag).toBe('System.Unexpected');
  });

  test('keeps only declared fields', () => {
    const body = JSON.parse('{"code":"SIGNUP_TAKEN","data":{"email":"e","isAdmin":true,"__proto__":{"x":1}}}');
    const error = fromProblemDetails(body, Errors);
    expect(error.data).toEqual({ email: 'e' });
    expect((error.data as { x?: number }).x).toBeUndefined();
  });

  test('a code shared by two errors is not guessed', () => {
    const Clash = defineErrors('Clash', { A: { code: 'SAME', status: 400 }, B: { code: 'SAME', status: 400 } });
    expect(fromProblemDetails({ code: 'SAME' }, Clash)._tag).toBe('System.Unexpected');
    expect(fromProblemDetails({ code: 'SIGNUP_CLOSED' }, [Errors, Errors])._tag).toBe('Signup.Closed');
  });

  test('a received error can be sent on without losing its data', () => {
    const relayed = receive(receive(Errors.Taken({ email: 'a@b.c', existingUserId: '1' })));
    expect(relayed.data).toEqual({ email: 'a@b.c' });
  });
});
