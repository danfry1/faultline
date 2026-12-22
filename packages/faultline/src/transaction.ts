import type { AppError } from './error';
import { safeGet } from './redaction';
import type { ResultErr } from './result';

// Loose on purpose, so that un-annotated unions of ok and err are inferred as they are
type ResultLike = { readonly _type: 'ok' } | { readonly _type: 'err' };

/**
 * A Result that went through `settle`. Returned by `transaction` as the plain Result.
 * The key is never set; it is what the compiler says is missing without `settle`.
 */
export interface Settled<R> {
  readonly 'return settle(result)': R;
}

/** Applied to each member, so callbacks that settle in several places infer a union. */
type Unsettled<S> = S extends Settled<infer R> ? R : never;

/** Passes an ok on, and throws the error of an err so that the database rolls back. */
export interface Settle {
  <R extends ResultLike>(result: Promise<R>): Promise<Settled<R>>;
  <R extends ResultLike>(result: R): Settled<R>;
}

/**
 * Runs a database transaction that rolls back when its work returns an err.
 *
 * Databases roll back when the callback throws. A returned err is not a throw,
 * so on its own it would commit whatever was written before it.
 *
 * Call your database library as usual and return `settle(result)` from its
 * callback; without `settle` it does not compile. The library must roll back
 * and rethrow when the callback throws, as is customary. Exceptions, including
 * a failed commit, propagate.
 *
 * @example
 * ```ts
 * const placeOrder = (cart: Cart) =>
 *   transaction((settle) =>
 *     db.transaction((tx) =>
 *       settle(gen(async function* () {
 *         const order = yield* await createOrder(tx, cart);
 *         yield* await takeStock(tx, cart); // OutOfStock undoes createOrder
 *         return order;
 *       })),
 *     ),
 *   );
 * // Promise<Result<Order, Order.Invalid | Stock.OutOfStock>>
 * ```
 */
export function transaction<S extends Settled<unknown>>(
  run: (settle: Settle) => PromiseLike<S>,
): Promise<Unsettled<S>>;
export function transaction<S extends Settled<unknown>>(run: (settle: Settle) => S): Unsettled<S>;
export function transaction(run: (settle: Settle) => unknown): unknown {
  // The err of the latest attempt: some libraries run the callback again on a conflict
  let failed: ResultErr<never, AppError> | undefined;

  const check = (result: ResultLike): unknown => {
    failed = result._type === 'err' ? (result as ResultErr<never, AppError>) : undefined;
    if (failed) throw failed.error;
    return result;
  };
  const settle = (result: ResultLike | PromiseLike<ResultLike>): unknown =>
    isPromise(result) ? result.then(check) : check(result);

  const recover = (thrown: unknown): unknown => {
    if (failed && isCausedBy(thrown, failed.error)) return failed;
    throw thrown;
  };

  try {
    // Settled is type-only; at runtime settle returns the Result itself
    const outcome = run(settle as Settle);
    return isPromise(outcome)
      ? Promise.resolve(outcome).then((result) => failed ?? result, recover)
      : (failed ?? outcome);
  } catch (thrown) {
    return recover(thrown);
  }
}

function isPromise<T>(value: T | PromiseLike<T>): value is PromiseLike<T> {
  return typeof (value as { then?: unknown } | null | undefined)?.then === 'function';
}

/** Whether `thrown` is the error, or wraps it: some libraries add their own error around it. */
function isCausedBy(thrown: unknown, error: unknown): boolean {
  let current = thrown;
  for (let depth = 0; depth < 10; depth++) {
    if (current === error) return true;
    if (current === null || typeof current !== 'object') return false;
    current = safeGet(current, 'cause');
  }
  return false;
}
