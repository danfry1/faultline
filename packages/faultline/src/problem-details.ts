import { isAppError } from './error';
import type { AppError } from './error';
import { fromUnknown } from './from-unknown';
import type { CombinedAppError } from './system-errors';

/** An RFC 9457 `application/problem+json` body. */
export interface ProblemDetails {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail?: string;
  readonly instance?: string;
  /** The error's code. Present on client errors only. */
  readonly code?: string;
  /** The individual failures of a `System.Combined` error. */
  readonly errors?: readonly { readonly code: string; readonly detail: string }[];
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

/**
 * Converts any thrown value into a response body that is safe to send to a client.
 *
 * - **4xx errors** expose their `message` (as `detail`) and `code`.
 * - **Everything else**, including unknown throws and errors without a status,
 *   exposes only a status and a generic title.
 *
 * `data`, `context`, `cause` and stacks are never included. `error.toJSON()`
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
    ...(isClientStatus(status) ? { code: error.code, detail: error.message } : {}),
    ...(isClientStatus(status) && isCombined(error)
      ? { errors: flatten(error).map(({ code, message }) => ({ code, detail: message })) }
      : {}),
  };
}
