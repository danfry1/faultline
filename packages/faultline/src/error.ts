import { getErrorConfig } from './config';
import {
  applyRedactions,
  cloneValue,
  MAX_SERIALIZE_DEPTH,
  MAX_SERIALIZE_NODES,
  safeGet,
  safeString,
  toJsonSafe,
} from './redaction';
import type { ExposedFields } from './expose';
import type { ErrorSerializer, SerializeBudget } from './redaction';

export interface ContextFrame {
  readonly layer?: 'ui' | 'client' | 'service' | 'domain' | 'infra' | 'transport' | (string & {});
  readonly operation?: string;
  readonly component?: string;
  readonly requestId?: string;
  readonly traceId?: string;
  readonly meta?: Record<string, unknown>;
}

export interface SerializedCause {
  readonly kind: 'cause';
  readonly name?: string;
  readonly message?: string;
  /** `code` of a native error, e.g. `'ECONNREFUSED'`. */
  readonly code?: string | number;
  readonly stack?: string;
  readonly data?: unknown;
  readonly cause?: SerializedError;
  /** Members of an `AggregateError`. */
  readonly errors?: readonly SerializedError[];
}

/** Error serialization version. Note: result version is SERIALIZED_RESULT_FORMAT_VERSION in serialize.ts. Both inlined in result.ts toJSON(). */
export const SERIALIZED_ERROR_FORMAT_VERSION = 1 as const;

export type SerializedError =
  | SerializedCause
  | SerializedAppError<string, string, unknown>;

export interface SerializedAppError<
  Tag extends string = string,
  Code extends string = string,
  Data = unknown,
> {
  readonly _format: 'faultline';
  readonly _version: typeof SERIALIZED_ERROR_FORMAT_VERSION;
  readonly _tag: Tag;
  readonly name: string;
  readonly code: Code;
  readonly message: string;
  readonly data: Data;
  readonly status?: number;
  readonly context: readonly ContextFrame[];
  readonly cause?: SerializedError;
}

export interface AppError<
  Tag extends string = string,
  Code extends string = string,
  Data = unknown,
  Status extends number | undefined = number | undefined,
> extends Error {
  readonly _tag: Tag;
  readonly code: Code;
  readonly data: Data;
  /** Exactly as defined, e.g. `404`, or `undefined` if the definition has none. */
  readonly status: Status;
  readonly context: readonly ContextFrame[];
  readonly cause?: unknown;
  /**
   * Returns a new AppError with the given cause. Each call allocates a new error instance.
   * For hot paths, consider building the error with cause at creation time via the factory.
   */
  withCause(cause: unknown): AppError<Tag, Code, Data, Status>;
  /**
   * Returns a new AppError with an additional context frame. Each call allocates a new error instance.
   * Chain multiple context additions before error creation when possible.
   */
  withContext(frame: ContextFrame): AppError<Tag, Code, Data, Status>;
  /**
   * For logs and trusted services: includes `data`, `context` and causes. Use `toProblemDetails`
   * for clients. `data` is `unknown` because serializing changes it, e.g. a Date becomes a string.
   */
  toJSON(): SerializedAppError<Tag, Code>;
}

export interface AppErrorInit<
  Tag extends string = string,
  Code extends string = string,
  Data = unknown,
> {
  readonly tag: Tag;
  readonly code: Code;
  readonly message: string;
  readonly data: Data;
  readonly status?: number;
  readonly context?: readonly ContextFrame[];
  readonly cause?: unknown;
  readonly name?: string;
  readonly stack?: string;
  /** The `data` fields a client may see, and how it checks them. */
  readonly expose?: ExposedFields;
}

export const APP_ERROR_SYMBOL = Symbol.for('faultline.app-error');
const EXPOSE_SYMBOL = Symbol.for('faultline.expose');
export const ERROR_FACTORY_META = Symbol.for('faultline.error-factory-meta');
export const ERROR_GROUP_META = Symbol.for('faultline.error-group-meta');
export const BOUNDARY_META = Symbol.for('faultline.boundary-meta');

export interface ErrorFactoryRuntimeMeta {
  readonly tag: string;
  readonly code: string;
  readonly status?: number;
  readonly expose?: ExposedFields;
}

