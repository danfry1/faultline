import { isAppError } from './error';
import type { AppError } from './error';
import { defineError, defineErrors } from './define-error';

export interface UnexpectedErrorData {
  readonly name?: string;
  readonly message?: string;
  readonly detail?: unknown;
  /** The HTTP status, if the error was read from a response. */
  readonly status?: number;
}

/** Built-in system error factories for unexpected errors, timeouts, cancellation, serialization failures, and boundary violations. */
export const SystemErrors = defineErrors('System', {
  Unexpected: {
    status: 500,
    message: (data: UnexpectedErrorData) => data.message ?? 'Unexpected error',
  },
  Timeout: {
    status: 504,
    message: (data: { operation?: string; timeoutMs?: number }) =>
      `Operation timed out${data.operation ? `: ${data.operation}` : ''}`,
  },
  Cancelled: {
    status: 500,
    message: (data: { operation?: string; reason?: string }) =>
      `Operation cancelled${data.reason ?? data.operation ? `: ${data.reason ?? data.operation}` : ''}`,
  },
  SerializationFailed: {
    status: 500,
    message: (data: { reason: string }) => `Serialization failed: ${data.reason}`,
  },
  BoundaryViolation: {
    status: 500,
    message: (data: { boundary: string; fromTag: string; expectedTags?: string[]; message?: string }) =>
      data.message ??
      `Boundary "${data.boundary}" received unhandled error tag "${data.fromTag}"${data.expectedTags ? `. Expected: [${data.expectedTags.join(', ')}]` : ''}`,
  },
});

export type UnexpectedError = ReturnType<typeof SystemErrors.Unexpected>;

export type CancelledError = ReturnType<typeof SystemErrors.Cancelled>;

export type TimeoutError = ReturnType<typeof SystemErrors.Timeout>;

/**
 * @internal Builds the error for an aborted signal, with the abort reason as its cause.
 * `AbortSignal.timeout()` aborts with an error named `TimeoutError`.
 */
export function abortError(reason: unknown): CancelledError | TimeoutError {
  // Read structurally: DOMException does not extend Error in every runtime
  const { name, message } = (reason ?? {}) as { name?: unknown; message?: unknown };

  const error =
    name === 'TimeoutError'
      ? SystemErrors.Timeout({})
      : SystemErrors.Cancelled({
          reason:
            typeof reason === 'string' ? reason : typeof message === 'string' ? message : 'aborted',
        });
  // withCause returns the same tag, code and data
  return error.withCause(reason ?? undefined) as CancelledError | TimeoutError;
}

export type CombinedAppError<E extends AppError = AppError> = AppError<
  'System.Combined',
  'SYSTEM_COMBINED',
  { readonly errors: readonly { readonly index: number; readonly error: E }[] }
>;

const CombinedFactory = defineError({
  tag: 'System.Combined',
  message: (data: { errors: readonly { readonly index: number; readonly error: AppError }[] }) =>
    `Combined error with ${data.errors.length} ${data.errors.length === 1 ? 'failure' : 'failures'}`,
});

/**
 * Creates a combined error that wraps multiple errors into a single AppError.
 * Used by `all()` when multiple Results fail.
 */
export function combinedError<E extends AppError>(
  errors: readonly { readonly index: number; readonly error: E }[],
): CombinedAppError<E> {
  if (errors.length === 0) {
    throw new TypeError('combinedError requires at least one error');
  }
  // Return type narrowing: CombinedFactory produces AppError but we know it's CombinedAppError<E>
  return CombinedFactory({ errors }) as CombinedAppError<E>;
}

/** The individual errors in `E`: the members of a combined error, or the error itself. */
export type FlatError<E> = E extends CombinedAppError<infer Member> ? FlatError<Member> : E;

/** @internal Narrows by content: a deserialized error can carry anything in `data`. */
export function isCombined(error: AppError): error is CombinedAppError {
  if (error._tag !== 'System.Combined') return false;
  const errors = (error.data as { errors?: unknown } | null | undefined)?.errors;
  return Array.isArray(errors) && errors.length > 0 && errors.every((entry) => isAppError(entry?.error));
}

/**
 * Lists the individual errors: the members of a combined error (from `all()`),
 * including nested ones, or just the error itself. Lets one handler per tag
 * cover both cases.
 *
 * @example
 * ```ts
 * for (const e of flattenErrors(error)) {
 *   if (e._tag === 'Signup.InvalidField') showFieldError(e.data.field, e.message);
 *   else showBanner(e.message);
 * }
 * ```
 */
export function flattenErrors<E extends AppError>(error: E): readonly FlatError<E>[] {
  // FlatError describes the same recursion
  const flat: readonly AppError[] = isCombined(error)
    ? error.data.errors.flatMap((entry) => flattenErrors(entry.error))
    : [error];
  return flat as readonly FlatError<E>[];
}
