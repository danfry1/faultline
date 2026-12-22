import { safeGet, setOwn } from './redaction';

/**
 * The part of the Standard Schema interface (https://standardschema.dev) used here.
 * Zod, Valibot, ArkType and others implement it.
 */
export interface StandardSchema<Output = unknown> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown) => SchemaResult<Output> | Promise<SchemaResult<Output>>;
  };
}
type SchemaResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: readonly unknown[] };

type Primitive = 'string' | 'number' | 'boolean';

/** How a client checks one exposed field. */
export type FieldCheck =
  | `${Primitive}${'' | '[]'}${'' | '?'}`
  | readonly (string | number | boolean)[]
  | ((value: unknown) => boolean)
  | StandardSchema;

export type ExposedFields = Readonly<Record<string, FieldCheck>>;

/** Values that JSON would change or drop, so a client would not receive what the type says. */
type NotJson<T, Depth extends unknown[] = []> = Depth['length'] extends 6
  ? never
  : unknown extends T
    ? never
    : T extends string | number | boolean | null | undefined
      ? never
      : T extends
            | bigint
            | symbol
            | Date
            | RegExp
            | Error
            | ArrayBufferView
            | ReadonlyMap<unknown, unknown>
            | ReadonlySet<unknown>
            // oxlint-ignore-next-line typescript/no-explicit-any -- matches every function
            | ((...args: any) => unknown)
        ? T
        : T extends readonly (infer Item)[]
          ? NotJson<Item, [...Depth, 0]>
          : { [K in keyof T]-?: NotJson<T[K], [...Depth, 0]> }[keyof T];

/** The name for a type, if it is exactly that type: a union of literals is not just 'string'. */
type NameOf<T> = [T] extends [string]
  ? string extends T ? 'string' : never
  : [T] extends [number]
    ? number extends T ? 'number' : never
    : [T] extends [boolean]
      ? boolean extends T ? 'boolean' : never
      : [T] extends [readonly (infer Item)[]]
        ? NameOf<Item> extends infer Name extends Primitive ? `${Name}[]` : never
        : never;

/** The checks that prove a field has type `T`. */
type ChecksFor<T> =
  | StandardSchema<T>
  | ([NotJson<T>] extends [never]
      ?
          | ((value: unknown) => value is T)
          | NameFor<T>
      : never);

/** A name is checked on its own, so that a wrong one is answered with the right one. */
type CheckName<T, Name> = [NameFor<T>] extends [never]
  ? { readonly 'no name describes this type: use a type guard or a schema': never }
  : [Name] extends [NameFor<T>] ? unknown : { readonly 'the check for this field is': NameFor<T> };

/** Every value has to be listed, or the client would reject a valid one. */
type CheckList<T, Listed, List> = [T] extends [string | number | boolean]
  ? [T] extends [Listed]
    ? List extends readonly T[] ? unknown : readonly T[]
    : { readonly 'add these values to the list': Exclude<T, Listed> }
  : ChecksFor<T>;

type NameFor<T> = undefined extends T ? `${NameOf<Exclude<T, undefined>>}?` : NameOf<T>;

export type CheckedFields<Data, Fields> = {
  readonly [K in keyof Fields]: K extends keyof Data
    ? Fields[K] extends string
      ? CheckName<Data[K], Fields[K]>
      : Fields[K] extends readonly (infer Listed)[]
        ? CheckList<Data[K], Listed, Fields[K]>
        : ChecksFor<Data[K]>
    : { readonly 'data has no field with this name': never };
};

/**
 * Copies the exposed fields, or `undefined` if none are listed. Used on the server, where
 * `source` is already JSON-safe.
 */
export function pickFields(
  source: unknown,
  fields: ExposedFields,
): Record<string, unknown> | undefined {
  if (Object.keys(fields).length === 0) return undefined;
  const picked: Record<string, unknown> = {};
  for (const key of Object.keys(fields)) {
    if (hasOwn(source, key)) setOwn(picked, key, safeGet(source, key));
  }
  return picked;
}

export type FieldsResult =
  | { readonly data: Record<string, unknown> | undefined }
  | { readonly invalid: string };

/** Checks and copies the exposed fields of a received value. Never throws. */
export function readFields(source: unknown, fields: ExposedFields): FieldsResult {
  if (Object.keys(fields).length === 0) return { data: undefined };
  const data: Record<string, unknown> = {};
  for (const [key, check] of Object.entries(fields)) {
    // Own keys only, so a missing 'constructor' does not resolve to Object.prototype
    const present = hasOwn(source, key);
    const checked = runCheck(check, present ? safeGet(source, key) : undefined);
    if (!checked) return { invalid: key };
    if (present || checked.value !== undefined) setOwn(data, key, checked.value);
  }
  return { data };
}

function hasOwn(source: unknown, key: string): source is object {
  try {
    return (
      source !== null &&
      typeof source === 'object' &&
      Object.prototype.hasOwnProperty.call(source, key)
    );
  } catch {
    return false;
  }
}

/** The value to keep, or `undefined` if it fails the check. */
function runCheck(check: FieldCheck, value: unknown): { readonly value: unknown } | undefined {
  try {
    if (typeof check === 'string') return matchesName(check, value) ? { value } : undefined;
    if (Array.isArray(check)) return check.includes(value) ? { value } : undefined;

    // Before the function case: some libraries' schemas are callable
    if ('~standard' in check) {
      const result = check['~standard'].validate(value);
      // An async schema cannot be awaited here, so its value is not proven
      return 'value' in result && !result.issues ? { value: result.value } : undefined;
    }
    return (check as (value: unknown) => boolean)(value) ? { value } : undefined;
  } catch {
    return undefined;
  }
}

function matchesName(name: string, value: unknown): boolean {
  if (name.endsWith('?')) return value === undefined || matchesName(name.slice(0, -1), value);
  if (name.endsWith('[]')) {
    return Array.isArray(value) && value.every((item) => typeof item === name.slice(0, -2));
  }
  return typeof value === name;
}
