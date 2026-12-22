import { attemptAsync } from './attempt';
import { fromErrorResponse, shorten } from './error-response';
import type { StandardSchema } from './expose';
import type { ReceivableSource, ReceivedError } from './problem-details';
import { err, isErr, ok } from './result';
import type { Result } from './result';
import { SystemErrors } from './system-errors';
import type { CancelledError, TimeoutError, UnexpectedError } from './system-errors';

/** How to check a response's body: a type guard, or a Standard Schema such as a Zod one. */
export type BodyCheck<T> = ((value: unknown) => value is T) | StandardSchema<T>;

export interface FetchResultOptions<T, S, Signal extends AbortSignal | undefined>
  extends Omit<RequestInit, 'signal'> {
  /** The errors that the server may answer with. Any other failure is `System.Unexpected`. */
  readonly errors?: S;
  /** Checks the body of a successful response. Without it, the value is `unknown`. */
  readonly data?: BodyCheck<T>;
  /** Stops the request when aborted, with `System.Timeout` or `System.Cancelled`. */
  readonly signal?: Signal;
  /** Used instead of the global `fetch`, for example the one a framework gives to its loaders. */
  readonly fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

type FetchError<S, Signal> =
  | ([S] extends [undefined] ? UnexpectedError : ReceivedError<S>)
  | ([Signal] extends [undefined] ? never : CancelledError | TimeoutError);

/**
 * Calls `fetch`, and returns the checked body or a typed error. Never rejects.
 *
 * A lost connection, a body that is not JSON and a body that fails the `data`
 * check are all `System.Unexpected`, with the HTTP status in `data.status` if
 * there was a response.
 *
 * @example
 * ```ts
 * const user = await fetchResult(`/api/users/${id}`, {
 *   errors: UserErrors,
 *   data: UserSchema,
 *   signal: AbortSignal.timeout(5_000),
 * });
 * // Result<User, User.NotFound | System.Unexpected | System.Timeout | …>
 * ```
 */
export function fetchResult<
  T = unknown,
  const S extends ReceivableSource | readonly ReceivableSource[] | undefined = undefined,
  Signal extends AbortSignal | undefined = undefined,
>(
  input: string | URL | Request,
  options?: FetchResultOptions<T, S, Signal>,
): Promise<Result<T, FetchError<S, Signal>>>;
export async function fetchResult(
  input: string | URL | Request,
  options: FetchResultOptions<
    unknown,
    ReceivableSource | readonly ReceivableSource[] | undefined,
    AbortSignal | undefined
  > = {},
): Promise<unknown> {
  const { errors = [], data, signal, fetch: send = fetch, ...init } = options;

  const result = await attemptAsync(async () => {
    const response = await send(input, signal ? { ...init, signal } : init);
    if (!response.ok) return err(await fromErrorResponse(response, errors));
    return await readBody(response, data);
  }, { signal });

  return isErr(result) ? result : result.value;
}

async function readBody(
  response: Response,
  check: BodyCheck<unknown> | undefined,
): Promise<Result<unknown, UnexpectedError>> {
  const { status } = response;
  const unexpected = (message: string, cause: unknown, detail?: unknown): Result<never, UnexpectedError> =>
    err(SystemErrors.Unexpected({ message, status, detail }).withCause(cause) as UnexpectedError);

  let text: string;
  try {
    text = await response.text();
  } catch (cause) {
    return unexpected('The connection was lost before all of the response arrived', cause);
  }

  let body: unknown;
  try {
    // A 204 has no body
    body = text === '' ? undefined : JSON.parse(text);
  } catch {
    return unexpected('The response is not JSON', shorten(text));
  }

  if (!check) return ok(body);
  const mismatch = 'The response is not what was expected';
  try {
    // Before the function case: some libraries' schemas are callable
    if ('~standard' in check) {
      const checked = await check['~standard'].validate(body);
      return checked.issues ? unexpected(mismatch, body, checked.issues) : ok(checked.value);
    }
    return check(body) ? ok(body) : unexpected(mismatch, body);
  } catch (cause) {
    // A guard that reads `value.id` throws if there is no body
    return unexpected(mismatch, cause);
  }
}
