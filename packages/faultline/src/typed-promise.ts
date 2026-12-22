import type { AppError } from './error';
import { isAppError, getGroupMeta, getFactoryMeta } from './error';
import { wrapAsUnexpected } from './from-unknown';
import type { Infer } from './define-error';
import { ErrorOutput } from './define-error';
import type { NotResult } from './result';
import type { UnexpectedError } from './system-errors';

/**
 * A promise that says what it rejects with. At runtime it is an ordinary promise.
 *
 * `throws` returns one. Name the type yourself in interfaces and declarations,
 * where there is no function body to infer from.
 *
 * ```ts
 * interface UserStore {
 *   find(id: string): TypedPromise<User, Infer<typeof UserErrors.NotFound>>;
 * }
 * ```
 */
export interface TypedPromise<T, E extends AppError = never>
  extends Promise<T> {
  // Without a rejection handler the same errors still come out
  then<TResult = T>(
    onfulfilled?: ((value: T) => TResult | PromiseLike<TResult>) | null,
  ): TypedPromise<TResult, E>;
  then<TResult1 = T, TResult2 = never>(
    onfulfilled: ((value: T) => TResult1 | PromiseLike<TResult1>) | null | undefined,
    onrejected:
      | ((reason: E | Error) => TResult2 | PromiseLike<TResult2>)
      | null
      | undefined,
  ): Promise<TResult1 | TResult2>;

  catch<TResult = never>(
    onrejected?:
      | ((reason: E | Error) => TResult | PromiseLike<TResult>)
      | null,
  ): Promise<T | TResult>;

  finally(onfinally?: (() => void) | null): TypedPromise<T, E>;
}

/**
 * Groups you want to narrow against in a catch block.
 *
 * Accepts error factories, error groups, or arrays of either.
 */
type ErrorSource =
  | { readonly [ErrorOutput]: unknown }
  | readonly { readonly [ErrorOutput]: unknown }[];

/**
 * Extracts the AppError union from one or more error sources.
 */
type InferErrors<T extends ErrorSource> = T extends readonly (infer Item)[]
  ? Item extends { readonly [ErrorOutput]: infer O }
    ? O
    : never
  : T extends { readonly [ErrorOutput]: infer O }
    ? O
    : never;

const tagCache = new WeakMap<object, ReadonlySet<string>>();

function getTagsForSource(source: object): ReadonlySet<string> {
  const cached = tagCache.get(source);
  if (cached) return cached;

  const tags = new Set<string>();
  const groupMeta = getGroupMeta(source);
  if (groupMeta) {
    for (const tag of groupMeta.tags) tags.add(tag);
  } else {
    const factoryMeta = getFactoryMeta(source);
    if (factoryMeta) tags.add(factoryMeta.tag);
  }

  tagCache.set(source, tags);
  return tags;
}

/**
 * Narrows an unknown caught value against your defined error types.
 *
 * Use this in catch blocks to get typed errors without adopting Result.
 *
 * ```ts
 * try {
 *   await getUser('123')
 *   await processPayment(order)
 * } catch (e) {
 *   const error = narrowError(e, [UserErrors, PaymentErrors])
 *   //    ^? Infer<typeof UserErrors> | Infer<typeof PaymentErrors> | UnexpectedError
 *
 *   if (error._tag === 'User.NotFound') {
 *     error.data.userId  // fully typed
 *   }
 * }
 * ```
 *
 * If the caught value is already an AppError whose `_tag` matches one of the
 * provided groups, it is returned with its specific type. Otherwise it is
 * wrapped as a `System.Unexpected` error with the original as cause.
 */
export function narrowError<S extends ErrorSource, T = unknown>(
  thrown: T & NotResult<T>,
  sources: S,
): InferErrors<S> | UnexpectedError {
  const validTags = new Set<string>();
  const sourceArray = Array.isArray(sources) ? sources : [sources];

  for (const source of sourceArray) {
    for (const tag of getTagsForSource(source as object)) {
      validTags.add(tag);
    }
  }

  if (isAppError(thrown) && validTags.has(thrown._tag)) {
    // Type narrowing: runtime _tag check against validTags confirms thrown matches InferErrors<S>
    return thrown as InferErrors<S>;
  }

  return wrapAsUnexpected(thrown);
}

/**
 * Type guard: narrows an unknown value to a specific error type.
 *
 * Three forms:
 *
 * **With a factory** (recommended) — gives you full data typing:
 * ```ts
 * if (isErrorTag(e, UserErrors.NotFound)) {
 *   e.data.userId  // fully typed as { userId: string }
 * }
 * ```
 *
 * **With a group** — matches any of its errors: `isErrorTag(e, UserErrors)`.
 *
 * Also accepts a string tag (data remains `unknown`):
 * ```ts
 * if (isErrorTag(e, 'User.NotFound')) {
 *   e._tag  // 'User.NotFound'
 * }
 * ```
 */
export function isErrorTag<F extends { readonly [ErrorOutput]: AppError }>(
  value: unknown,
  factory: F,
): value is Infer<F>;
export function isErrorTag<Tag extends string>(
  value: unknown,
  tag: Tag,
): value is AppError<Tag, string, unknown>;
export function isErrorTag(
  value: unknown,
  tagOrFactory: string | { readonly [ErrorOutput]: unknown },
): boolean {
  if (!isAppError(value)) return false;

  if (typeof tagOrFactory === 'string') {
    return value._tag === tagOrFactory;
  }

  return getTagsForSource(tagOrFactory).has(value._tag);
}

/**
 * Declares which errors an async function throws. Arguments and return type are inferred.
 *
 * Callers get them typed in `.catch()`, and the ESLint rules use them: `throw-type-mismatch`
 * checks the body against the list, `uncovered-catch` checks the callers. At runtime
 * it returns the function unchanged.
 *
 * (An async function cannot be annotated directly: TypeScript only accepts `Promise` there.)
 *
 * @example
 * ```ts
 * const getUser = throws([UserErrors.NotFound], async (id: string) => {
 *   const user = await db.find(id);
 *   if (!user) throw UserErrors.NotFound({ userId: id });
 *   return user;
 * });
 * // (id: string) => TypedPromise<User, User.NotFound>
 * ```
 */
export function throws<const S extends ErrorSource, Args extends unknown[], T>(
  _errors: S,
  fn: (...args: Args) => Promise<T>,
): (...args: Args) => TypedPromise<T, Extract<InferErrors<S>, AppError>> {
  // Only the type changes: a TypedPromise is an ordinary promise
  return fn as (...args: Args) => TypedPromise<T, Extract<InferErrors<S>, AppError>>;
}
