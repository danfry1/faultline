import { causedByAbort, untilAborted } from './attempt';
import type { ErrorOutput } from './define-error';
import { getFactoryMeta } from './error';
import type { AppError } from './error';
import { err, isErr } from './result';
import type { AnyResult, Result, ResultError, ResultValue } from './result';
import { abortError } from './system-errors';
import type { CancelledError, TimeoutError } from './system-errors';
import { isOneOf } from './typed-promise';
import type { ErrorSource, InferErrors } from './typed-promise';

type Predicate<E> = (error: E) => boolean;

/** The errors that are retried: those named in `on`, or any if a function decides. */
type Retried<E extends AppError, On> = On extends ErrorSource
  ? string extends E['_tag']
    ? Extract<InferErrors<On>, AppError>
    : Extract<E, { readonly _tag: Extract<InferErrors<On>, AppError>['_tag'] }>
  : E;

export interface RetryOptions<E extends AppError, On, S extends AbortSignal | undefined> {
  /** The errors that may go away by themselves, or a function that recognizes them. Any other is returned at once. */
  readonly on: On;
  /** How often to run the function at most, counting the first time. 3 by default. */
  readonly attempts?: number;
  /**
   * Milliseconds to wait before the next attempt. By default about 200, then twice as long
   * each time up to about 10 seconds.
   */
  readonly delay?: number | ((error: Retried<E, On>, attempt: number) => number);
  /** Stops waiting when aborted, with `System.Timeout` or `System.Cancelled`. It covers all attempts together. */
  readonly signal?: S;
}

type Aborted<S> = [S] extends [undefined] ? never : CancelledError | TimeoutError;

/** Waiting for an error that never comes is a mistake. The tags of a wide `AppError` are not known. */
type CheckSource<Source, Tag extends string> = string extends Tag
  ? unknown
  : Source extends { readonly [ErrorOutput]: { readonly _tag: infer Named } }
    ? [Extract<Named, Tag>] extends [never]
      ? { readonly 'the function does not fail with this error': never }
      : unknown
    : unknown;

type CheckOn<On, E extends AppError> = On extends readonly unknown[]
  ? { readonly [K in keyof On]: CheckSource<On[K], E['_tag']> }
  : CheckSource<On, E['_tag']>;

/**
 * Runs a function that returns a `Result` again when it fails with one of the errors in `on`.
 * Returns the first success, the first error that is not in `on`, or the last error.
 *
 * The function has to be safe to run twice: a request that timed out may still have done its work.
 * What it throws is not retried.
 *
 * @example
 * ```ts
 * const rates = await retry(() => loadRates('EUR'), { on: [RateErrors.Unavailable] });
 * // the same type that loadRates returns
 *
 * const user = await retry((signal) => fetchResult(url, { errors: UserErrors, signal }), {
 *   on: UserErrors.Busy,
 *   delay: (error) => error.data.retryAfter * 1_000,
 *   signal: AbortSignal.timeout(10_000),
 * });
 * ```
 */
export function retry<
  R extends AnyResult,
  const On extends ErrorSource | Predicate<ResultError<R>>,
  S extends AbortSignal | undefined = undefined,
>(
  fn: (signal: S) => R | PromiseLike<R>,
  options: RetryOptions<ResultError<R>, On, S> & { readonly on: CheckOn<On, ResultError<R>> },
): Promise<Result<ResultValue<R>, ResultError<R> | Aborted<S>>>;
export async function retry(
  fn: (signal: AbortSignal | undefined) => AnyResult | PromiseLike<AnyResult>,
  { on, attempts = 3, delay = backoff, signal }: RetryOptions<AppError, ErrorSource | Predicate<AppError>, AbortSignal | undefined>,
): Promise<AnyResult> {
  // A factory is a function too
  const isTemporary =
    typeof on === 'function' && !getFactoryMeta(on)
      ? (on as Predicate<AppError>)
      : (error: AppError) => isOneOf(error, on as ErrorSource);

  try {
    for (let attempt = 1; ; attempt++) {
      const result = await untilAborted(signal, async () => fn(signal));
      // Written so that an `attempts` of NaN ends too
      if (!isErr(result) || !(attempt < attempts) || !isTemporary(result.error)) return result;

      const { error } = result;
      const wait = typeof delay === 'function' ? delay(error, attempt) : delay;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await untilAborted(signal, () => new Promise((resolve) => (timer = setTimeout(resolve, wait))));
      } finally {
        clearTimeout(timer);
      }
    }
  } catch (thrown) {
    if (causedByAbort(signal, thrown)) return err(abortError(signal?.reason));
    throw thrown;
  }
}

/** Varies by a quarter either way, so that clients that failed together do not return together. */
function backoff(_error: AppError, attempt: number): number {
  return Math.min(200 * 2 ** (attempt - 1), 10_000) * (0.75 + Math.random() / 2);
}
