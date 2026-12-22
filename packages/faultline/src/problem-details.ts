import type { InferReceived, ReceivedOutput } from './define-error';
import {
  createAppError,
  exposedKeys,
  getFactoryMeta,
  getGroupMeta,
  isAppError,
  serializeAppError,
} from './error';
import type { AppError, ErrorFactoryRuntimeMeta } from './error';
import { fromUnknown } from './from-unknown';
import { safeGet, setOwn } from './redaction';
import { combinedError, SystemErrors } from './system-errors';
import type { CombinedAppError, UnexpectedError } from './system-errors';

export interface ProblemItem {
  readonly code: string;
  readonly detail: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

/** An RFC 9457 `application/problem+json` body. */
export interface ProblemDetails {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail?: string;
  readonly instance?: string;
  /** The error's code. Present on client errors only. */
  readonly code?: string;
  /** The `data` fields the error's definition lists in `expose`. Present on client errors only. */
  readonly data?: Readonly<Record<string, unknown>>;
  /** The individual failures of a `System.Combined` error. */
  readonly errors?: readonly ProblemItem[];
  readonly [extension: string]: unknown;
}

export interface ProblemDetailsOptions {
  /** URI identifying the problem type. Defaults to `'about:blank'`. */
  readonly type?: string | ((error: AppError) => string);
  /** URI identifying this occurrence, such as the request path or a trace id. */
  readonly instance?: string;
  /**
   * Extra members to send. Called for every error, server errors included, so
   * return only what is safe for the client. Cannot override `type`, `title` or `status`.
   */
  readonly extensions?: (error: AppError) => Record<string, unknown> | undefined;
}

const TITLES: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  402: 'Payment Required',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  406: 'Not Acceptable',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  412: 'Precondition Failed',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
  423: 'Locked',
  424: 'Failed Dependency',
  425: 'Too Early',
  428: 'Precondition Required',
  429: 'Too Many Requests',
  431: 'Request Header Fields Too Large',
  451: 'Unavailable For Legal Reasons',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

function isClientStatus(status: number): boolean {
  return status >= 400 && status < 500;
}

function isCombined(error: AppError): error is CombinedAppError {
  if (error._tag !== 'System.Combined') return false;
  // A deserialized error can carry anything in `data`
  const errors = (error.data as { errors?: unknown } | null | undefined)?.errors;
  return Array.isArray(errors) && errors.length > 0 && errors.every((entry) => isAppError(entry?.error));
}

/** The HTTP status for an error. Anything that is not a valid 4xx or 5xx is a 500. */
function statusOf(error: AppError): number {
  if (isCombined(error)) {
    const statuses = new Set(error.data.errors.map((entry) => statusOf(entry.error)));
    const [first] = statuses;
    if (statuses.size === 1 && first !== undefined) return first;
    // One server-side failure makes the whole response a server error
    return [...statuses].every(isClientStatus) ? 400 : 500;
  }

  const { status } = error;
  return Number.isInteger(status) && status! >= 400 && status! < 600 ? status! : 500;
}

function flatten(error: AppError): readonly AppError[] {
  return isCombined(error) ? error.data.errors.flatMap((entry) => flatten(entry.error)) : [error];
}

/** What a client may see of a 4xx error. */
function toItem(error: AppError): ProblemItem {
  const keys = exposedKeys(error);
  // The serialized form is JSON-safe and has the configured redactions applied
  const source = keys && serializeAppError(error).data;
  return {
    code: error.code,
    detail: error.message,
    ...(keys && source ? { data: pick(source, keys) } : {}),
  };
}

function pick(source: unknown, keys: readonly string[]): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  if (source === null || typeof source !== 'object') return picked;

  for (const key of keys) {
    // Own keys only, so a missing 'constructor' does not resolve to Object.prototype
    if (Object.prototype.hasOwnProperty.call(source, key)) setOwn(picked, key, safeGet(source, key));
  }
  return picked;
}

/**
 * Converts any thrown value into a response body that is safe to send to a client.
 *
 * - **4xx errors** expose their `message` (as `detail`), their `code`, and the
 *   `data` fields their definition lists in `expose`.
 * - **Everything else**, including unknown throws and errors without a status,
 *   exposes only a status and a generic title.
 *
 * Other `data`, `context`, `cause` and stacks are never included. `error.toJSON()`
 * does include them: that form is for logs and trusted services, not clients.
 *
 * @example
 * ```ts
 * const problem = toProblemDetails(error, { instance: request.url });
 * return Response.json(problem, {
 *   status: problem.status,
 *   headers: { 'content-type': 'application/problem+json' },
 * });
 * ```
 */
