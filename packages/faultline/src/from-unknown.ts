import type { AppError, ContextFrame } from './error';
import { isAppError, isNativeError } from './error';
import { safeGet, safeString } from './redaction';
import type { NotResult } from './result';
import { SystemErrors } from './system-errors';
import type { UnexpectedError } from './system-errors';

export interface FromUnknownOptions {
  readonly layer?: ContextFrame['layer'];
  readonly operation?: string;
  readonly component?: string;
  readonly requestId?: string;
  readonly traceId?: string;
  readonly meta?: Record<string, unknown>;
  readonly message?: string;
}

function toContextFrame(options: FromUnknownOptions): ContextFrame | undefined {
  if (
    !options.layer &&
    !options.operation &&
    !options.component &&
    !options.requestId &&
    !options.traceId &&
    !options.meta
  ) {
    return undefined;
  }

  return {
    layer: options.layer,
    operation: options.operation ?? 'unknown',
    component: options.component,
    requestId: options.requestId,
    traceId: options.traceId,
    meta: options.meta,
  };
}

/** @internal Wraps any thrown value as `System.Unexpected`, preserving it as `cause`. */
export function wrapAsUnexpected(thrown: unknown, message?: string): UnexpectedError {
  const isError = isNativeError(thrown);
  const isString = typeof thrown === 'string';

  // withCause returns AppError<Tag,Code,Data>; it is still the System.Unexpected created here
  return SystemErrors.Unexpected({
    name: isError ? safeString(safeGet(thrown, 'name')) : isString ? 'NonErrorThrown' : undefined,
    message:
      message ??
      (isError ? safeString(safeGet(thrown, 'message')) : isString ? thrown : 'Unexpected error'),
    detail: isError ? undefined : thrown,
  }).withCause(thrown ?? undefined) as UnexpectedError;
}

/**
 * Wraps an unknown thrown value into a typed AppError.
 * If the value is already an AppError, it is returned as-is (with optional context).
 * Otherwise, wraps it as `System.Unexpected`.
 *
 * The result is typed as `AppError`, not `UnexpectedError`, because an AppError
 * of any tag passes through. Use `narrowError` to get a typed union.
 */
export function fromUnknown<T>(
  thrown: T & NotResult<T>,
  options?: FromUnknownOptions,
  // `any`, which is what `.catch((e) => …)` provides, must not make the result `any`
): 0 extends 1 & T ? AppError : T extends AppError ? T : AppError;
export function fromUnknown(
  thrown: unknown,
  options: FromUnknownOptions = {},
): AppError {
  const frame = toContextFrame(options);

  if (isAppError(thrown)) {
    return frame ? thrown.withContext(frame) : thrown;
  }

  const error = wrapAsUnexpected(thrown, options.message);
  return frame ? error.withContext(frame) : error;
}
