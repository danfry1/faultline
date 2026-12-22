import type { AppError } from './error';
import { ok } from './result';
import type { AnyResult, Result, ResultErr, ResultError, ResultValue } from './result';

/** What `yield*` passes to `gen`: the err that stops it. */
// oxlint-ignore-next-line typescript/no-explicit-any -- `any` required in constraint for inference
type Yielded = ResultErr<never, any>;

type IsAny<T> = 0 extends 1 & T ? true : false;

/** A generator may return a plain value or a Result; a Result is not nested. */
type GenValue<R> = IsAny<R> extends true ? R : Exclude<R, AnyResult> | ResultValue<Extract<R, AnyResult>>;
type GenError<Y, R> =
  | ResultError<Y>
  | (IsAny<R> extends true ? never : ResultError<Extract<R, AnyResult>>);
type GenResult<Y, R> = Result<GenValue<R>, GenError<Y, R>>;

function isResult(value: unknown): value is AnyResult {
  const type = (value as { _type?: unknown } | null | undefined)?._type;
  return (type === 'ok' || type === 'err') && typeof (value as AnyResult).unwrapOr === 'function';
}

const toResult = (value: unknown): AnyResult => (isResult(value) ? value : ok(value));

/**
 * Runs steps that return Results as straight-line code. `yield*` unwraps an ok
 * value; on an err, the generator stops and `gen` returns that err. The errors
 * of every step are inferred as a union.
 *
 * Use an async generator for async steps, with `yield* await`. `finally` blocks
 * and `using` declarations run when a step fails.
 *
 * Exceptions are not caught: a throw inside the generator is a bug, or a call
 * that belongs in `attempt`.
 *
 * @example
 * ```ts
 * const checkout = (userId: string) =>
 *   gen(async function* () {
 *     const user = yield* await findUser(userId);
 *     const charge = yield* await chargeCard(user);
 *     if (charge.amount === 0) return err(OrderErrors.Empty());
 *     return { user, charge };
 *   });
 * // Promise<Result<{ user, charge }, User.NotFound | Payment.Declined | Order.Empty>>
 * ```
 */
export function gen<Y extends Yielded, R>(
  body: () => AsyncGenerator<Y, R, unknown>,
): Promise<GenResult<Y, R>>;
export function gen<Y extends Yielded, R>(
  body: () => Generator<Y, R, unknown>,
): GenResult<Y, R>;
// Never matches. A generator that yields a whole Result is reported against the last overload,
// which would otherwise explain an async one as "this is not a sync generator".
export function gen<G extends Generator<unknown, unknown, unknown> | AsyncGenerator<unknown, unknown, unknown>>(
  body: () => G & { readonly 'write yield* instead of yield': never },
): never;
export function gen(
  body: () => Generator<Yielded, unknown> | AsyncGenerator<Yielded, unknown>,
): AnyResult | Promise<AnyResult> {
  const steps = body();
  return Symbol.asyncIterator in steps ? runAsync(steps) : runSync(steps);
}

// The first yield is always an err. return() then runs the generator's finally blocks.
// It is repeated because a step that fails inside `finally` pauses the cleanup again.
function runSync(steps: Generator<Yielded, unknown>): AnyResult {
  const step = steps.next();
  if (step.done) return toResult(step.value);
  while (!steps.return(undefined).done);
  return step.value as Result<never, AppError>;
}

async function runAsync(steps: AsyncGenerator<Yielded, unknown>): Promise<AnyResult> {
  const step = await steps.next();
  if (step.done) return toResult(step.value);
  while (!(await steps.return(undefined)).done);
  return step.value as Result<never, AppError>;
}
