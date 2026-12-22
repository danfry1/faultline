import {
  captureStack,
  constructWithoutStack,
  ERROR_FACTORY_META,
  ERROR_GROUP_META,
} from './error';
import type {
  AppError,
  ErrorFactoryRuntimeMeta,
  ErrorGroupRuntimeMeta,
} from './error';

export const ErrorOutput: unique symbol = Symbol.for('faultline.error-output');
export type ErrorOutputKey = typeof ErrorOutput;

/** Type-only key: nothing is stored under it. */
export declare const ReceivedOutput: unique symbol;

type LowerAlpha =
  | 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i' | 'j' | 'k' | 'l' | 'm'
  | 'n' | 'o' | 'p' | 'q' | 'r' | 's' | 't' | 'u' | 'v' | 'w' | 'x' | 'y' | 'z';
type UpperAlpha = Uppercase<LowerAlpha>;

/**
 * Type-level twin of `autoCodeFromTag`: 'User.NotFound' → 'USER_NOT_FOUND'.
 * Like the runtime, it only breaks between a lowercase and an uppercase letter
 * ('HTTPError' → 'HTTPERROR'). Tail-recursive, so long names stay within
 * TypeScript's instantiation limit.
 */
type TagToCode<
  Tag extends string,
  AfterLower extends boolean = false,
  Code extends string = '',
> = string extends Tag
  ? string
  : Tag extends `${infer C}${infer Rest}`
    ? C extends '.'
      ? TagToCode<Rest, false, `${Code}_`>
      : C extends LowerAlpha
        ? TagToCode<Rest, true, `${Code}${Uppercase<C>}`>
        : [AfterLower, C] extends [true, UpperAlpha]
          ? TagToCode<Rest, false, `${Code}_${C}`>
          : TagToCode<Rest, false, `${Code}${Uppercase<C>}`>
    : Code;

/** Auto-generates a code from namespace + key: User + NotFound → USER_NOT_FOUND */
type AutoCode<Ns extends string, Key extends string> = TagToCode<`${Ns}.${Key}`>;

function camelToScreamingSnake(s: string): string {
  return s.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
}

function autoCodeFromTag(tag: string): string {
  return tag.split('.').map(camelToScreamingSnake).join('_');
}

