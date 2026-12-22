import { fromProblemDetails, toProblemDetails } from './problem-details';
import type {
  ProblemDetailsOptions,
  ReceivableSource,
  ReceivedError,
  RequireStatus,
} from './problem-details';
import type { AppError } from './error';
import { isErr } from './result';
import type { AnyResult, NotResult, Result, ResultError } from './result';
import { SystemErrors } from './system-errors';

export interface ErrorResponseOptions extends ProblemDetailsOptions {
  /** Headers to send, such as `retry-after`. The content type is always `application/problem+json`. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** The part of a `Response` that `fromErrorResponse` reads. */
export interface ResponseBody {
  readonly status: number;
  text(): Promise<string>;
}

/**
 * Converts any thrown value into a `Response` that is safe to send to a client:
 * the body from `toProblemDetails`, with its status and content type.
 *
 * @example
 * ```ts
 * try {
 *   return Response.json(await getUser(id));
 * } catch (thrown) {
 *   return toErrorResponse(thrown);
 * }
 * ```
 */
export function toErrorResponse<E>(
  thrown: NotResult<E, RequireStatus<E>>,
  { headers, ...options }: ErrorResponseOptions = {},
): Response {
  const problem = toProblemDetails<unknown>(thrown, options);
  const all = new Headers(headers);
  all.set('content-type', 'application/problem+json');
  return new Response(JSON.stringify(problem), { status: problem.status, headers: all });
}

export interface ResponseOptions extends ProblemDetailsOptions {
  /** The status when the result is ok. By default 200, or 204 without a value. An error has its own. */
  readonly status?: number;
  /**
   * Headers to send when the result is ok. An error is sent without them, so that a
   * `cache-control` meant for the value does not make clients keep the error.
   */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * Converts a `Result` into a `Response`: the value as JSON, or the error as `toErrorResponse`
 * sends it. An error that was defined without a status does not compile.
 *
 * The value is sent as it is. `undefined` is sent as an empty response, and a value
 * that is a `Response` already is returned unchanged.
 *
 * @example
 * ```ts
 * return toResponse(await createUser(input), { status: 201 });
 * ```
 */
export function toResponse<R extends AnyResult>(
  result: RequireStatus<ResultError<R>, R>,
  options?: ResponseOptions,
): Response;
export function toResponse(
  result: Result<unknown, AppError>,
  { status, headers, ...options }: ResponseOptions = {},
): Response {
  if (isErr(result)) return toErrorResponse<unknown>(result.error, options);
  const { value } = result;
  if (value instanceof Response) return value;

  const body = JSON.stringify(value) as string | undefined;
  if (body === undefined) return new Response(null, { status: status ?? 204, headers });
  const all = new Headers(headers);
  if (!all.has('content-type')) all.set('content-type', 'application/json');
  return new Response(body, { status: status ?? 200, headers: all });
}

const MAX_TEXT = 1_000;

/** @internal The start of a page that is kept as a cause, which would otherwise fill the logs. */
export const shorten = (text: string): string =>
  text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;

/**
 * Reads the typed error from a failed response. See `fromProblemDetails` for
 * what is restored and checked.
 *
 * A response from something else, such as a proxy's HTML page, becomes
 * `System.Unexpected` with the status in `data.status` and the start of
 * the body as its cause. Never rejects. `fetchResult` does this for you.
 *
 * @example
 * ```ts
 * const response = await fetch(`/api/users/${id}`);
 * if (!response.ok) return err(await fromErrorResponse(response, UserErrors));
 * ```
 */
export async function fromErrorResponse<
  const S extends ReceivableSource | readonly ReceivableSource[],
>(response: ResponseBody, sources: S): Promise<ReceivedError<S>> {
  const { status } = response;
  let body: unknown;
  try {
    body = await response.text();
    const parsed: unknown = JSON.parse(body as string);
    if (parsed !== null && typeof parsed === 'object') {
      // An API that is not faultline's may not repeat the status in the body
      return fromProblemDetails('status' in parsed ? parsed : { ...parsed, status }, sources);
    }
  } catch (cause) {
    // Not JSON, or the connection was lost before all of it arrived
    body ??= cause;
  }
  return SystemErrors.Unexpected({ message: `HTTP ${status}`, status })
    .withCause(typeof body === 'string' ? shorten(body) : body) as ReceivedError<S>;
}
