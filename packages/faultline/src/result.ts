import type { AppError, ContextFrame, SerializedAppError } from './error';
import { combinedError } from './system-errors';
import { SystemErrors } from './system-errors';
import type { CombinedAppError } from './system-errors';

export type TagsOf<E extends AppError> = E['_tag'];

export type ExhaustiveMatchHandlers<T, E extends AppError, R> = {
  readonly ok: (value: T) => R;
} & {
  readonly [K in TagsOf<E>]: (error: Extract<E, { _tag: K }>) => R;
} & WildcardIfOpen<E, R>;

/** A plain `AppError` can have any tag, so naming tags can never be exhaustive. */
type WildcardIfOpen<E extends AppError, R> = string extends TagsOf<E>
  ? { readonly _: (error: E) => R }
  : unknown;

type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never;

/**
 * E without the error a `catchTag` call handled. Only one member can be handled per call, so a
 * tag that may be one of several removes nothing.
 */
type WithoutTag<E extends AppError, Tag extends string> = true extends IsUnion<Tag>
  ? E
  : Exclude<E, { _tag: Tag }>;

export type PartialMatchHandlers<T, E extends AppError, R> = {
  readonly ok: (value: T) => R;
  readonly _: (error: E) => R;
} & Partial<{
  readonly [K in TagsOf<E>]: (error: Extract<E, { _tag: K }>) => R;
}>;

export type MatchHandlers<T, E extends AppError, R> =
  | ExhaustiveMatchHandlers<T, E, R>
  | PartialMatchHandlers<T, E, R>;

// oxlint-ignore -- typescript/no-explicit-any: `any` required in constraint and `infer` positions
export type AnyResult = Result<any, any>;

// `match` tries a shared return type R first, so handlers get contextual typing from where the
// result is used. When handlers return different types it falls back to the union of them.
type HandlerReturn<H> = {
  [K in keyof H]: H[K] extends (...args: never[]) => infer R ? R : never;
}[keyof H];

export interface WildcardHandlers<T, E, A, B> {
  readonly ok: (value: T) => A;
  readonly _: (error: E) => B;
}

/**
 * Gives handlers their parameter types without requiring any tag, so that a mistake is reported
 * by `CheckHandlers`, which can name it.
 */
type SomeHandlers<T, E extends AppError> = {
  readonly ok: (value: T) => unknown;
  readonly _?: (error: E) => unknown;
} & {
  readonly [K in TagsOf<E>]?: (error: Extract<E, { _tag: K }>) => unknown;
};

/**
 * Rejects misspelled tags, then missing ones. A misspelled tag is not reported as missing too.
 *
 * Before the compiler knows the parameters of the handlers, it tries H as `SomeHandlers`. That has
 * to pass, or its message is about that attempt instead of what was written.
 */
type CheckHandlers<H, T, E extends AppError> = [SomeHandlers<T, E>] extends [H]
  ? unknown
  : [UnknownTags<H, E>] extends [never]
    ? '_' extends RequiredKeys<H>
      ? unknown
      : [MissingTags<H, E>] extends [never]
        ? unknown
        : { readonly 'add a handler for': MissingTags<H, E> }
    : { readonly [K in UnknownTags<H, E>]: { readonly 'not an error of this result, which has': TagsOf<E> } };

type UnknownTags<H, E extends AppError> = Exclude<keyof H, 'ok' | '_' | TagsOf<E>>;
type MissingTags<H, E extends AppError> = string extends TagsOf<E> ? '_' : Exclude<TagsOf<E>, RequiredKeys<H>>;

/** An optional handler may be absent, so it does not count. */
type RequiredKeys<H> = { [K in keyof H]-?: undefined extends H[K] ? never : K }[keyof H];

