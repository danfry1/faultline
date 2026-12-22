/**
 * Describes error responses for an OpenAPI document, from the definitions that make them.
 *
 * ```ts
 * import { errorResponses } from 'faultline/openapi';
 *
 * const operation = {
 *   responses: { 201: { description: 'Created' }, ...errorResponses(SignupErrors) },
 * };
 * ```
 */

import type { ErrorOutput } from './define-error';
import type { AppError, ErrorFactoryRuntimeMeta } from './error';
import { getFactoryMeta, getGroupMeta } from './error';
import type { FieldCheck } from './expose';
import { titleOf } from './problem-details';

/** The part of JSON Schema that is used here. It means the same in OpenAPI 3.0 and 3.1. */
export type JsonSchema = ArraySchema | ValueSchema;

interface SchemaBase {
  title?: string;
  description?: string;
  enum?: (string | number | boolean)[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  minItems?: number;
  anyOf?: JsonSchema[];
}

// Apart, as they are in the types of other OpenAPI packages, so that a schema fits those
interface ArraySchema extends SchemaBase {
  type: 'array';
  items: JsonSchema;
}

interface ValueSchema extends SchemaBase {
  type?: 'object' | 'string' | 'number' | 'integer' | 'boolean';
  items?: undefined;
}

/** An OpenAPI response object. */
export interface ErrorResponse {
  description: string;
  content: { 'application/problem+json': { schema: JsonSchema } };
}

export interface ErrorResponsesOptions {
  /** Whether several of these errors can arrive at once, because the handler uses `all()`. */
  readonly combined?: boolean;
  /** The version of the document. Only schemas from other libraries differ. Defaults to `'3.1'`. */
  readonly version?: '3.0' | '3.1';
}

type ErrorSource = { readonly [ErrorOutput]: AppError };

const isServerStatus = (status: number): boolean => status >= 500;

/** A schema library that describes its schemas: https://standardschema.dev/json-schema */
interface Describes {
  readonly jsonSchema?: { input(options: { target: string }): Record<string, unknown> };
}

/** The values that pass a check, or any value if the check cannot say. */
function schemaOf(check: FieldCheck, target: string): JsonSchema {
  if (typeof check === 'string') {
    const [, type, list] = /^(\w+)(\[\])?/.exec(check) ?? [];
    const item: JsonSchema = { type: type as 'string' | 'number' | 'boolean' };
    return list ? { type: 'array', items: item } : item;
  }
  if (Array.isArray(check)) {
    // Not needed in 3.1, but tools for 3.0 expect it
    const [type, ...others] = new Set(check.map((value: unknown) => typeof value));
    return { ...(type && others.length === 0 ? { type: type as 'string' } : {}), enum: [...check] };
  }
  if ('~standard' in check) {
    try {
      const described = (check['~standard'] as Describes).jsonSchema?.input({ target }) ?? {};
      const { $schema: _, ...schema } = described;
      return schema as JsonSchema;
    } catch {
      // Not everything that a library can check has a JSON Schema
    }
  }
  return {};
}

const isOptional = (check: FieldCheck): boolean => {
  if (typeof check === 'string') return check.endsWith('?');
  if (Array.isArray(check)) return false;
  // Whether other checks accept a missing field is not known without asking them
  try {
    if ('~standard' in check) {
      const result = check['~standard'].validate(undefined);
      return 'value' in result && !result.issues;
    }
    return (check as (value: unknown) => boolean)(undefined);
  } catch {
    return false;
  }
};

const object = (properties: Record<string, JsonSchema>, optional: readonly string[] = []): JsonSchema => {
  const required = Object.keys(properties).filter((name) => !optional.includes(name));
  // OpenAPI 3.0 does not allow an empty list
  return { type: 'object', ...(required.length > 0 ? { required } : {}), properties };
};

/** What tells the client which error it is, and its data. */
function itemProperties({ code, expose = {} }: ErrorFactoryRuntimeMeta, target: string): Record<string, JsonSchema> {
  const fields = Object.entries(expose);
  return {
    code: { type: 'string', enum: [code] },
    detail: { type: 'string' },
    ...(fields.length > 0
      ? {
          data: object(
            Object.fromEntries(fields.map(([name, check]) => [name, schemaOf(check, target)])),
            fields.filter(([, check]) => isOptional(check)).map(([name]) => name),
          ),
        }
      : {}),
  };
}

const problem = (title: string, status: number, properties: Record<string, JsonSchema> = {}): JsonSchema => ({
  title,
  ...object(
    {
      type: { type: 'string' },
      title: { type: 'string', enum: [titleOf(status)] },
      status: { type: 'integer', enum: [status] },
      instance: { type: 'string' },
      ...properties,
    },
    ['instance'],
  ),
});

const anyOf = (schemas: JsonSchema[]): JsonSchema => (schemas.length === 1 ? schemas[0]! : { anyOf: schemas });

/**
 * The responses that `toErrorResponse` and `toProblemDetails` make for these errors, by status, to
 * spread into the `responses` of an OpenAPI operation.
 *
 * They show what a client gets, so an error that stays hidden is only a status. There is always
 * a `500`, which is what anything unexpected becomes.
 */
export function errorResponses(
  sources: ErrorSource | readonly ErrorSource[],
  { combined = false, version = '3.1' }: ErrorResponsesOptions = {},
): Record<string, ErrorResponse> {
  const target = version === '3.0' ? 'openapi-3.0' : 'draft-2020-12';
  const definitions = new Map<string, ErrorFactoryRuntimeMeta>();
  for (const source of [sources].flat() as ErrorSource[]) {
    for (const factory of getGroupMeta(source) ? Object.values(source) : [source]) {
      const meta = getFactoryMeta(factory);
      if (meta) definitions.set(meta.tag, meta);
    }
  }

  const visible: { readonly meta: ErrorFactoryRuntimeMeta; readonly status: number }[] = [];
  const hidden = new Set([500]);
  for (const meta of definitions.values()) {
    const { status = 0, expose } = meta;
    // Without an error status, it is sent as a 500
    if (status < 400 || status >= 600) continue;
    if (!isServerStatus(status) || expose) visible.push({ meta, status });
    else hidden.add(status);
  }

  const responses = new Map<number, { schemas: JsonSchema[]; codes: string[] }>();
  const add = (status: number, schema: JsonSchema, code?: string): void => {
    const response = responses.get(status) ?? { schemas: [], codes: [] };
    responses.set(status, response);
    response.schemas.push(schema);
    if (code) response.codes.push(code);
  };
  for (const { meta, status } of visible) add(status, problem(meta.tag, status, itemProperties(meta, target)), meta.code);
  if (combined) {
    for (const [status, members] of combinations(visible)) {
      add(status, problem('System.Combined', status, {
        code: { type: 'string', enum: ['SYSTEM_COMBINED'] },
        detail: { type: 'string' },
        errors: {
          type: 'array',
          minItems: 1,
          items: anyOf(members.map(({ meta }) => ({ title: meta.tag, ...object(itemProperties(meta, target)) }))),
        },
      }), 'SYSTEM_COMBINED');
    }
  }
  for (const status of hidden) add(status, problem(titleOf(status), status));

  return Object.fromEntries([...responses].sort(([a], [b]) => a - b).map(([status, { schemas, codes }]) => [
    status,
    {
      description: codes.length > 0 ? `${titleOf(status)}: ${codes.join(', ')}` : titleOf(status),
      content: { 'application/problem+json': { schema: anyOf(schemas) } },
    },
  ]));
}

/** The statuses that errors have together, and the errors that each can consist of. */
function combinations<E extends { readonly status: number }>(errors: readonly E[]): Map<number, readonly E[]> {
  const byStatus = new Map<number, readonly E[]>();
  for (const error of errors) byStatus.set(error.status, [...(byStatus.get(error.status) ?? []), error]);
  const client = errors.filter(({ status }) => !isServerStatus(status));
  // Different statuses together are a 400, or a 500 if the server failed as well
  if (new Set(client.map(({ status }) => status)).size > 1) byStatus.set(400, client);
  if (client.length < errors.length && byStatus.size > 1) byStatus.set(500, errors);
  return byStatus;
}
