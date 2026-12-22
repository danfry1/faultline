import {
  createAppError,
  isAppError,
  isSerializedAppError,
  serializeAppError,
  serializeForeign,
} from './error';
import { MAX_SERIALIZE_DEPTH, safeString } from './redaction';
import type {
  AppError,
  ContextFrame,
  SerializedAppError,
  SerializedError,
} from './error';
import { SERIALIZED_ERROR_FORMAT_VERSION } from './error';
import { isErr } from './result';
import type { Result } from './result';
import { ok, err } from './result';
import { SystemErrors } from './system-errors';

/** Result serialization version. Note: error version is SERIALIZED_ERROR_FORMAT_VERSION in error.ts. Both inlined in result.ts toJSON(). */
export const SERIALIZED_RESULT_FORMAT_VERSION = 1 as const;

export type SerializationFailedError = ReturnType<typeof SystemErrors.SerializationFailed>;

export interface SerializedResultOk<T> {
  readonly _format: 'faultline-result';
  readonly _version: typeof SERIALIZED_RESULT_FORMAT_VERSION;
  readonly _type: 'ok';
  readonly value: T;
}

export interface SerializedResultErr {
  readonly _format: 'faultline-result';
  readonly _version: typeof SERIALIZED_RESULT_FORMAT_VERSION;
  readonly _type: 'err';
  readonly error: SerializedError;
}

export type SerializedResult<T> = SerializedResultOk<T> | SerializedResultErr;

/** Serializes any error (AppError, Error, or unknown) into a stable JSON-safe format. */
export function serializeError(
  error: unknown,
): SerializedError {
  if (isAppError(error)) {
    return serializeAppError(error);
  }

  return serializeForeign(error);
}

/**
 * Serializes a Result into a stable format. Errors are made JSON-safe; an ok
 * value is passed through unchanged and must itself be JSON-serializable.
 */
export function serializeResult<T, E extends AppError>(
  result: Result<T, E>,
): SerializedResult<T> {
  // Return type narrowing: toJSON returns specific ok/err shapes, cast to SerializedResult<T> union
  return result.toJSON() as SerializedResult<T>;
}

function reviveContext(context: unknown): readonly ContextFrame[] {
  return Array.isArray(context)
    ? context.filter((frame) => frame !== null && typeof frame === 'object' && !Array.isArray(frame))
    : [];
}

/** Revives a nested serialized AppError. Anything else is kept in its serialized form. */
function reviveNested(value: unknown, depth: number): unknown {
  return isSerializedAppError(value) && depth < MAX_SERIALIZE_DEPTH
    ? reviveError(value, depth)
    : value;
}

/** `System.Combined` carries AppErrors in its data; revive them along with the parent. */
function reviveData(input: SerializedAppError, depth: number): unknown {
  // Type narrowing: data is untrusted, so the shape is checked before use
  const errors = (input.data as { errors?: unknown } | null | undefined)?.errors;
  if (input._tag !== 'System.Combined' || !Array.isArray(errors)) return input.data;

  return {
    ...(input.data as object),
    errors: errors.map((entry) =>
      entry !== null && typeof entry === 'object' && 'error' in entry
        ? { ...entry, error: reviveNested(entry.error, depth + 1) }
        : entry,
    ),
  };
}

function reviveError(input: SerializedAppError, depth: number): AppError {
  return createAppError({
    tag: input._tag,
    code: input.code,
    data: reviveData(input, depth),
    status: typeof input.status === 'number' ? input.status : undefined,
    message: input.message,
    name: input._tag,
    context: reviveContext(input.context),
    cause: reviveNested(input.cause, depth + 1),
  }, deserializeError);
}

/**
 * Deserializes a serialized error back into an AppError.
 * Returns a Result — `Ok(AppError)` on success, `Err(SerializationFailed)` on invalid input.
 *
 * Only the envelope is validated. `data` is whatever the sender put there, so
 * treat it as untrusted when the input crosses a trust boundary.
 */
export function deserializeError(
  input: unknown,
): Result<AppError, SerializationFailedError> {
  if (
    input === null ||
    input === undefined ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    return err(SystemErrors.SerializationFailed({
      reason: `Expected serialized error object, got ${input === null ? 'null' : typeof input}`,
    }));
  }

  if (isSerializedAppError(input)) {
    return ok(reviveError(input, 0));
  }

  // Type narrowing: input confirmed as a non-null object above
  const { _format, _version } = input as Record<string, unknown>;
  return err(SystemErrors.SerializationFailed({
    reason:
      _format === 'faultline' && _version !== SERIALIZED_ERROR_FORMAT_VERSION
        ? `Version mismatch: expected ${SERIALIZED_ERROR_FORMAT_VERSION}, got ${safeString(_version)}`
        : 'Input does not match serialized AppError format',
  }));
}

/**
 * Deserializes a serialized result back into a flat Result.
 * Returns `Ok(T)` on success, `Err(AppError)` on failure or invalid input.
 */
export function deserializeResult<T>(
  input: unknown,
): Result<T, AppError> {
  if (
    input === null ||
    input === undefined ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    return err(SystemErrors.SerializationFailed({
      reason: `Expected serialized result object, got ${input === null ? 'null' : typeof input}`,
    }));
  }

  // Type narrowing: input confirmed as non-null, non-array object above; cast to access properties
  const obj = input as Record<string, unknown>;

  if (obj._format !== 'faultline-result' || obj._version !== SERIALIZED_RESULT_FORMAT_VERSION) {
    return err(SystemErrors.SerializationFailed({
      reason: 'Input does not match serialized Result format',
    }));
  }

  if (obj._type === 'ok') {
    // Generic erasure: T is erased at runtime, trust the serialized format carries the correct value type
    return ok(obj.value as T);
  }

  if (obj._type === 'err' && obj.error && typeof obj.error === 'object') {
    const errorResult = deserializeError(obj.error);
    if (isErr(errorResult)) {
      return err(errorResult.error);
    }
    return err(errorResult.value);
  }

  return err(SystemErrors.SerializationFailed({
    reason: `Unknown result type: ${safeString(obj._type)}`,
  }));
}
