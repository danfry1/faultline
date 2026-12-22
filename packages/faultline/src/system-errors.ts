import type { AppError } from './error';
import { defineError, defineErrors } from './define-error';

export interface UnexpectedErrorData {
  readonly name?: string;
  readonly message?: string;
  readonly detail?: unknown;
}

/** Built-in system error factories for unexpected errors, timeouts, cancellation, serialization failures, and boundary violations. */
export const SystemErrors = defineErrors('System', {
  Unexpected: {
    message: (data: UnexpectedErrorData) => data.message ?? 'Unexpected error',
  },
  Timeout: {
    message: (data: { operation?: string; timeoutMs?: number }) =>
      `Operation timed out${data.operation ? `: ${data.operation}` : ''}`,
  },
  Cancelled: {
    message: (data: { operation?: string; reason?: string }) =>
      `Operation cancelled${data.reason ?? data.operation ? `: ${data.reason ?? data.operation}` : ''}`,
  },
  SerializationFailed: {
    message: (data: { reason: string }) => `Serialization failed: ${data.reason}`,
  },
  BoundaryViolation: {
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