// T comes from the ok members of the union and E from the err members. The other variant's type
// argument is used only when there is no such member. Both cases are common:
// - After `if (isErr(user)) return user`, a function returns `ResultErr<User, E> | ResultOk<Order>`.
//   Its value is Order; the User of the failed step must not leak in.
// - A variable declared `Result<T, E>` and assigned `ok(…)` is narrowed to `ResultOk<T, E>`.
//   Its error is still E.
/**
 * The parameter type of a function that takes an error: `Param`, unless T is a whole Result.
 * Unknown values pass. Not an intersection with T, which the compiler would explain member by member.
 * @internal
 */
export type NotResult<T, Param = T> = [Includes<T, AnyResult>] extends [true]
  ? { readonly 'this is a Result: pass its .error': never }
  : Param;

/**
 * Whether T has a member that is a `Member`. False for `any`.
 *
 * Checks on a parameter are written as `[Includes<…>] extends [true] ? hint : …`. A generic function
 * that passes its own T on leaves this undecided. The compiler then tries a type like `any`, and
 * ignores the hint if that cannot reach it. The brackets around `0` give that try a definite
 * answer; without them no generic function can make the call.
 * @internal
 */
export type Includes<T, Member> = IsAny<T> extends true
  ? false
  : [Extract<T, Member>] extends [never] ? false : true;

/** @internal */
export type IsAny<T> = [0] extends [1 & T] ? true : false;

/** The success type of a Result, or of a union of Results. */
export type ResultValue<R> = [Extract<R, { readonly _type: 'ok' }>] extends [never]
  ? R extends ResultErr<infer T, any> ? T : never
  : R extends ResultOk<infer T, any> ? T : never;

/** The error type of a Result, or of a union of Results. */
export type ResultError<R> = [Extract<R, { readonly _type: 'err' }>] extends [never]
  ? R extends ResultOk<any, infer E> ? E : never
  : R extends ResultErr<any, infer E> ? E : never;

/**
 * Methods shared by both variants.
 *
 * Types are read from `this` rather than from interface type parameters. A
 * function that returns `err(A) | err(B) | ok(x)` without an annotation has a
 * union of `ResultErr`/`ResultOk` types, and TypeScript refuses to call a
 * method on a union whose members declare different generic signatures. With one
 * shared signature the call resolves, and `A | B` is inferred in full.
 */
export interface ResultMethods {
  map<S extends AnyResult, U>(
    this: S,
    fn: (value: ResultValue<S>) => U,
  ): Result<U, ResultError<S>>;
  mapErr<S extends AnyResult, E2 extends AppError>(
    this: S,
    fn: (error: ResultError<S>) => E2,
  ): Result<ResultValue<S>, E2>;
  andThen<S extends AnyResult, R extends AnyResult>(
    this: S,
    fn: (value: ResultValue<S>) => R,
  ): Result<ResultValue<R>, ResultError<S> | ResultError<R>>;
  catchTag<S extends AnyResult, const Tag extends TagsOf<ResultError<S>>, R extends AnyResult>(
    this: S,
    tag: Tag,
    handler: (error: Extract<ResultError<S>, { _tag: Tag }>) => R,
  ): Result<
    ResultValue<S> | ResultValue<R>,
    WithoutTag<ResultError<S>, Tag> | ResultError<R>
  >;
  match<S extends AnyResult, R>(
    this: S,
    handlers: ExhaustiveMatchHandlers<ResultValue<S>, ResultError<S>, R>,
  ): R;
  match<S extends AnyResult, R>(
    this: S,
    handlers: PartialMatchHandlers<ResultValue<S>, ResultError<S>, R>,
  ): R;
  // In generic code the tags of E are not known, which the overloads above cannot be checked against
  match<S extends AnyResult, A, B>(
    this: S,
    handlers: WildcardHandlers<ResultValue<S>, ResultError<S>, A, B>,
  ): A | B;
  match<S extends AnyResult, const H extends SomeHandlers<ResultValue<S>, ResultError<S>>>(
    this: S,
    handlers: H & CheckHandlers<H, ResultValue<S>, ResultError<S>>,
  ): HandlerReturn<H>;
  tap<S extends AnyResult>(
    this: S,
    fn: (value: ResultValue<S>) => void,
  ): Result<ResultValue<S>, ResultError<S>>;
  tapError<S extends AnyResult>(
    this: S,
    fn: (error: ResultError<S>) => void,
  ): Result<ResultValue<S>, ResultError<S>>;
  withContext<S extends AnyResult>(
    this: S,
    frame: ContextFrame,
  ): Result<ResultValue<S>, ResultError<S>>;
  /** Returns the value, or throws the error. */
  unwrap<S extends AnyResult>(this: S): ResultValue<S>;
  unwrapOr<S extends AnyResult, U>(this: S, fallback: U): ResultValue<S> | U;
}

