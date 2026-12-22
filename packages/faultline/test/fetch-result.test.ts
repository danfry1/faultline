import { expect, test } from 'bun:test';
import { defineErrors, fetchResult, toErrorResponse, type StandardSchema } from '../src/index';

const Errors = defineErrors('Stock', {
  Low: { status: 409, message: (d: { left: number }) => `${d.left} left`, expose: { left: 'number' } },
});
interface Item { id: string }
const isItem = (value: unknown): value is Item => typeof (value as Item | undefined)?.id === 'string';
const ItemSchema: StandardSchema<Item> = {
  '~standard': {
    version: 1, vendor: 'test',
    validate: async (value) => (isItem(value) ? { value: { id: value.id.trim() } } : { issues: [{ message: 'no id' }] }),
  },
};
const answer = (response: Response | (() => Promise<Response>)) => ({
  fetch: () => (typeof response === 'function' ? response() : Promise.resolve(response)),
});

test('returns the checked body', async () => {
  const guarded = await fetchResult('/item', { data: isItem, ...answer(Response.json({ id: '1' })) });
  expect(guarded).toMatchObject({ _type: 'ok', value: { id: '1' } });
  const parsed = await fetchResult('/item', { data: ItemSchema, ...answer(Response.json({ id: ' 1 ' })) });
  expect(parsed).toMatchObject({ _type: 'ok', value: { id: '1' } });
  const empty = await fetchResult('/item', answer(new Response(null, { status: 204 })));
  expect(empty).toMatchObject({ _type: 'ok', value: undefined });
});

test('returns the typed error the server sent', async () => {
  const result = await fetchResult('/item', { errors: Errors, ...answer(toErrorResponse(Errors.Low({ left: 2 }))) });
  expect(result).toMatchObject({ _type: 'err', error: { _tag: 'Stock.Low', data: { left: 2 } } });
});

test('everything else is unexpected, with the status if there is one', async () => {
  const unexpected = async (response: Parameters<typeof answer>[0], data?: typeof isItem | typeof ItemSchema) => {
    const result = await fetchResult('/item', { data, ...answer(response) });
    expect(result).toMatchObject({ _type: 'err', error: { _tag: 'System.Unexpected' } });
    return (result as unknown as { error: { data: { status?: number; detail?: unknown }; cause: unknown } }).error;
  };
  const lost = new TypeError('fetch failed');

  expect((await unexpected(() => Promise.reject(lost))).cause).toBe(lost);
  expect(await unexpected(new Response('<html>'))).toMatchObject({ data: { status: 200 }, cause: '<html>' });
  expect(await unexpected(new Response('<html>', { status: 502 }))).toMatchObject({ data: { status: 502 } });
  expect(await unexpected(Response.json({ no: 1 }), isItem)).toMatchObject({ data: { status: 200 }, cause: { no: 1 } });
  expect(await unexpected(Response.json({ no: 1 }), ItemSchema)).toMatchObject({ data: { detail: [{ message: 'no id' }] } });
});

test('keeps the status when the body cannot be read or checked', async () => {
  const lost = new Error('reset');
  const partial = () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"id"'));
      controller.error(lost);
    },
  }));
  expect(await fetchResult('/item', answer(partial()))).toMatchObject({ error: { data: { status: 200 }, cause: lost } });

  const careless = (value: unknown): value is Item => typeof (value as Item).id === 'string';
  const empty = await fetchResult('/item', { data: careless, ...answer(new Response('')) });
  expect(empty).toMatchObject({ error: { data: { status: 200 }, cause: expect.any(TypeError) } });
});

test('keeps only the start of a page', async () => {
  for (const status of [200, 502]) {
    const result = await fetchResult('/item', answer(new Response('<p>'.repeat(10_000), { status })));
    const { cause } = (result as unknown as { error: { cause: string } }).error;
    expect(cause).toStartWith('<p><p>');
    expect(cause.length).toBeLessThan(1_100);
  }
});

test('a signal stops a response that has started', async () => {
  for (const status of [200, 409]) {
    using server = Bun.serve({
      port: 0,
      fetch: () => new Response(new ReadableStream({ start: (controller) => controller.enqueue('{"id"') }), { status }),
    });
    const result = await fetchResult(server.url, { errors: Errors, signal: AbortSignal.timeout(100) });
    expect(result).toMatchObject({ _type: 'err', error: { _tag: 'System.Timeout' } });
  }
});

test('a signal stops the request', async () => {
  const seen: unknown[] = [];
  const never = (_: unknown, init?: RequestInit) => {
    seen.push(init?.signal, init?.method, init && 'errors' in init);
    return new Promise<Response>(() => {});
  };
  const signal = AbortSignal.timeout(5);
  const result = await fetchResult('/item', { signal, method: 'POST', errors: Errors, fetch: never });
  expect(result).toMatchObject({ _type: 'err', error: { _tag: 'System.Timeout' } });
  expect(seen).toEqual([signal, 'POST', false]);
});

test('uses the global fetch', async () => {
  using server = Bun.serve({ port: 0, fetch: () => Response.json({ id: '1' }) });
  expect(await fetchResult(server.url, { data: isItem })).toMatchObject({ value: { id: '1' } });
});