export function toProblemDetails(
  thrown: unknown,
  options: ProblemDetailsOptions = {},
): ProblemDetails {
  const error = fromUnknown(thrown);
  const status = statusOf(error);
  const { type = 'about:blank', instance } = options;

  return {
    ...options.extensions?.(error),
    type: typeof type === 'function' ? type(error) : type,
    title: TITLES[status] ?? (isClientStatus(status) ? 'Client Error' : 'Server Error'),
    status,
    ...(instance !== undefined ? { instance } : {}),
    ...(isClientStatus(status) ? toItem(error) : {}),
    ...(isClientStatus(status) && isCombined(error)
      ? { errors: flatten(error).map(toItem) }
      : {}),
  };
}

/** Factories or groups created by `defineErrors`, or a list of them. */
type ReceivableSource = { readonly [ReceivedOutput]: AppError };
type ReceivedFrom<S> = S extends readonly (infer Item extends ReceivableSource)[]
  ? InferReceived<Item>
  : S extends ReceivableSource
    ? InferReceived<S>
    : never;

/** Definitions by code. A code used twice maps to `undefined`: guessing could give the wrong type. */
function definitionsByCode(sources: unknown): Map<string, ErrorFactoryRuntimeMeta | undefined> {
  const byCode = new Map<string, ErrorFactoryRuntimeMeta | undefined>();
  for (const source of Array.isArray(sources) ? sources : [sources]) {
    for (const factory of getGroupMeta(source) ? Object.values(source as object) : [source]) {
      const meta = getFactoryMeta(factory);
      if (!meta) continue;
      const known = byCode.get(meta.code);
      const conflict = byCode.has(meta.code) && known?.tag !== meta.tag;
      byCode.set(meta.code, conflict ? undefined : meta);
    }
  }
  return byCode;
}

/**
 * Restores a typed error from a response body made by `toProblemDetails`.
 *
 * The error has the same tag and code as on the server, and the `data` fields
 * its definition lists in `expose`. A combined error from `all()` is restored
 * with its members. Anything not recognized, including a 5xx, a proxy's HTML
 * page or a code this client does not know, becomes `System.Unexpected` with
 * the body as its cause. Never throws.
 *
 * The code is checked against your definitions. The values in `data` are
 * trusted to match them, like any other response from your own API.
 *
 * @example
 * ```ts
 * const response = await fetch(`/api/users/${id}`);
 * if (!response.ok) {
 *   const body = await response.json().catch(() => undefined);
 *   return err(fromProblemDetails(body, [UserErrors]));
 * }
 * ```
 */
export function fromProblemDetails<
  const S extends ReceivableSource | readonly ReceivableSource[],
>(
  body: unknown,
  sources: S,
): ReceivedFrom<S> | CombinedAppError<ReceivedFrom<S> | UnexpectedError> | UnexpectedError;
export function fromProblemDetails(body: unknown, sources: unknown): AppError {
  const definitions = definitionsByCode(sources);
  const status = readField(body, 'status');
  const items = readField(body, 'errors');

  if (readField(body, 'code') === 'SYSTEM_COMBINED' && Array.isArray(items) && items.length > 0) {
    return combinedError(
      items.map((item, index) => ({ index, error: restore(item, definitions, undefined) })),
    );
  }
  return restore(body, definitions, status);
}

function readField(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object' ? safeGet(value, key) : undefined;
}

function restore(
  item: unknown,
  definitions: ReadonlyMap<string, ErrorFactoryRuntimeMeta | undefined>,
  status: unknown,
): AppError {
  const code = readField(item, 'code');
  const detail = readField(item, 'detail');
  const meta = typeof code === 'string' ? definitions.get(code) : undefined;

  if (!meta) {
    const title = readField(item, 'title');
    const message = [detail, title].find((text) => typeof text === 'string');
    return SystemErrors.Unexpected(message === undefined ? {} : { message: message as string })
      .withCause(item);
  }

  return createAppError(
    {
      tag: meta.tag,
      code: meta.code,
      message: typeof detail === 'string' ? detail : meta.tag,
      data: meta.expose ? pick(readField(item, 'data'), meta.expose) : undefined,
      status: typeof status === 'number' ? status : meta.status,
      expose: meta.expose,
    },
    fromProblemDetails,
  );
}
