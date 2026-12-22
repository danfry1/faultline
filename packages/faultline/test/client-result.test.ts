import { expect, test } from 'bun:test';
import { all, defineErrors, err, flattenErrors, fromClientResult, ok, toClientResult, type ClientResult } from '../src/index';

const Errors = defineErrors('Signup', {
  Taken: {
    status: 409,
    message: (d: { email: string; userId: string }) => `${d.email} is taken`,
    expose: { email: 'string' },
  },
  Weak: { status: 422 },
  Down: { status: 503, message: (d: { host: string }) => d.host },
});

/** What arrives in the browser. */
const send = <T, E>(sent: ClientResult<T, E>): ClientResult<T, E> => JSON.parse(JSON.stringify(sent));

test('a value arrives as it is', () => {
  const sent = toClientResult(ok({ id: '1' }));
  expect(sent).toEqual({ ok: true, value: { id: '1' } });
  expect(fromClientResult(send(sent), []).match({ ok: ({ id }) => id, _: () => 'failed' })).toBe('1');
  // JSON leaves out undefined
  expect(fromClientResult(send(toClientResult(ok(undefined))), [])).toMatchObject({ _type: 'ok', value: undefined });
});

test('an error arrives with its type, and without what is private', () => {
  const error = Errors.Taken({ email: 'a@b.c', userId: 'secret' }).withContext({ layer: 'service', operation: 'secret' });
  const sent = toClientResult(err(error), { instance: '/signup' });
  expect(sent).toMatchObject({ ok: false, problem: { status: 409, instance: '/signup' } });
  expect(JSON.stringify(sent)).not.toContain('secret');
  expect(fromClientResult(send(sent), Errors)).toMatchObject({
    _type: 'err', error: { _tag: 'Signup.Taken', data: { email: 'a@b.c' }, message: 'a@b.c is taken' },
  });
});

test('a hidden error arrives as unexpected', () => {
  const sent = toClientResult(err(Errors.Down({ host: 'db.internal' })));
  expect(JSON.stringify(sent)).not.toContain('db.internal');
  expect(fromClientResult(send(sent), Errors)).toMatchObject({
    _type: 'err', error: { _tag: 'System.Unexpected', data: { status: 503 } },
  });
});

test('a combined error arrives with its members', () => {
  const sent = toClientResult(all([err(Errors.Weak()), err(Errors.Taken({ email: 'a', userId: 'b' }))]));
  const result = fromClientResult(send(sent), Errors);
  expect(result._type === 'err' && flattenErrors(result.error).map((e) => e._tag)).toEqual(['Signup.Weak', 'Signup.Taken']);
});

test('anything else is unexpected, and never throws', () => {
  const hostile = { get ok(): never { throw new Error('no'); } };
  for (const sent of [undefined, null, [], 'text', 1, {}, { ok: 'true', value: 1 }, { ok: false }, { ok: false, problem: null }, hostile]) {
    expect(fromClientResult(sent as never, Errors)).toMatchObject({ _type: 'err', error: { _tag: 'System.Unexpected' } });
  }
});
