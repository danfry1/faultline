import type { AppError } from './error';
import { fromProblemDetails, readField, toProblemDetails } from './problem-details';
import type {
  ProblemDetails,
  ProblemDetailsOptions,
  ReceivableSource,
  ReceivedError,
  RequireStatus,
} from './problem-details';
import { err, isErr, ok } from './result';
import type { AnyResult, Result, ResultError, ResultValue } from './result';
import type { CombinedAppError } from './system-errors';

/** Only a type: the errors a `ClientResult` can hold. The value itself never has it. */
declare const SentErrors: unique symbol;

/** A `Result` as a plain object, with only what a client may see. Made by `toClientResult`. */
export type ClientResult<T, E = unknown> = (
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: ProblemDetails }
) & { readonly [SentErrors]?: E };

/** The tags in `E` whose codes a client sees. 5xx errors are hidden unless they have `expose`. */
type VisibleTags<E> = unknown extends E
  ? never
  : E extends CombinedAppError<infer Member>
    ? VisibleTags<Member>
    : E extends { readonly _tag: infer Tag; readonly status?: infer Status extends number }
      ? `${Status}` extends `4${string}` ? Tag : never
      : never;

/** Rejects sources that leave out an error the server can send. */
type ListsEvery<E, S> = [Exclude<VisibleTags<E>, ReceivedError<S>['_tag']>] extends [never]
  ? unknown
  : { readonly 'add the definition of': Exclude<VisibleTags<E>, ReceivedError<S>['_tag']> };

/**
 * Converts a `Result` into a plain object that is safe to send to a client, where
 * there is no `Response` to carry the status: a server action, an RPC call or a message.
 *
 * The error is sent as `toProblemDetails` describes it, so the same is hidden. The value
 * is sent as it is. Read it with `fromClientResult`.
 *
 * `serializeResult` includes everything about the error: it is for logs and trusted services.
 *
 * @example
 * ```ts
 * 'use server';
 * export async function signUp(form: FormData) {
 *   return toClientResult(await createUser(form));
 * }
 * ```
 */
export function toClientResult<R extends AnyResult>(
  result: R & RequireStatus<ResultError<R>>,
  options?: ProblemDetailsOptions,
): ClientResult<ResultValue<R>, ResultError<R>>;
export function toClientResult(
  result: Result<unknown, AppError>,
  options?: ProblemDetailsOptions,
): ClientResult<unknown> {
  return isErr(result)
    ? { ok: false, problem: toProblemDetails<unknown>(result.error, options) }
    : { ok: true, value: result.value };
}

/**
 * Restores the `Result` from an object made by `toClientResult`.
 *
 * Errors are restored and checked as in `fromProblemDetails`. The definitions have to
 * include every 4xx error that the server can send, or it does not compile. The value is
 * not checked: its type is the one the server gave it.
 *
 * Anything else becomes `System.Unexpected`. Never throws.
 *
 * @example
 * ```ts
 * const result = fromClientResult(await signUp(form), SignupErrors);
 * // Result<User, Signup.EmailTaken | System.Unexpected | …>
 * ```
 */
export function fromClientResult<
  T,
  E,
  const S extends ReceivableSource | readonly ReceivableSource[],
>(sent: ClientResult<T, E>, sources: S & ListsEvery<E, S>): Result<T, ReceivedError<S>>;
export function fromClientResult(sent: unknown, sources: ReceivableSource): unknown {
  return readField(sent, 'ok') === true
    ? ok(readField(sent, 'value'))
    : err(fromProblemDetails(readField(sent, 'problem') ?? sent, sources));
}
