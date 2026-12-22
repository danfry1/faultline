import type { AppError } from './error';
import { wrapAsUnexpected } from './from-unknown';
import { safeGet } from './redaction';
import { err, ok } from './result';
import type { Result } from './result';
import { abortError } from './system-errors';
import type { CancelledError, TimeoutError, UnexpectedError } from './system-errors';
import { isOneOf } from './typed-promise';
import type { ErrorSource, InferErrors } from './typed-promise';

export interface AttemptOptions<
  M extends AppError | undefined = undefined,
  E extends ErrorSource | undefined = undefined,
> {
  /** Your errors that the function throws. They are kept as they are. */
  readonly errors?: E;
  /**
   * Turns anything else that was thrown into one of your errors. Return `undefined` for
   * anything you don't recognize, and it becomes `System.Unexpected`.
   *
   * What was thrown is attached as the cause, unless the error already has one.
   */
  readonly mapUnknown?: (thrown: unknown) => M;
}

export interface AttemptAsyncOptions<
  M extends AppError | undefined = undefined,
  S extends AbortSignal | undefined = undefined,
  E extends ErrorSource | undefined = undefined,
> extends AttemptOptions<M, E> {
  /** Stops waiting when aborted, with `System.Timeout` or `System.Cancelled`. */
  readonly signal?: S;
}

/** The mapped error, plus `System.Unexpected` if the mapper may decline (or there is none). */
type Mapped<M> = Exclude<M, undefined> | (undefined extends M ? UnexpectedError : never);

/** The errors named in `errors`. */
type Kept<E> = E extends ErrorSource ? Extract<InferErrors<E>, AppError> : never;

/** Aborting is only a possible outcome when a signal is passed. */
type Aborted<S> = [S] extends [undefined] ? never : CancelledError | TimeoutError;

/** `attempt` cannot catch a rejection: an async function belongs in `attemptAsync`. */
type NotPromise<T> = 0 extends 1 & T
  ? unknown
  : T extends PromiseLike<unknown>
    ? { readonly 'this function is async: use attemptAsync': never }
    : unknown;

function toError(
  thrown: unknown,
  { errors, mapUnknown }: AttemptOptions<AppError | undefined, ErrorSource | undefined>,
): AppError {
  if (errors && isOneOf(thrown, errors)) return thrown;

  const mapped = mapUnknown?.(thrown);
  if (!mapped) return wrapAsUnexpected(thrown);

  // Keep the original reachable, so `() => Errors.Failed()` does not discard what went wrong
  const keep = mapped === thrown || mapped.cause !== undefined || thrown === undefined || thrown === null;
  return keep ? mapped : mapped.withCause(thrown);
}

/**
 * Runs a synchronous function and captures what it throws as a typed error.
 *
 * @example
 * ```ts
 * const parsed = attempt(() => JSON.parse(input) as unknown);
 * // Result<unknown, System.Unexpected>
 *
 * const config = attempt(() => JSON.parse(input) as Config, {
 *   mapUnknown: () => ConfigErrors.Invalid({ path }),
 * });
 * // Result<Config, Config.Invalid>
 * ```
 */
export function attempt<
  T,
  M extends AppError | undefined = undefined,
  const E extends ErrorSource | undefined = undefined,
>(
  fn: () => T & NotPromise<T>,
  options?: AttemptOptions<M, E>,
): Result<T, Kept<E> | Mapped<M>>;
export function attempt(
  fn: () => unknown,
  options: AttemptOptions<AppError | undefined, ErrorSource | undefined> = {},
): Result<unknown, AppError> {
  try {
    return ok(fn());
  } catch (thrown) {
    return err(toError(thrown, options));
  }
}

/**
 * Runs an async function and captures what it throws or rejects with as a typed error.
 *
 * An error of yours becomes `System.Unexpected` as well, unless `errors` names it.
 *
 * Pass a `signal` to stop waiting when it aborts. The result is then
 * `System.Timeout` if the signal came from `AbortSignal.timeout()`, otherwise
 * `System.Cancelled`. Work is not started if the signal is already aborted.
 *
 * Aborting stops the *wait*, not the work: hand the signal to whatever does the
 * work (`fetch(url, { signal })`), or a "cancelled" call can still commit its write.
 *
 * @example
 * ```ts
 * const user = await attemptAsync(() => getUser(id), { errors: UserErrors });
 * // Result<User, User.NotFound | System.Unexpected>
 *
 * const user = await attemptAsync(
 *   (signal) => fetch(url, { signal }).then((res) => res.json() as Promise<User>),
 *   { signal: AbortSignal.timeout(5_000) },
 * );
 * // Result<User, System.Unexpected | System.Cancelled | System.Timeout>
 * ```
 */
export function attemptAsync<
  T,
  M extends AppError | undefined = undefined,
  S extends AbortSignal | undefined = undefined,
  const E extends ErrorSource | undefined = undefined,
>(
  fn: (signal: S) => PromiseLike<T>,
  options?: AttemptAsyncOptions<M, S, E>,
): Promise<Result<T, Kept<E> | Mapped<M> | Aborted<S>>>;
export async function attemptAsync(
  fn: (signal: AbortSignal | undefined) => PromiseLike<unknown>,
  options: AttemptAsyncOptions<AppError | undefined, AbortSignal | undefined, ErrorSource | undefined> = {},
): Promise<Result<unknown, AppError>> {
  const { signal } = options;

  try {
    return ok(await untilAborted(signal, () => fn(signal)));
  } catch (thrown) {
    return err(causedByAbort(signal, thrown) ? abortError(signal?.reason) : toError(thrown, options));
  }
}

/** @internal Rejects with the signal's reason when it aborts first. Does not start if it already has. */
export async function untilAborted<T>(signal: AbortSignal | undefined, work: () => PromiseLike<T>): Promise<T> {
  if (!signal) return await work();
  if (signal.aborted) throw signal.reason;

  let stopListening = (): void => {};
  const aborted = new Promise<never>((_, reject) => {
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    stopListening = () => signal.removeEventListener('abort', onAbort);
  });
  // Never awaited if `work` throws synchronously after aborting
  aborted.catch(() => {});

  try {
    return await Promise.race([work(), aborted]);
  } finally {
    stopListening();
  }
}

/** @internal */
export function causedByAbort(signal: AbortSignal | undefined, thrown: unknown): boolean {
  if (!signal?.aborted) return false;
  if (thrown === signal.reason) return true;

  // Some APIs reject with their own AbortError instead of the reason.
  // Checked by name because DOMException is not defined in every runtime.
  return (
    typeof thrown === 'object' && thrown !== null && safeGet(thrown, 'name') === 'AbortError'
  );
}
