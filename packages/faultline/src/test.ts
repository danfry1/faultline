/**
 * Test helpers that work with any test runner.
 *
 * ```ts
 * import { expectErrTag, expectOk, expectThrown } from 'faultline/test';
 *
 * const user = expectOk(getUser('1'));
 * const notFound = expectErrTag(getUser('missing'), 'User.NotFound');
 * const thrown = await expectThrown(() => loadUser('missing'), UserErrors.NotFound);
 * ```
 */

import type { Infer, ErrorOutput } from './define-error';
import type { AppError } from './error';
import { getFactoryMeta, getGroupMeta, isAppError } from './error';
import type { AnyResult, ResultError, ResultValue, TagsOf } from './result';
import { isErrorTag } from './typed-promise';

const MAX_PREVIEW = 500;

function preview(value: unknown): string {
  let text: string | undefined;
  try {
    text = JSON.stringify(value, null, 2);
  } catch {
    // Circular, or has a BigInt
  }
  // Not every value has JSON: `undefined` and functions do not
  text ??= String(value);
  return text.length > MAX_PREVIEW ? `${text.slice(0, MAX_PREVIEW)}…` : text;
}

function describe(thrown: unknown): string {
  const definition = getFactoryMeta(thrown);
  if (definition) return `the definition of ${definition.tag}, which was not called`;
  if (!isAppError(thrown)) return thrown instanceof Error ? String(thrown) : preview(thrown);
  const { data } = thrown.toJSON();
  return [
    `${thrown._tag}: ${thrown.message}`,
    ...(data === undefined ? [] : [`  data: ${preview(data).replaceAll('\n', '\n  ')}`]),
  ].join('\n');
}

const nameOf = (source: unknown): string => {
  const group = getGroupMeta(source);
  return group ? `one of ${group.tags.join(', ')}` : (getFactoryMeta(source)?.tag ?? 'an error');
};

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
  value !== null && typeof value === 'object' && 'then' in value && typeof value.then === 'function';

/** Has what came instead as its cause, so that the runner shows where that was created. */
const failure = (message: string, cause?: unknown): Error =>
  new Error(message, cause === undefined ? undefined : { cause });

/** Returns the value of an ok Result, or throws an error that describes the failure. */
export function expectOk<R extends AnyResult>(result: R): ResultValue<R> {
  if (result._type === 'ok') return result.value;
  throw failure(`Expected ok, but got ${describe(result.error)}`, result.error);
}

/** Returns the error of a failed Result, or throws an error that shows the value. */
export function expectErr<R extends AnyResult>(result: R): ResultError<R> {
  if (result._type === 'err') return result.error;
  throw failure(`Expected an error, but got ok: ${preview(result.value)}`);
}

/** Returns the error of a failed Result if it has this tag, and otherwise throws. */
export function expectErrTag<R extends AnyResult, const Tag extends TagsOf<ResultError<R>>>(
  result: R,
  tag: Tag,
): Extract<ResultError<R>, { _tag: Tag }> {
  if (result._type === 'ok') throw failure(`Expected ${tag}, but got ok: ${preview(result.value)}`);
  const error: AppError = result.error;
  if (error._tag !== tag) throw failure(`Expected ${tag}, but got ${describe(error)}`, error);
  // The tag was just compared
  return error as Extract<ResultError<R>, { _tag: Tag }>;
}

type Thrown<T, E> = [T] extends [never] ? E : T extends PromiseLike<unknown> ? Promise<E> : E;

/**
 * Runs a function that should throw or reject with one of these errors, and
 * returns the error. Await it if the function is async.
 *
 * @example
 * ```ts
 * const error = await expectThrown(() => loadUser('missing'), UserErrors.NotFound);
 * expect(error.data.userId).toBe('missing');
 * ```
 */
export function expectThrown<T, F extends { readonly [ErrorOutput]: AppError }>(
  run: () => T,
  source: F,
): Thrown<T, Infer<F>>;
export function expectThrown(run: () => unknown, source: { readonly [ErrorOutput]: AppError }): unknown {
  const check = (thrown: unknown): AppError => {
    if (isErrorTag(thrown, source)) return thrown;
    throw failure(`Expected ${nameOf(source)}, but got ${describe(thrown)}`, thrown);
  };
  const returned = (value: unknown): never => {
    throw failure(`Expected ${nameOf(source)}, but nothing was thrown. Returned: ${preview(value)}`);
  };

  let value: unknown;
  try {
    value = run();
  } catch (thrown) {
    return check(thrown);
  }
  return isPromiseLike(value) ? Promise.resolve(value).then(returned, check) : returned(value);
}