// _E is the error type this result was declared with; ResultError reads it back
export interface ResultOk<T, _E extends AppError = never> extends ResultMethods {
  readonly _type: 'ok';
  readonly value: T;
  /** Lets `yield*` unwrap the value inside `gen`. */
  [Symbol.iterator](): Generator<never, T, unknown>;
  toJSON(): { readonly _format: 'faultline-result'; readonly _version: 1; readonly _type: 'ok'; readonly value: T };
}

// _T is the value type this result was declared with; ResultValue reads it back
export interface ResultErr<_T, E extends AppError> extends ResultMethods {
  readonly _type: 'err';
  readonly error: E;
  /** Lets `yield*` stop `gen` with this error. */
  [Symbol.iterator](): Generator<ResultErr<never, E>, never, unknown>;
  toJSON(): { readonly _format: 'faultline-result'; readonly _version: 1; readonly _type: 'err'; readonly error: SerializedAppError<E['_tag'], E['code'], E['data']> };
}

export type Result<T, E extends AppError = never> =
  | ResultOk<T, E>
  | ResultErr<T, E>;

function matchErr<T, E extends AppError, R>(
  error: E,
  handlers: MatchHandlers<T, E, R>,
): R {
  // Tags can come from deserialized input, so look up own keys only
  // ('constructor' is not a handler) and never run the success handler.
  const tag: string = error._tag;
  if (tag !== 'ok' && Object.prototype.hasOwnProperty.call(handlers, tag)) {
    // Generic variance: MatchHandlers union must be narrowed to access tag-keyed handler
    const handler = (handlers as Partial<Record<string, (error: E) => R>>)[tag];
    if (handler) return handler(error);
  }

  if ('_' in handlers) {
    return handlers._(error);
  }

  throw SystemErrors.Unexpected({
    message: `Unhandled error tag "${tag}". Provide a handler for this tag or add a wildcard "_" handler to catch all unmatched errors.`,
    name: 'MatchExhaustion',
  }).withCause(error);
}

// The classes use concrete types internally; ok() and err() expose them through ResultMethods.
class OkImpl<T, E extends AppError = never> {
  readonly _type = 'ok' as const;

  constructor(readonly value: T) {}

  map<U>(fn: (value: T) => U): AnyResult {
    return ok(fn(this.value));
  }

  mapErr(): this {
    return this;
  }

  andThen(fn: (value: T) => AnyResult): AnyResult {
    return fn(this.value);
  }

  catchTag(): this {
    return this;
  }

  match<R>(handlers: MatchHandlers<T, E, R>): R {
    return handlers.ok(this.value);
  }

  tap(fn: (value: T) => void): this {
    fn(this.value);
    return this;
  }

  tapError(): this {
    return this;
  }

  withContext(): this {
    return this;
  }

  unwrap(): T {
    return this.value;
  }

  unwrapOr(): T {
    return this.value;
  }

  // oxlint-disable-next-line require-yield -- an ok result never interrupts gen
  *[Symbol.iterator](): Generator<never, T, unknown> {
    return this.value;
  }

