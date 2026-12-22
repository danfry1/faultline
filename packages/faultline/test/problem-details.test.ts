import { describe, expect, test } from 'bun:test';
import { all, defineErrors, err, toProblemDetails, type AppError } from '../src/index';

const Errors = defineErrors('User', {
  NotFound: { status: 404, message: (d: { id: string }) => `User ${d.id} not found` },
  Invalid: { status: 422, message: (d: { field: string }) => `${d.field} is invalid` },
  Teapot: { status: 418 },
  Upstream: { status: 503, message: (d: { host: string }) => `${d.host} is down` },
  NoStatus: { message: (d: { secret: string }) => d.secret },
  Redirect: { status: 302 },
});

const combined = (...errors: AppError[]): AppError => {
  const result = all(errors.map((error) => err(error)));
  if (result._type !== 'err') throw new Error('expected err');
  return result.error;
};

describe('toProblemDetails', () => {
  test('client errors expose message and code, nothing else', () => {
    const error = Errors.NotFound({ id: '42' })
      .withCause(new Error('SELECT secret'))
      .withContext({ operation: 'getUser' });

    expect(toProblemDetails(error, { instance: '/users/42' })).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: 'User 42 not found',
      code: 'USER_NOT_FOUND',
      instance: '/users/42',
    });
  });

  test('server errors expose only the status', () => {
    expect(toProblemDetails(Errors.Upstream({ host: 'db.internal' }))).toEqual({
      type: 'about:blank',
      title: 'Service Unavailable',
      status: 503,
    });
  });

  test.each([
    new Error('password=hunter2'),
    Object.assign(new Error('foreign'), { status: 404 }),
    'raw string',
    null,
    Errors.NoStatus({ secret: 'hunter2' }),
    Errors.Redirect(),
  ] as unknown[])('anything without a 4xx or 5xx status is an opaque 500', (thrown) => {
    expect(toProblemDetails(thrown)).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
    });
  });

  test('combined client errors list each failure', () => {
    const name = Errors.Invalid({ field: 'name' });
    const email = Errors.Invalid({ field: 'email' });
    const problem = toProblemDetails(combined(name, combined(email)));

    expect(problem.status).toBe(422);
    expect(problem.errors).toEqual([
      { code: 'USER_INVALID', detail: 'name is invalid' },
      { code: 'USER_INVALID', detail: 'email is invalid' },
    ]);
    expect(toProblemDetails(combined(name, Errors.NotFound({ id: '1' }))).status).toBe(400);
  });

  test('one server error makes a combined error opaque', () => {
    const problem = toProblemDetails(
      combined(Errors.Invalid({ field: 'name' }), Errors.Upstream({ host: 'db.internal' })),
    );
    expect(problem).toEqual({ type: 'about:blank', title: 'Internal Server Error', status: 500 });
  });

  test('type and extensions are configurable but cannot override standard members', () => {
    const problem = toProblemDetails(Errors.Teapot(), {
      type: (error) => `https://errors.example.com/${error.code}`,
      extensions: () => ({ requestId: 'r1', status: 200 }),
    });
    expect(problem).toMatchObject({
      type: 'https://errors.example.com/USER_TEAPOT',
      title: 'Client Error',
      status: 418,
      requestId: 'r1',
    });
  });
});
