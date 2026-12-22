const UNSERIALIZABLE = '[Unserializable]';

/** Nesting beyond this is cut off, so hostile or runaway structures cannot overflow the stack. */
export const MAX_SERIALIZE_DEPTH = 100;

/**
 * Values written beyond this many are cut off. A value that is referenced twice is written twice,
 * so without a limit a few dozen objects that link to each other expand to gigabytes of JSON.
 */
export const MAX_SERIALIZE_NODES = 100_000;

/** `String(value)` that never throws (null-prototype objects, throwing `toString`). */
export function safeString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return UNSERIALIZABLE;
  }
}

/** Reads a property of an untrusted object. A throwing getter reads as `undefined`. */
export function safeGet(target: object, key: string): unknown {
  try {
    return (target as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

/** Assigns an own property. Plain assignment of `__proto__` would replace the prototype instead. */
export function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  } else {
    target[key] = value;
  }
}

/** Serializes an Error found inside a value. `depth` is how deeply nested it is. */
export type ErrorSerializer = (error: Error, depth: number) => unknown;

/** Shared by everything serialized for one error, so nested errors count against one limit. */
export interface SerializeBudget {
  nodes: number;
}

const nameAndMessage: ErrorSerializer = (error) => ({
  name: safeString(safeGet(error, 'name')),
  message: safeString(safeGet(error, 'message')),
});

/** Map, and anything shaped like one (Headers, URLSearchParams, FormData). */
function isMapLike(value: object): value is { entries(): Iterable<[unknown, unknown]> } {
  return (
    typeof (value as { entries?: unknown }).entries === 'function' &&
    typeof (value as { get?: unknown }).get === 'function'
  );
}

/**
 * Makes any value safe for `JSON.stringify()` — handles circular references,
 * BigInt, Symbol, undefined, Map, Set, Date, RegExp, and class instances.
 * Returns a deep clone where all non-JSON-safe values are replaced with
 * string representations. Never throws.
 */
export function toJsonSafe(
  value: unknown,
  serializeError: ErrorSerializer = nameAndMessage,
  depth = 0,
  budget: SerializeBudget = { nodes: 0 },
): unknown {
  // Finished clones are reused, so a value referenced twice is written twice.
  // A value still being cloned is absent from `done` and marks a real cycle.
  const active = new Set<object>();
  const done = new Map<object, { clone: unknown; nodes: number }>();

  function visit(current: unknown, level: number): unknown {
    if (++budget.nodes > MAX_SERIALIZE_NODES) return '[Truncated]';
    if (typeof current === 'bigint' || typeof current === 'symbol') return current.toString();
    if (typeof current === 'function') return '[Function]';
    if (current === null || typeof current !== 'object') return current;

    if (active.has(current)) return '[Circular]';
    if (level >= MAX_SERIALIZE_DEPTH) return '[Truncated]';

    const finished = done.get(current);
    if (finished) {
      if (budget.nodes + finished.nodes > MAX_SERIALIZE_NODES) return '[Truncated]';
      budget.nodes += finished.nodes;
      return finished.clone;
    }

    const before = budget.nodes;
    active.add(current);
    let clone: unknown;
    try {
      clone = convert(current, level);
    } catch {
      clone = UNSERIALIZABLE;
    }
    active.delete(current);
    done.set(current, { clone, nodes: budget.nodes - before });
    return clone;
  }

  function convert(current: object, level: number): unknown {
    // Built-ins are recognized by tag as well as instanceof, to cover other realms (vm, iframes, Jest)
    const tag = Object.prototype.toString.call(current);

    if (current instanceof Error || tag === '[object Error]') {
      return serializeError(current as Error, level);
    }
    if (Array.isArray(current)) return current.map((v) => visit(v, level + 1));
    if (tag === '[object Date]') {
      const date = current as Date;
      return Number.isNaN(date.getTime()) ? 'Invalid Date' : date.toISOString();
    }
    if (tag === '[object Set]') return [...(current as Set<unknown>)].map((v) => visit(v, level + 1));
    if (ArrayBuffer.isView(current)) return `[${tag.slice(8, -1)}: ${current.byteLength} bytes]`;

    if (isMapLike(current)) {
      const entries: Record<string, unknown> = {};
      for (const [k, v] of current.entries()) setOwn(entries, safeString(k), visit(v, level + 1));
      return entries;
    }

    // Class instances with their own string form (URL, Decimal, ObjectId, RegExp) use it.
    // Everything else, plain objects included, is written key by key.
    const proto = Object.getPrototypeOf(current);
    if (proto !== null && proto !== Object.prototype) {
      const text = String(current);
      if (!text.startsWith('[object ')) return text;
    }

    const cloned: Record<string, unknown> = {};
    for (const key of Object.keys(current)) {
      let item: unknown;
      try {
        item = (current as Record<string, unknown>)[key];
      } catch {
        item = UNSERIALIZABLE;
      }
      setOwn(cloned, key, visit(item, level + 1));
    }
    return cloned;
  }

  return visit(value, depth);
}

// Deeper than anything toJsonSafe emits, so cloning serialized output never cuts it
const MAX_CLONE_DEPTH = 1_000;

// Generic deep-clone for redaction: preserves types (Date, Map, Set, etc.) since
// the output is used in memory, not serialized to JSON
/** Deep-clones a value preserving Date, RegExp, Map, Set, and handling circular references. */
export function cloneValue<T>(
  value: T,
  seen = new WeakMap<object, unknown>(),
  depth = 0,
): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  // '[Circular]' while the clone is in progress, the finished clone afterwards
  if (seen.has(value)) {
    return seen.get(value) as T;
  }

  if (depth >= MAX_CLONE_DEPTH) return '[Truncated]' as T;

  seen.set(value, '[Circular]');
  let cloned: unknown;
  try {
    cloned = cloneObject(value, seen, depth + 1);
  } catch {
    cloned = UNSERIALIZABLE;
  }
  seen.set(value, cloned);
  return cloned as T;
}

