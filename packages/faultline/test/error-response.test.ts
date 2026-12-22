import { expect, test } from 'bun:test';
import { all, defineErrors, err, fromErrorResponse, isErr, toErrorResponse } from '../src/index';

const Errors = defineErrors('Stock', {
  Low: { status: 409, message: (d: { left: number; cost: number }) => `${d.left} left`, expose: { left: 'number' } },
  Down: { status: 503, message: (d: { host: string }) => d.host },
});

test('an error goes over the network and back', async () => {
  const response = toErrorResponse(Errors.Low({ left: 2, cost: 9 }), {
    instance: '/stock/1',
    headers: { 'Retry-After': '5', 'Content-Type': 'text/html' },
  });
  expect(response.status).toBe(409);
  expect(response.headers.get('content-type')).toBe('application/problem+json');
  expect(response.headers.get('retry-after')).toBe('5');
  expect(await response.clone().json()).toMatchObject({ instance: '/stock/1' });

  const error = await fromErrorResponse(response, Errors);
  expect(error).toMatchObject({ _tag: 'Stock.Low', status: 409, message: '2 left', data: { left: 2 } });
});

test('a combined error does too', async () => {
  const result = all([err(Errors.Low({ left: 1, cost: 1 })), err(Errors.Low({ left: 2, cost: 1 }))]);
  if (!isErr(result)) throw new Error('expected err');
  expect(await fromErrorResponse(toErrorResponse(result.error), Errors)).toMatchObject({
    _tag: 'System.Combined', data: { errors: [{ error: { data: { left: 1 } } }, { error: { data: { left: 2 } } }] },
  });
});

test('what is not a known error keeps its status', async () => {
  const read = (body: string, status = 502) => fromErrorResponse(new Response(body, { status }), Errors);

  expect(await fromErrorResponse(toErrorResponse(Errors.Down({ host: 'db.internal' })), Errors)).toMatchObject({
    _tag: 'System.Unexpected', message: 'Service Unavailable', data: { status: 503 },
  });
  expect(await read('<html>Bad gateway</html>')).toMatchObject({
    _tag: 'System.Unexpected', message: 'HTTP 502', data: { status: 502 }, cause: '<html>Bad gateway</html>',
  });
  for (const body of ['', 'null', '"text"', '[]', '{"error":"nope"}', '{"title":']) {
    expect(await read(body, 429)).toMatchObject({ _tag: 'System.Unexpected', data: { status: 429 } });
  }
});

test('a lost connection does not reject', async () => {
  const lost = new Error('socket closed');
  const error = await fromErrorResponse({ status: 500, text: () => Promise.reject(lost) }, Errors);
  expect(error).toMatchObject({ _tag: 'System.Unexpected', data: { status: 500 }, cause: lost });
});