export interface ErrorGroupRuntimeMeta {
  readonly namespace: string;
  readonly tags: readonly string[];
}

export interface BoundaryRuntimeMeta {
  readonly name: string;
  readonly fromTags: readonly string[];
  readonly toTags: readonly string[];
}

function cloneFrame(frame: ContextFrame): ContextFrame {
  return Object.freeze({
    ...frame,
    ...(frame.meta !== undefined ? { meta: cloneValue(frame.meta) } : {}),
  });
}

function normalizeContext(
  context: readonly ContextFrame[] | undefined,
): readonly ContextFrame[] {
  if (!context || context.length === 0) {
    return Object.freeze([]);
  }

  return Object.freeze(context.map((frame) => cloneFrame(frame)));
}

/** `instanceof Error` that also recognizes errors from another realm (vm contexts, iframes). */
export function isNativeError(value: unknown): value is Error {
  try {
    return value instanceof Error || Object.prototype.toString.call(value) === '[object Error]';
  } catch {
    // A revoked proxy throws on any inspection
    return false;
  }
}

interface SerializeState extends SerializeBudget {
  /** Errors currently being serialized, so a cause pointing back up the chain is cut off. */
  readonly active: Set<unknown>;
}

/** Reads a field that should be a string from an error that may not honor that. */
function readString(error: object, key: string): string | undefined {
  const value = safeGet(error, key);
  return value === undefined || typeof value === 'string' ? value : safeString(value);
}

function serializeCauseValue(cause: unknown, state: SerializeState, depth: number): SerializedError {
  if (state.active.has(cause)) return { kind: 'cause', message: '[Circular]' };
  if (depth >= MAX_SERIALIZE_DEPTH || ++state.nodes > MAX_SERIALIZE_NODES) {
    return { kind: 'cause', message: '[Truncated]' };
  }

  if (isAppError(cause)) return serializeApp(cause, state, depth);

  if (isNativeError(cause)) {
    state.active.add(cause);
    const code = safeGet(cause, 'code');
    const stack = readString(cause, 'stack');
    const errors = safeGet(cause, 'errors');
    const inner = safeGet(cause, 'cause');
    const serialized: SerializedCause = {
      kind: 'cause',
      name: readString(cause, 'name'),
      message: readString(cause, 'message'),
      ...(typeof code === 'string' || typeof code === 'number' ? { code } : {}),
      ...(stack ? { stack } : {}),
      ...(Array.isArray(errors)
        ? { errors: errors.map((item) => serializeCauseValue(item, state, depth + 1)) }
        : {}),
      ...(inner !== undefined && inner !== null
        ? { cause: serializeCauseValue(inner, state, depth + 1) }
        : {}),
    };
    state.active.delete(cause);
    return serialized;
  }

  if (cause !== null && typeof cause === 'object') {
    const data = toJsonSafe(cause, undefined, depth, state);

    // Already serialized, e.g. the cause of an error that went through deserializeError
    if (isSerializedAppError(data) || isSerializedCause(data)) return data;

    const type = safeGet(cause, 'constructor');
    const name = typeof type === 'function' ? type.name : '';
    return { kind: 'cause', name: name || 'Object', message: safeString(cause), data };
  }

  return {
    kind: 'cause',
    name:
      typeof cause === 'symbol' ? 'Symbol' : typeof cause === 'bigint' ? 'BigInt' : typeof cause,
    message: safeString(cause),
  };
}

function serializeApp<Tag extends string, Code extends string>(
  error: AppError<Tag, Code>,
  state: SerializeState,
  depth: number,
): SerializedAppError<Tag, Code> {
  state.active.add(error);

  // An AppError inside `data` keeps its tag, code and data; System.Combined relies on this
  const nestedError: ErrorSerializer = (nested, level) =>
    isAppError(nested)
      ? serializeCauseValue(nested, state, level)
      : { name: readString(nested, 'name'), message: readString(nested, 'message') };

  const serialized: SerializedAppError<Tag, Code> = {
    _format: 'faultline',
    _version: SERIALIZED_ERROR_FORMAT_VERSION,
    _tag: error._tag,
    name: error.name,
    code: error.code,
    message: error.message,
    data: toJsonSafe(error.data, nestedError, depth, state),
    // toJsonSafe keeps the shape of the frames; only values inside `meta` can change
    context: toJsonSafe(error.context, nestedError, 0, state) as readonly ContextFrame[],
    ...(error.status !== undefined ? { status: error.status } : {}),
    ...(error.cause !== undefined && error.cause !== null
      ? { cause: serializeCauseValue(error.cause, state, depth + 1) }
      : {}),
  };

  state.active.delete(error);
  return applyRedactions(serialized, getErrorConfig().redactPaths);
}