function cloneObject(value: object, seen: WeakMap<object, unknown>, depth: number): unknown {
  if (value instanceof Date) {
    return new Date(value.getTime());
  }

  if (value instanceof RegExp) {
    return new RegExp(value.source, value.flags);
  }

  if (value instanceof Map) {
    return new Map([...value].map(([k, v]) => [k, cloneValue(v, seen, depth)]));
  }

  if (value instanceof Set) {
    return new Set([...value].map((v) => cloneValue(v, seen, depth)));
  }

  if (Array.isArray(value)) {
    return value.map((item) => cloneValue(item, seen, depth));
  }

  const proto = Object.getPrototypeOf(value);
  if (proto !== null && proto !== Object.prototype) {
    // Class instance — don't try to deep-clone, just pass through
    return value;
  }

  const cloned: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    // Plain object confirmed above, cast for key access
    setOwn(cloned, key, cloneValue((value as Record<string, unknown>)[key], seen, depth));
  }
  return cloned;
}

function setRedactedAtPath(target: unknown, path: readonly string[]): void {
  if (!target || typeof target !== 'object' || path.length === 0) {
    return;
  }

  // path.length > 0 guaranteed by early return above
  const [segment, ...rest] = path;
  if (segment === undefined) return;
  const key = segment;

  // Type narrowing: target confirmed as non-null object above, cast to Record for property access
  const obj = target as Record<string, unknown>;

  if (rest.length === 0 && (key === '*' || key === '**')) {
    // Trailing wildcard: everything below this point
    for (const k of Object.keys(obj)) obj[k] = '[REDACTED]';
    return;
  }

  if (key === '**') {
    // Globstar: match the remaining path at the current level AND at every
    // nested level. `**.password` redacts a `password` key wherever it appears.
    // (1) zero levels consumed — try to match the remainder right here
    setRedactedAtPath(target, rest);
    // (2) one-or-more levels — recurse into every child, keeping the globstar
    if (Array.isArray(target)) {
      for (const item of target) setRedactedAtPath(item, path);
    } else {
      for (const k of Object.keys(obj)) setRedactedAtPath(obj[k], path);
    }
    return;
  }

  if (key === '*') {
    // Wildcard: apply to all enumerable keys (or array indices).
    // Non-object items (null, primitives) are silently skipped — best-effort redaction.
    if (Array.isArray(target)) {
      for (const item of target) {
        setRedactedAtPath(item, rest);
      }
    } else {
      for (const k of Object.keys(obj)) {
        setRedactedAtPath(obj[k], rest);
      }
    }
    return;
  }

  if (rest.length === 0) {
    // Terminal segment — redact
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      obj[key] = '[REDACTED]';
    }
    return;
  }

  // Recurse into the next level
  const next = obj[key];
  if (next && typeof next === 'object') {
    setRedactedAtPath(next, rest);
  }
}

/**
 * Deep-clones a value and replaces matching paths with `'[REDACTED]'`.
 * Returns the original reference when `redactPaths` is empty (no clone).
 *
 * @param redactPaths Dot-separated paths to redact. Paths are matched against
 *   the structure being redacted (for serialized errors, that root has `data`,
 *   `context`, `cause`, etc.). Wildcard segments:
 *   - `*`  matches all keys/indices at exactly one level.
 *   - `**` matches the remaining path at any depth (globstar). Use this to
 *     redact a key wherever it appears, e.g. `**.password`.
 *   - A trailing `*` or `**` redacts everything at that point, e.g. `data.credentials.*`.
 *
 *   A path that matches nothing is a no-op — redaction never throws and never
 *   warns, so prefer `**.<key>` for sensitive keys rather than a brittle exact
 *   path that silently fails to match.
 *
 * @example
 * ```ts
 * applyRedactions(obj, ['data.password', 'context.*.meta.token', '**.apiKey'])
 * ```
 */
export function applyRedactions<T>(
  value: T,
  redactPaths: readonly string[],
): T {
  if (redactPaths.length === 0) {
    return value;
  }

  const cloned = cloneValue(value);

  for (const path of redactPaths) {
    setRedactedAtPath(cloned, path.split('.'));
  }

  return cloned;
}
