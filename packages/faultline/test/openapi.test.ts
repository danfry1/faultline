import { expect, test } from 'bun:test';
import { all, defineError, defineErrors, err, toProblemDetails, type AppError, type StandardSchema } from '../src/index';
import { errorResponses, type JsonSchema } from '../src/openapi';

const described = <T>(schema: Record<string, unknown>): StandardSchema<T> => ({
  '~standard': {
    version: 1, vendor: 'test',
    validate: (value: unknown) => (value === undefined ? { issues: ['required'] } : { value: value as T }),
    jsonSchema: { input: ({ target }: { target: string }) => ({ $schema: 'x', ...schema, description: target }) },
  } as StandardSchema<T>['~standard'],
});
const failing: StandardSchema<string> = {
  '~standard': { version: 1, vendor: 'test', validate: () => ({ value: '' }), jsonSchema: { input: () => { throw new Error('unsupported'); } } } as StandardSchema<string>['~standard'],
};
const isPair = (value: unknown): value is [number, number] => Array.isArray(value);

const Errors = defineErrors('Order', {
  Field: { status: 422, message: (d: { field: 'a' | 'b'; hint?: string }) => d.field, expose: { field: ['a', 'b'], hint: 'string?' } },
  Taken: { status: 409, message: (d: { tags: string[]; at: string; pair: [number, number]; odd: string; secret: string }) => d.at, expose: { tags: 'string[]', at: described<string>({ type: 'string', format: 'date' }), pair: isPair, odd: failing } },
  Gone: { status: 409 },
  Busy: { status: 503, message: 'Back soon', expose: {} },
  Broken: { status: 502 },
  Forgotten: {},
  Odd: { status: 200 },
});
const examples: AppError[] = [
  Errors.Field({ field: 'a' }), Errors.Field({ field: 'b', hint: 'x' }), Errors.Gone(), Errors.Busy(), Errors.Broken(), Errors.Forgotten(), Errors.Odd(),
  Errors.Taken({ tags: ['x'], at: '2026-01-01', pair: [1, 2], odd: 'x', secret: 's' }),
];

/** Enough of JSON Schema for the schemas made here. */
function accepts(schema: JsonSchema, value: unknown): boolean {
  const { type, anyOf, enum: values, properties = {}, required = [], items } = schema;
  const actual = Array.isArray(value) ? 'array' : typeof value;
  if (type && type !== actual && !(type === 'integer' && Number.isInteger(value))) return false;
  if (anyOf && !anyOf.some((option) => accepts(option, value))) return false;
  if (values && !values.includes(value as string)) return false;
  if (Array.isArray(value)) return !items || value.every((item) => accepts(items, item));
  if (typeof value !== 'object' || value === null) return true;
  const record = value as Record<string, unknown>;
  return required.every((name) => name in record) &&
    Object.entries(properties).every(([name, property]) => !(name in record) || accepts(property, record[name]));
}
const schemaFor = (responses: ReturnType<typeof errorResponses>, status: number): JsonSchema =>
  responses[status]!.content['application/problem+json'].schema;

test('describes what is sent for one error', () => {
  const NotFound = defineError({ tag: 'User.NotFound', status: 404, message: (d: { id: string }) => d.id, expose: { id: 'string' } });
  expect(errorResponses(NotFound)[404]).toEqual({
    description: 'Not Found: USER_NOT_FOUND',
    content: { 'application/problem+json': { schema: {
      title: 'User.NotFound',
      type: 'object',
      required: ['type', 'title', 'status', 'code', 'detail', 'data'],
      properties: {
        type: { type: 'string' },
        title: { type: 'string', enum: ['Not Found'] },
        status: { type: 'integer', enum: [404] },
        instance: { type: 'string' },
        code: { type: 'string', enum: ['USER_NOT_FOUND'] },
        detail: { type: 'string' },
        data: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      },
    } } },
  });
});

test('accepts every body that the server sends, and no other error', () => {
  const responses = errorResponses(Errors);
  expect(Object.keys(responses)).toEqual(['409', '422', '500', '502', '503']);
  for (const error of examples) {
    const body = JSON.parse(JSON.stringify(toProblemDetails(error as never, { instance: '/orders' })));
    expect([error._tag, accepts(schemaFor(responses, body.status), body)]).toEqual([error._tag, true]);
    if (error._tag === 'Order.Field') expect(accepts(schemaFor(responses, 422), { ...body, data: { field: 'c' } })).toBe(false);
  }
  expect(responses[409]!.description).toBe('Conflict: ORDER_TAKEN, ORDER_GONE');
});

test('keeps to itself what clients do not get', () => {
  const text = JSON.stringify(errorResponses(Errors));
  for (const hidden of ['secret', 'BROKEN', 'FORGOTTEN', 'ORDER_ODD', 'Broken', 'Forgotten']) expect(text).not.toContain(hidden);
});

test('uses the schemas of other libraries where they have one', () => {
  const dataOf = (version?: '3.0') => schemaFor(errorResponses(Errors.Taken, { version }), 409).properties?.data;
  expect(dataOf()).toEqual({
    type: 'object',
    required: ['tags', 'at', 'pair'],
    properties: {
      tags: { type: 'array', items: { type: 'string' } },
      at: { type: 'string', format: 'date', description: 'draft-2020-12' } as JsonSchema,
      pair: {},
      odd: {},
    },
  });
  expect(dataOf('3.0')?.properties?.at?.description).toBe('openapi-3.0');
});

test('describes combined errors for every status they can have', () => {
  const { Field, Gone, Busy, Taken } = Errors;
  const responses = errorResponses([Field, Gone, Busy, Taken], { combined: true });
  const fail = (...errors: AppError[]) => {
    const result = all(errors.map((error) => err(error)));
    return JSON.parse(JSON.stringify(toProblemDetails((result as unknown as { error: never }).error)));
  };
  const bodies = [fail(Field({ field: 'a' }), Field({ field: 'b' })), fail(Field({ field: 'a' }), Gone()), fail(Gone(), Busy()), fail(Busy())];
  expect(bodies.map(({ status }) => status)).toEqual([422, 400, 500, 503]);
  for (const body of bodies) {
    const { anyOf = [] } = schemaFor(responses, body.status);
    const schema = anyOf.find(({ title }) => title === 'System.Combined') ?? schemaFor(responses, body.status);
    expect([body.status, schema.title, accepts(schema, body)]).toEqual([body.status, 'System.Combined', true]);
  }
  expect(JSON.stringify(errorResponses([Field, Gone]))).not.toContain('Combined');
});

test('fits the types that OpenAPI packages share', () => {
  // As in `openapi-types`, which has a type for arrays and one for everything else
  interface Base { title?: string; description?: string; enum?: unknown[]; properties?: Record<string, Schema>; required?: string[]; minItems?: number; anyOf?: Schema[] }
  type Schema = (Base & { type: 'array'; items: Schema }) | (Base & { type?: 'boolean' | 'object' | 'number' | 'string' | 'integer' });
  interface Responses { [code: string]: { description: string; content?: Record<string, { schema?: Schema }> } }

  const operation: { responses: Responses } = { responses: { 200: { description: 'OK' }, ...errorResponses(Errors) } };
  expect(Object.keys(operation.responses)).toContain('409');
});