export function serializeAppError<Tag extends string, Code extends string>(
  error: AppError<Tag, Code>,
): SerializedAppError<Tag, Code> {
  return serializeApp(error, { active: new Set(), nodes: 0 }, 0);
}

/** Serializes a value that is not an AppError, applying the configured redactions. */
export function serializeForeign(value: unknown): SerializedError {
  return applyRedactions(
    serializeCauseValue(value, { active: new Set(), nodes: 0 }, 0),
    getErrorConfig().redactPaths,
  );
}

class DefinedAppError<
  Tag extends string,
  Code extends string,
  Data,
> extends Error implements AppError<Tag, Code, Data> {
  declare readonly cause?: unknown;
  // Declared as a field so it is defined rather than assigned, which fails if Error.prototype is frozen
  override name: string;
  readonly _tag: Tag;
  readonly code: Code;
  readonly data: Data;
  readonly status: number | undefined;
  readonly context: readonly ContextFrame[];
  readonly [APP_ERROR_SYMBOL] = true;

  constructor(init: AppErrorInit<Tag, Code, Data>) {
    super(
      init.message,
      init.cause === undefined ? undefined : { cause: init.cause },
    );

    this.name = init.name ?? init.tag;
    this._tag = init.tag;
    this.code = init.code;
    this.data = init.data;
    this.status = init.status;
    this.context = normalizeContext(init.context);
    if (init.expose) {
      // Hidden, so it does not appear when an error is logged or compared
      Object.defineProperty(this, EXPOSE_SYMBOL, { value: init.expose });
    }
  }

  withCause(cause: unknown): AppError<Tag, Code, Data> {
    return createAppError({
      tag: this._tag,
      code: this.code,
      message: this.message,
      data: this.data,
      status: this.status,
      context: this.context,
      cause,
      name: this.name,
      stack: this.stack,
      expose: exposedFields(this),
    });
  }

  withContext(frame: ContextFrame): AppError<Tag, Code, Data> {
    return createAppError({
      tag: this._tag,
      code: this.code,
      message: this.message,
      data: this.data,
      status: this.status,
      context: [...this.context, frame],
      cause: this.cause,
      name: this.name,
      stack: this.stack,
      expose: exposedFields(this),
    });
  }

  toJSON(): SerializedAppError<Tag, Code> {
    return serializeAppError(this);
  }
}

// V8 augmentation: non-standard members, absent on some engines
const V8Error = Error as ErrorConstructor & {
  captureStackTrace?: (target: object, constructor?: Function) => void;
  stackTraceLimit?: number;
};

function setStack(error: Error, stack: string): void {
  Object.defineProperty(error, 'stack', {
    value: stack,
    enumerable: false,
    configurable: true,
    writable: true,
  });
}

/**
 * @internal `Error`'s constructor always captures a stack, which is most of the cost of
 * creating an error. The caller sets the stack itself, so skip that one.
 */
export function constructWithoutStack<Tag extends string, Code extends string, Data>(
  init: AppErrorInit<Tag, Code, Data>,
): AppError<Tag, Code, Data> {
  const limit = V8Error.stackTraceLimit;

  if (!V8Error.captureStackTrace || typeof limit !== 'number') {
    return new DefinedAppError(init);
  }

  try {
    V8Error.stackTraceLimit = 0;
  } catch {
    // Read-only under --frozen-intrinsics
    return new DefinedAppError(init);
  }

  try {
    return new DefinedAppError(init);
  } finally {
    V8Error.stackTraceLimit = limit;
  }
}