/** Derives a human-readable message from a tag: 'User.NotFound' → 'User not found' */
function autoMessageFromTag(tag: string): string {
  const words = tag
    .split('.')
    .map((part) => part.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase())
    .join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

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

/** The data fields that can be sent to a client unchanged. */
type ExposableKeys<Data> = {
  [K in keyof Data & string]-?: [NotJson<Data[K]>] extends [never] ? K : never;
}[keyof Data & string];

export interface ErrorDefinitionZeroArg<Code extends string = string> {
  readonly code?: Code;
  readonly status?: number;
  readonly message?: string;
}

export interface ErrorDefinitionWithData<
  Data,
  Code extends string = string,
  Exposed extends string = never,
> {
  readonly code?: Code;
  readonly status?: number;
  readonly message: (data: Data) => string;
  /** The `data` fields that `toProblemDetails` may send to a client. None by default. */
  readonly expose?: readonly Exposed[];
}

export type ErrorDefinition =
  | ErrorDefinitionZeroArg
  // oxlint-ignore-next-line typescript/no-explicit-any -- union member must accept all possible Data types
  | ErrorDefinitionWithData<any, string, string>;

/**
 * What a factory accepts, from the parameter of its `message` function:
 * none for `undefined`, optional if it may be `undefined`, otherwise required.
 */
export type FactoryArgs<Data> = 0 extends 1 & Data
  ? [data: Data]
  : [Data] extends [undefined]
    ? []
    : undefined extends Data
      ? [data?: Data]
      : [data: Data];

export interface ErrorFactory<
  Tag extends string,
  Code extends string,
  Data,
  Sent = undefined,
> {
  (...args: FactoryArgs<Data>): AppError<Tag, Code, Data>;
  readonly [ErrorOutput]: AppError<Tag, Code, Data>;
  readonly [ReceivedOutput]: AppError<Tag, Code, Sent>;
}

// oxlint-ignore-next-line typescript/no-explicit-any -- widest ErrorFactory type for overload implementation return
type AnyErrorFactory = ErrorFactory<string, string, any, any>;

/** The part of `Data` a client receives. */
type SentData<Data, Exposed extends string> = [Exposed] extends [never]
  ? undefined
  : Pick<NonNullable<Data>, Exposed & keyof NonNullable<Data>>;

type ExtractCode<D, Ns extends string = string, Key extends string = string> =
  D extends { readonly code: infer C extends string } ? C : AutoCode<Ns, Key>;

type FactoryFromDefinition<
  Tag extends string,
  Def,
> = Def extends ErrorDefinitionWithData<infer D, infer Code, infer Exposed>
  ? ErrorFactory<Tag, Code, D, SentData<D, Exposed>>
  : Def extends ErrorDefinitionZeroArg<infer Code>
    ? ErrorFactory<Tag, Code, undefined>
    : never;

export type Infer<T extends { readonly [ErrorOutput]: unknown }> = T[ErrorOutputKey];

/**
 * The error a client gets from `fromProblemDetails`: the same tag and code as
 * `Infer`, but only the `data` fields listed in `expose`.
 */
export type InferReceived<T extends { readonly [ReceivedOutput]: unknown }> =
  T[typeof ReceivedOutput];

/**
 * Constraint for error definitions in `defineErrors`. Uses `never` for callback parameter
 * types to prevent TypeScript from providing `any` contextual typing — this preserves
 * the user's explicit type annotations on `message` callbacks.
 *
 * By contravariance, `(data: X) => string` is assignable to `(data: never) => string`
 * for any X, so this constraint accepts all function signatures.
 */
type ErrorDefConstraint = {
  readonly code?: string;
  readonly status?: number;
  readonly message?: string | ((data: never) => string);
  readonly expose?: readonly string[];
};

/** Whether a status is a 4xx. A status only known as `number` is given the benefit of the doubt. */
type IsClientStatus<Status> = number extends Status
  ? true
  : `${Status & number}` extends `4${string}`
    ? true
    : false;

/**
 * Checks `expose`: known fields, that survive JSON, on an error with a 4xx status.
 * Other errors never send their data.
 */
type CheckExpose<Def> = Def extends { readonly expose: readonly string[] }
  ? Def extends { readonly message: (data: infer Data) => string; readonly status: infer Status }
    ? IsClientStatus<Status> extends true
      ? { readonly expose: readonly ExposableKeys<NonNullable<Data>>[] }
      : { readonly expose: 'expose needs a 4xx status' }
    : { readonly expose: 'expose needs a 4xx status and a message that takes data' }
  : unknown;

type ExposedOf<Def> = Def extends { readonly expose: readonly (infer Key extends string)[] }
  ? Key
  : never;

/** The normalized definition for what was passed to `defineError(s)`. */
type NormalizeDefinition<Def, Code extends string> =
  Def extends { readonly message: (data: infer Data) => string }
    ? ErrorDefinitionWithData<Data, Code, ExposedOf<Def>>
    : ErrorDefinitionZeroArg<Code>;

export type ErrorGroup<
  Namespace extends string,
  Defs extends Record<string, ErrorDefinition>,
> = {
  readonly [K in keyof Defs]: FactoryFromDefinition<
    `${Namespace}.${K & string}`,
    Defs[K]
  >;
} & {
  readonly [ErrorOutput]: {
    readonly [K in keyof Defs]: Infer<
      FactoryFromDefinition<`${Namespace}.${K & string}`, Defs[K]>
    >;
  }[keyof Defs];
  readonly [ReceivedOutput]: {
    readonly [K in keyof Defs]: InferReceived<
      FactoryFromDefinition<`${Namespace}.${K & string}`, Defs[K]>
    >;
  }[keyof Defs];
};

function attachFactoryMeta(
  factory: Function,
  meta: ErrorFactoryRuntimeMeta,
): void {
  Object.defineProperty(factory, ERROR_FACTORY_META, {
    value: meta,
    enumerable: false,
    configurable: false,
    writable: false,
  });
}

function attachGroupMeta(
  group: Record<string, unknown>,
  meta: ErrorGroupRuntimeMeta,
): void {
  Object.defineProperty(group, ERROR_GROUP_META, {
    value: meta,
    enumerable: false,
    configurable: false,
    writable: false,
  });
}

function renderMessage<Data>(
  message: string | ((data: Data) => string) | undefined,
  tag: string,
  data: Data,
): string {
  if (typeof message === 'function') {
    try {
      return message(data);
    } catch {
      // Malformed data must not replace the error being reported with a TypeError
      return autoMessageFromTag(tag);
    }
  }

  return message ?? autoMessageFromTag(tag);
}

/**
 * Defines a single error factory with a specific tag and optional data.
 *
 * Code is auto-generated from the tag (`'Api.NotFound'` → `'API_NOT_FOUND'`).
 * Provide an explicit `code` to override.
 *
 * @example
 * ```ts
 * const NotFound = defineError({
 *   tag: 'Api.NotFound',
 *   status: 404,
 *   message: (data: { id: string }) => `Resource ${data.id} not found`,
 * });
 * // NotFound({ id: '42' }).code === 'API_NOT_FOUND'
 * ```
 */
export function defineError<const Def extends ErrorDefConstraint & { readonly tag: string }>(
  definition: Def & CheckExpose<Def>,
): FactoryFromDefinition<
  Def['tag'],
  NormalizeDefinition<
    Def,
    Def extends { readonly code: infer C extends string } ? C : TagToCode<Def['tag']>
  >
> {
  // The factory is built dynamically; its shape matches the computed type
  return createFactory(definition as RuntimeDefinition) as never;
}

interface RuntimeDefinition {
  readonly tag: string;
  readonly code?: string;
  readonly status?: number;
  // oxlint-ignore-next-line typescript/no-explicit-any -- must accept all data types
  readonly message?: string | ((data: any) => string);
  readonly expose?: readonly string[];
}

function createFactory(definition: RuntimeDefinition): AnyErrorFactory {
  const code = definition.code ?? autoCodeFromTag(definition.tag);
  const hasMessageFn = typeof definition.message === 'function';

  const factory = (...args: unknown[]): AppError => {
    // Extra arguments are ignored rather than rejected: factories get passed as callbacks
    // (`mapUnknown: Errors.Failed`), and throwing here would replace the error being reported.
    const data = hasMessageFn ? args[0] : undefined;

    const error = constructWithoutStack({
      tag: definition.tag,
      code,
      data,
      status: definition.status,
      message: renderMessage(definition.message, definition.tag, data),
      name: definition.tag,
      expose: definition.expose,
    });
    captureStack(error, factory);
    return error;
  };

  attachFactoryMeta(factory, {
    tag: definition.tag,
    code,
    ...(definition.status !== undefined ? { status: definition.status } : {}),
    ...(definition.expose !== undefined ? { expose: definition.expose } : {}),
  });

  // Overload implementation: factory closure matches AnyErrorFactory shape, cast satisfies return type
  return factory as AnyErrorFactory;
}

/**
 * Defines a group of related error factories under a shared namespace.
 *
 * Two forms per definition:
 * - **With data**: annotate the message data param — it becomes the factory input type
 * - **Zero-arg**: just `{}` or `{ status: 401 }` — factory takes no arguments
 *
 * Code is auto-generated as `NAMESPACE_KEY_SCREAMING_SNAKE_CASE` when omitted.
 * Provide an explicit `code` to override.
 *
 * `expose` lists the data fields a client may see. `toProblemDetails` sends
 * them, and `fromProblemDetails` restores them as a typed error.
 *
 * @example
 * ```ts
 * const UserErrors = defineErrors('User', {
 *   NotFound: {
 *     status: 404,
 *     message: (data: { userId: string }) => `User ${data.userId} not found`,
 *     expose: ['userId'],
 *   },
 *   Unauthorized: { status: 401 },
 * });
 * // UserErrors.NotFound has code 'USER_NOT_FOUND'
 * // UserErrors.Unauthorized has code 'USER_UNAUTHORIZED'
 *
 * throw UserErrors.NotFound({ userId: '42' });
 * ```
 */
export function defineErrors<
  Namespace extends string,
  const Defs extends Record<string, ErrorDefConstraint>,
>
(
  namespace: Namespace,
  definitions: Defs & { readonly [K in keyof Defs]: CheckExpose<Defs[K]> },
): ErrorGroup<Namespace, {
  [K in keyof Defs]: NormalizeDefinition<Defs[K], ExtractCode<Defs[K], Namespace, K & string>>;
}> {
  const group: Record<string, unknown> = {};
  const tags: string[] = [];

  for (const [key, definition] of Object.entries(definitions as Defs)) {
    const tag = `${namespace}.${key}`;
    tags.push(tag);
    group[key] = createFactory({ ...definition, tag } as RuntimeDefinition);
  }

  attachGroupMeta(group, {
    namespace,
    tags,
  });

  // Return type narrowing: dynamically built group object matches ErrorGroup shape, cast to parameterized return type
  return group as ReturnType<typeof defineErrors<Namespace, Defs>>;
}
