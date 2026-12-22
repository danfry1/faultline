import type { InferReceived, ReceivedOutput } from './define-error';
import {
  createAppError,
  exposedFields,
  getFactoryMeta,
  getGroupMeta,
  serializeAppError,
} from './error';
import type { AppError, ErrorFactoryRuntimeMeta } from './error';
import { fromUnknown } from './from-unknown';
import { pickFields, readFields } from './expose';
import { safeGet } from './redaction';
import type { IsAny, NotResult } from './result';
import { combinedError, flattenErrors, isCombined, SystemErrors } from './system-errors';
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
  /** The error's code. Present on 4xx errors, and on 5xx errors defined with `expose`. */
  readonly code?: string;
  /** The `data` fields the error's definition lists in `expose`. */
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

/** @internal The name of an HTTP error status. */
export const titleOf = (status: number): string =>
  TITLES[status] ?? (isClientStatus(status) ? 'Client Error' : 'Server Error');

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

/**
 * Whether a client may see the error's code and message: a 4xx, or a 5xx whose definition has
 * `expose`. A combined error is visible only if all its members are.
 */
function isVisible(error: AppError): boolean {
  if (isCombined(error)) return error.data.errors.every((entry) => isVisible(entry.error));

  const { status } = error;
  return status === statusOf(error) && (isClientStatus(status) || exposedFields(error) !== undefined);
}

/** What a client may see of a visible error. */
function toItem(error: AppError): ProblemItem {
  const fields = exposedFields(error);
  // The serialized form is JSON-safe and has the configured redactions applied
  const source = fields && serializeAppError(error).data;
  const data = fields && source ? pickFields(source, fields) : undefined;
  return {
    code: error.code,
    detail: error.message,
    ...(data ? { data } : {}),
  };
}

/** The tags in `E` that were defined without a status. Unknown or untyped errors pass. */
type TagsWithoutStatus<E> = unknown extends E
  ? never
  : E extends CombinedAppError<infer Member>
    ? TagsWithoutStatus<Member>
    : E extends { readonly _tag: infer Tag; readonly status?: infer Status }
      ? [Status] extends [undefined] ? Tag : never
      : never;

type LacksStatus<E> = IsAny<E> extends true ? false : [TagsWithoutStatus<E>] extends [never] ? false : true;

/**
 * `Param`, unless the type of an error shows it was defined without a status. A generic function does not
 * show that, so there it passes. See `Includes` for why the condition is written this way.
 */
export type RequireStatus<E, Param = E> = [LacksStatus<E>] extends [true]
  ? { readonly 'add a status to the definition of': TagsWithoutStatus<E> }
  : Param;

/**
 * Converts any thrown value into a response body that is safe to send to a client.
 *
 * - **4xx errors** expose their `message` (as `detail`), their `code`, and the
 *   `data` fields their definition lists in `expose`.
 * - **5xx errors defined with `expose`** do the same. Use `expose: {}` to send
 *   the message and code alone.
 * - **Everything else**, including unknown throws, other 5xx errors and errors
 *   without a status, exposes only a status and a generic title.
 *
 * An error whose type shows it was defined without a `status` does not compile,
 * so a forgotten status is not sent as a 500. In a `catch` block the type is
 * `unknown`, and an error without a status is a 500.
 *
 * Other `data`, `context`, `cause` and stacks are never included. `error.toJSON()`
 * does include them: that form is for logs and trusted services, not clients.
 *
 * Where a handler returns a `Response`, use `toErrorResponse`.
 *
 * @example
 * ```ts
 * // Express
 * const problem = toProblemDetails(error, { instance: request.path });
 * response.status(problem.status).type('application/problem+json').json(problem);
 * ```
 */
export function toProblemDetails<E>(
  thrown: NotResult<E, RequireStatus<E>>,
  options: ProblemDetailsOptions = {},
): ProblemDetails {
  const error = fromUnknown(thrown as unknown);
  const status = statusOf(error);
  const visible = isVisible(error);
  const { type = 'about:blank', instance } = options;

  return {
    ...options.extensions?.(error),
    type: typeof type === 'function' ? type(error) : type,
    title: titleOf(status),
    status,
    ...(instance !== undefined ? { instance } : {}),
    ...(visible ? toItem(error) : {}),
    ...(visible && isCombined(error)
      ? { errors: flattenErrors<AppError>(error).map(toItem) }
      : {}),
  };
}

/** Factories or groups created by `defineErrors`, or a list of them. */
export type ReceivableSource = { readonly [ReceivedOutput]: AppError };
export type ReceivedError<S> =
  | ReceivedFrom<S>
  | CombinedAppError<ReceivedFrom<S> | UnexpectedError>
  | UnexpectedError;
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
 * its definition lists in `expose`, each one checked. A combined error from
 * `all()` is restored with its members; use `flattenErrors` to handle both alike.
 *
 * Anything else becomes `System.Unexpected` with the body as its cause: an opaque 5xx,
 * a proxy's HTML page, a code this client does not know, or a field that fails
 * its check. Never throws.
 *
 * With a `Response` from `fetch`, use `fromErrorResponse`.
 *
 * @example
 * ```ts
 * // axios
 * const error = fromProblemDetails(thrown.response?.data, [UserErrors]);
 * ```
 */
export function fromProblemDetails<
  const S extends ReceivableSource | readonly ReceivableSource[],
>(
  body: unknown,
  sources: S,
): ReceivedError<S>;
export function fromProblemDetails(body: unknown, sources: unknown): AppError {
  const definitions = definitionsByCode(sources);
  const items = readField(body, 'errors');

  if (readField(body, 'code') === 'SYSTEM_COMBINED' && Array.isArray(items) && items.length > 0) {
    return combinedError(
      items.map((item, index) => ({ index, error: restore(item, definitions) })),
    );
  }
  return restore(body, definitions);
}

/** @internal Reads a field of a value that can be anything. */
export function readField(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object' ? safeGet(value, key) : undefined;
}

function restore(
  item: unknown,
  definitions: ReadonlyMap<string, ErrorFactoryRuntimeMeta | undefined>,
): AppError {
  const code = readField(item, 'code');
  const detail = readField(item, 'detail');
  const meta = typeof code === 'string' ? definitions.get(code) : undefined;

  if (!meta) return unrecognized(item);

  const fields = meta.expose && readFields(readField(item, 'data'), meta.expose);
  if (fields && 'invalid' in fields) {
    return unrecognized(item, `${meta.tag}: data.${fields.invalid} is not what its definition expects`);
  }

  return createAppError(
    {
      tag: meta.tag,
      code: meta.code,
      message: typeof detail === 'string' ? detail : meta.tag,
      data: fields?.data,
      // From the definition, so it is what the type says
      status: meta.status,
      expose: meta.expose,
    },
    fromProblemDetails,
  );
}

function unrecognized(item: unknown, reason?: string): AppError {
  const message = [readField(item, 'detail'), readField(item, 'title')].find(
    (text): text is string => typeof text === 'string',
  );
  const status = readField(item, 'status');
  return SystemErrors.Unexpected({
    ...(message !== undefined ? { message } : {}),
    ...(reason !== undefined ? { detail: reason } : {}),
    ...(typeof status === 'number' ? { status } : {}),
  }).withCause(item);
}
