import { afterEach, describe, expect, test } from 'bun:test';
import {
  all, configureErrors, defineBoundary, defineErrors, err, flattenErrors, fromProblemDetails, isAppError,
  isErr, resetErrorConfig, toProblemDetails, type AppError, type StandardSchema,
} from '../src/index';

const Errors = defineErrors('Signup', {
  Taken: {
    status: 409,
    message: (d: { email: string; existingUserId: string }) => `${d.email} is taken`,
    expose: { email: 'string' },
  },
  Weak: {
    status: 422,
    message: (_: { rules: string[]; password: string }) => 'Password is too weak',
    expose: { rules: 'string[]' },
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

  test('expose lets a client see a server error, but only what it lists', () => {
    const Service = defineErrors('Service', {
      Busy: {
        status: 503,
        message: (d: { retryAfter: number; host: string }) => `Try again in ${d.retryAfter}s`,
        expose: { retryAfter: 'number' },
      },
      Updating: { status: 503, message: (_: { host: string }) => 'Back at 6pm', expose: {} },
      Closed: { status: 503, message: 'Closed for the season', expose: {} },
      Hidden: { status: 503, message: (d: { host: string }) => d.host },
    });
    const host = 'db.internal';

    expect(send(Service.Busy({ retryAfter: 5, host }))).toEqual({
      type: 'about:blank', title: 'Service Unavailable', status: 503,
      code: 'SERVICE_BUSY', detail: 'Try again in 5s', data: { retryAfter: 5 },
    });
    expect(send(Service.Updating({ host }))).toEqual({
      type: 'about:blank', title: 'Service Unavailable', status: 503,
      code: 'SERVICE_UPDATING', detail: 'Back at 6pm',
    });
    expect(fromProblemDetails(send(Service.Updating({ host })), Service)).toMatchObject({
      _tag: 'Service.Updating', status: 503, message: 'Back at 6pm', data: undefined,
    });
    expect(fromProblemDetails(send(Service.Closed()), Service)).toMatchObject({
      _tag: 'Service.Closed', message: 'Closed for the season',
    });

    const both = (...errors: AppError[]) => {
      const result = all(errors.map((error) => err(error)));
      return send((result as { error: AppError }).error);
    };
    expect(both(Service.Closed(), Errors.Taken({ email: 'a@b.c', existingUserId: '1' }))).toMatchObject({
      status: 500, errors: [{ code: 'SERVICE_CLOSED' }, { code: 'SIGNUP_TAKEN' }],
    });
    expect(both(Service.Closed(), Service.Hidden({ host }))).toEqual({
      type: 'about:blank', title: 'Service Unavailable', status: 503,
    });
  });

  test('expose does not reveal an error whose status is not a 4xx or 5xx', () => {
    const { Moved } = defineErrors('F', { Moved: { status: 302 as number, message: 'secret', expose: {} } });
    expect(send(Moved())).toEqual({ type: 'about:blank', title: 'Internal Server Error', status: 500 });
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

  test('the status comes from the definition, not the body', () => {
    expect(fromProblemDetails({ code: 'SIGNUP_CLOSED', status: 200 }, Errors).status).toBe(403);
  });
});

describe('checking received data', () => {
  const toDate: StandardSchema<Date> = {
    '~standard': {
      version: 1, vendor: 'test',
      validate: (v) => {
        const value = new Date(String(v));
        return Number.isNaN(value.getTime()) ? { issues: ['not a date'] } : { value };
      },
    },
  };
  const asyncSchema: StandardSchema<string> = {
    '~standard': { version: 1, vendor: 'test', validate: async (v) => ({ value: String(v) }) },
  };
  // Some libraries' schemas are callable
  const callable = Object.assign(() => false, { '~standard': { version: 1, vendor: 't', validate: (v: unknown) => ({ value: String(v) }) } }) as StandardSchema<string>;
  const Checked = defineErrors('C', {
    Names: {
      status: 400,
      message: (_: { s: string; n: number; list: number[]; opt?: string }) => 'm',
      expose: { s: 'string', n: 'number', list: 'number[]', opt: 'string?' },
    },
    OneOf: { status: 400, message: (_: { sort: 'asc' | 'desc' }) => 'm', expose: { sort: ['asc', 'desc'] } },
    Guard: { status: 400, message: (_: { p: { x: number } }) => 'm', expose: { p: (v): v is { x: number } => (v as { x: unknown }).x === 1 } },
    When: { status: 400, message: (_: { at: Date }) => 'm', expose: { at: toDate } },
    Async: { status: 400, message: (_: { s: string }) => 'm', expose: { s: asyncSchema } },
    Callable: { status: 400, message: (_: { s: string }) => 'm', expose: { s: callable } },
  });
  const read = (code: string, data?: unknown) => fromProblemDetails({ code, detail: 'Shown', data }, Checked);

  test('accepts what matches', () => {
    expect(read('C_NAMES', { s: 'a', n: 1, list: [1, 2] }).data).toEqual({ s: 'a', n: 1, list: [1, 2] });
    expect(read('C_NAMES', { s: '', n: 0, list: [], opt: 'x' })._tag).toBe('C.Names');
    expect(read('C_ONE_OF', { sort: 'desc' })._tag).toBe('C.OneOf');
    expect(read('C_GUARD', { p: { x: 1 } })._tag).toBe('C.Guard');
    expect(read('C_CALLABLE', { s: 'a' })._tag).toBe('C.Callable');
  });

  test.each([
    ['C_NAMES', { s: 1, n: 1, list: [] }],
    ['C_NAMES', { s: 'a', n: null, list: [] }],
    ['C_NAMES', { s: 'a', n: 1, list: ['1'] }],
    ['C_NAMES', { s: 'a', n: 1, list: {} }],
    ['C_NAMES', { s: 'a', n: 1, list: [], opt: null }],
    ['C_NAMES', { n: 1, list: [] }],
    ['C_NAMES', undefined],
    ['C_NAMES', 'text'],
    ['C_ONE_OF', { sort: 'up' }],
    ['C_GUARD', { p: { x: 2 } }],
    ['C_GUARD', {}], // the guard throws
    ['C_WHEN', { at: 'never' }],
    ['C_ASYNC', { s: 'a' }], // cannot be awaited, so not proven
  ])('rejects %s with %p, keeping the message', (code, data) => {
    expect(read(code, data)).toMatchObject({ _tag: 'System.Unexpected', message: 'Shown', data: { detail: expect.stringContaining('data.') } });
  });

  test('a schema restores a Date', () => {
    const at = new Date(0);
    const error = fromProblemDetails(send(Checked.When({ at })), Checked);
    expect(error.data).toEqual({ at });
  });
});

describe('flattenErrors', () => {
  const taken = Errors.Taken({ email: 'e', existingUserId: '1' });
  test('lists nested members, or the error itself', () => {
    const inner = all([err(taken), err(Errors.Closed())]);
    const outer = all([inner, err(Errors.Hidden({ secret: 's' }))]);
    if (!isErr(outer)) throw new Error('expected err');
    expect(flattenErrors(outer.error).map((e) => e._tag)).toEqual(['Signup.Taken', 'Signup.Closed', 'Signup.Hidden']);
    expect(flattenErrors(taken)).toEqual([taken]);
  });
});