/**
 * @internal Sets the error's stack, starting at the caller of `captureFrom`.
 *
 * Call this as a statement from inside `captureFrom`, never in return position:
 * JavaScriptCore eliminates tail calls, and a `captureFrom` that is no longer
 * on the stack yields an empty trace.
 */
export function captureStack(error: AppError, captureFrom: Function): void {
  if (!getErrorConfig().captureStack) {
    // Keep the header line: loggers and reporters expect `stack` to be a string
    setStack(error, `${error.name}: ${error.message}`);
  } else if (V8Error.captureStackTrace) {
    V8Error.captureStackTrace(error, captureFrom);
  }
}

/** @internal Creates an AppError instance. Use `defineError`/`defineErrors` instead. */
export function createAppError<
  Tag extends string,
  Code extends string,
  Data,
>(
  init: AppErrorInit<Tag, Code, Data>,
  /** A function currently on the stack; the trace starts at its caller. */
  captureFrom?: Function,
): AppError<Tag, Code, Data> {
  const error = constructWithoutStack(init);

  if (init.stack !== undefined) {
    setStack(error, init.stack);
  } else {
    captureStack(error, captureFrom ?? createAppError);
  }

  return error;
}

/** @internal The `data` fields of this error that a client may see. */
export function exposedFields(error: AppError): ExposedFields | undefined {
  return (error as { readonly [EXPOSE_SYMBOL]?: ExposedFields })[EXPOSE_SYMBOL];
}

/** Returns `true` if the value is an AppError instance. */
export function isAppError(value: unknown): value is AppError {
  return isNativeError(value) && APP_ERROR_SYMBOL in value;
}

/** Returns `true` if the value matches the serialized AppError format. */
export function isSerializedAppError(value: unknown): value is SerializedAppError {
  // Type narrowing: checking property existence on unknown value requires Record assertion
  const obj = value as Record<PropertyKey, unknown>;
  return (
    value !== null &&
    typeof value === 'object' &&
    obj._format === 'faultline' &&
    obj._version === SERIALIZED_ERROR_FORMAT_VERSION &&
    typeof obj._tag === 'string' &&
    typeof obj.code === 'string' &&
    typeof obj.message === 'string'
  );
}

/** Returns `true` if the value matches the serialized cause format. */
export function isSerializedCause(value: unknown): value is SerializedCause {
  // Type narrowing: checking property existence on unknown value requires Record assertion
  return (
    value !== null &&
    typeof value === 'object' &&
    (value as Record<PropertyKey, unknown>).kind === 'cause'
  );
}

/** Returns factory runtime metadata (tag, code, status) from an error factory or instance, or `undefined`. */
export function getFactoryMeta(value: unknown): ErrorFactoryRuntimeMeta | undefined {
  if (isAppError(value)) {
    return {
      tag: value._tag,
      code: value.code,
      ...(value.status !== undefined ? { status: value.status } : {}),
    };
  }

  if (!value || (typeof value !== 'function' && typeof value !== 'object')) {
    return undefined;
  }

  // Symbol property access: unknown value confirmed as object/function above, cast to access symbol-keyed property
  return (value as Record<PropertyKey, unknown>)[
    ERROR_FACTORY_META
  ] as ErrorFactoryRuntimeMeta | undefined;
}

/** Returns group runtime metadata (namespace, tags) from an error group, or `undefined`. */
export function getGroupMeta(value: unknown): ErrorGroupRuntimeMeta | undefined {
  if (!value || (typeof value !== 'function' && typeof value !== 'object')) {
    return undefined;
  }

  // Symbol property access: unknown value confirmed as object/function above, cast to access symbol-keyed property
  return (value as Record<PropertyKey, unknown>)[
    ERROR_GROUP_META
  ] as ErrorGroupRuntimeMeta | undefined;
}

/** Returns boundary runtime metadata (name, fromTags, toTags) from a boundary function, or `undefined`. */
export function getBoundaryMeta(value: unknown): BoundaryRuntimeMeta | undefined {
  if (!value || (typeof value !== 'function' && typeof value !== 'object')) {
    return undefined;
  }

  // Symbol property access: unknown value confirmed as object/function above, cast to access symbol-keyed property
  return (value as Record<PropertyKey, unknown>)[
    BOUNDARY_META
  ] as BoundaryRuntimeMeta | undefined;
}