  toJSON() {
    return {
      _format: 'faultline-result' as const,
      _version: 1 as const,
      _type: 'ok' as const,
      value: this.value,
    };
  }
}

class ErrImpl<T, E extends AppError> {
  readonly _type = 'err' as const;

  constructor(readonly error: E) {}

  map(): this {
    return this;
  }

  mapErr(fn: (error: E) => AppError): AnyResult {
    return err(fn(this.error));
  }

  andThen(): this {
    return this;
  }

  catchTag(tag: string, handler: (error: E) => AnyResult): AnyResult {
    return this.error._tag === tag ? handler(this.error) : err(this.error);
  }

  match<R>(handlers: MatchHandlers<T, E, R>): R {
    return matchErr(this.error, handlers);
  }

  tap(): this {
    return this;
  }

  tapError(fn: (error: E) => void): this {
    fn(this.error);
    return this;
  }

  withContext(frame: ContextFrame): AnyResult {
    return err(this.error.withContext(frame));
  }

  unwrap(): never {
    throw this.error;
  }

  unwrapOr<U>(fallback: U): U {
    return fallback;
  }

  *[Symbol.iterator](): Generator<ResultErr<never, E>, never, unknown> {
    yield err(this.error);
    // gen() never resumes after an err
    throw new TypeError('A Result can only be used with yield* inside gen()');
  }

  toJSON() {
    return {
      _format: 'faultline-result' as const,
      _version: 1 as const,
      _type: 'err' as const,
      error: this.error.toJSON(),
    };
  }
}

/** Creates a successful Result containing the given value. */
export function ok<T>(value: T): ResultOk<T, never> {
  // ResultMethods derives its types from `this`, which a class cannot declare; the runtime shape is identical
  return new OkImpl(value) as unknown as ResultOk<T, never>;
}

/** Creates a failed Result containing the given AppError. */
export function err<E extends AppError>(error: E): ResultErr<never, E> {
  // See ok()
  return new ErrImpl(error) as unknown as ResultErr<never, E>;
}

/** Returns `true` if the result is Ok. Type-narrows to `ResultOk`. */
export function isOk<R extends AnyResult>(
  result: R,
): result is Extract<R, { readonly _type: 'ok' }> {
  return result._type === 'ok';
}

/** Returns `true` if the result is Err. Type-narrows to `ResultErr`. */
export function isErr<R extends AnyResult>(
  result: R,
): result is Extract<R, { readonly _type: 'err' }> {
  return result._type === 'err';
}

type SuccessTuple<Results extends readonly AnyResult[]> = {
  readonly [K in keyof Results]: ResultValue<Results[K]>;
};

/**
 * Collects an array of Results into a single Result.
 * On success, returns an Ok with all values as a tuple.
 * On failure, returns an Err with a CombinedAppError containing all errors.
 *
 * For concurrent work, start it and await it first:
 * `all(await Promise.all([loadUser(id), loadOrders(id)]))`.
 */
export function all(
  results: readonly [],
): Result<readonly [], never>;
export function all<const Results extends readonly AnyResult[]>(
  results: readonly [...Results],
): [ResultError<Results[number]>] extends [never]
  ? Result<SuccessTuple<Results>, never>
  : Result<SuccessTuple<Results>, CombinedAppError<ResultError<Results[number]>>>;
// oxlint-ignore-next-line typescript/no-explicit-any -- overload implementation must satisfy every signature
export function all(results: readonly AnyResult[]): any {
  const values: unknown[] = [];
  const errors: { index: number; error: AppError }[] = [];

  results.forEach((result, index) => {
    if (result._type === 'ok') {
      values.push(result.value);
    } else if (result._type === 'err') {
      errors.push({ index, error: result.error });
    } else {
      // Most likely a Promise<Result> that was not awaited
      throw new TypeError(`all() expects Results, but the value at index ${index} is not one`);
    }
  });

  return errors.length > 0 ? err(combinedError(errors)) : ok(values);
}
