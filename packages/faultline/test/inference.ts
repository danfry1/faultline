/**
 * Compile-time tests, checked by `tsc`: inference across un-annotated Result unions,
 * and agreement between type-level and runtime error codes. Codes are compared with
 * the runtime in hardening.test.ts.
 */
import {
  all, defineError, defineErrors, flattenErrors, fetchResult, fromClientResult, fromErrorResponse, fromProblemDetails, retry, throws, toClientResult, toErrorResponse, toResponse, transaction, type TypedPromise, toProblemDetails, type CombinedAppError, type StandardSchema, err, isErr, isOk, ok, fromUnknown,
  attempt, attemptAsync, defineBoundary, deserializeResult, gen, isErrorTag, narrowError, serializeResult,
  type AppError, type Infer, type InferReceived, type Result, type ResultOk, type UnexpectedError,
} from '../src/index';

type Equal<A, B> =
  (<X>() => X extends A ? 1 : 2) extends (<X>() => X extends B ? 1 : 2) ? true : false;
type Expect<T extends true> = T;

const Errors = defineErrors('T', {
  A: {},
  B: { message: (d: { id: string }) => d.id },
  HTTPError: {},
  OAuth2Failed: {},
  ThisIsAnExtremelyLongErrorNameThatSomebodyMightReasonablyWrite: {},
});
type A = Infer<typeof Errors.A>;
type B = Infer<typeof Errors.B>;

// === Codes ===
export type _codes = [
  Expect<Equal<Infer<typeof Errors.HTTPError>['code'], 'T_HTTPERROR'>>,
  Expect<Equal<Infer<typeof Errors.OAuth2Failed>['code'], 'T_OAUTH2FAILED'>>,
  Expect<Equal<
    Infer<typeof Errors.ThisIsAnExtremelyLongErrorNameThatSomebodyMightReasonablyWrite>['code'],
    'T_THIS_IS_AN_EXTREMELY_LONG_ERROR_NAME_THAT_SOMEBODY_MIGHT_REASONABLY_WRITE'
  >>,
];

// === A function with no return annotation and several failures ===
function load(n: number) {
  if (n === 1) return err(Errors.A());
  if (n === 2) return err(Errors.B({ id: '' }));
  return ok(n);
}

export const viaMethod = load(1).match({
  ok: (v) => v + 1,
  'T.A': () => 2,
  'T.B': (e) => e.data.id.length,
});
export const viaFunction = load(1).match({ ok: (v) => v + 1, _: (e) => e._tag.length });
export type _match = [
  Expect<Equal<typeof viaMethod, number>>,
  Expect<Equal<typeof viaFunction, number>>,
];

// @ts-expect-error 'T.B' is not handled
load(1).match({ ok: () => 1, 'T.A': () => 2 });
declare const maybeHandled: { ok: () => number; 'T.A': () => number; 'T.B'?: () => number };
// @ts-expect-error 'T.B' may be absent
load(1).match(maybeHandled);
declare const maybeWildcard: { ok: () => number; _?: () => number };
// @ts-expect-error '_' may be absent
load(1).match(maybeWildcard);
// @ts-expect-error 'T.Typo' is not a possible tag
load(1).match({ ok: () => 1, 'T.A': () => 2, 'T.B': () => 3, 'T.Typo': () => 4 });
// @ts-expect-error 'T.Typo' is not a possible tag, with handlers of different types
load(1).match({ ok: () => 1, 'T.A': () => 'a', 'T.B': () => null, 'T.Typo': () => 4 });

// Handlers may return different types
export const mixed = load(1).match({
  ok: (v) => ({ v }),
  'T.A': () => null,
  'T.B': (e) => e.data.id,
});
export type _mixed = Expect<Equal<typeof mixed, string | null | { v: number }>>;

// Handlers are typed by where the result is used
type Response = { kind: 'a'; n: number } | { kind: 'b' };
export const respond = (): Response =>
  load(1).match({ ok: (v) => ({ kind: 'a', n: v }), _: () => ({ kind: 'b' }) });

// === Assignability and narrowing ===
export const annotated: Result<number, A | B> = load(1);
// @ts-expect-error T.B would be lost
export const tooNarrow: Result<number, A> = load(1);

export function propagate(): Result<string, A | B> {
  const loaded = load(1);
  if (isErr(loaded)) return loaded;
  return ok(loaded.value.toFixed());
}

export function byTag(result: Result<number, A | B>): string | undefined {
  return isErr(result) && result.error._tag === 'T.B' ? result.error.data.id : undefined;
}

export function generic<T, E extends AppError>(result: Result<T, E>, fallback: T): T {
  if (isErr(result)) {
    const error: E = result.error;
    throw error;
  }
  const tapped: Result<T, E> = result.tap(() => {});
  return isOk(tapped) ? tapped.value : fallback;
}

// === Composition ===
declare const text: Result<string, B>;
export const chained = text.andThen((s) => load(s.length));
export const recovered = load(1).catchTag('T.B', (e) => ok(e.data.id));
export const collected = all([load(1), text] as const);
export type _composition = [
  Expect<Equal<typeof chained, Result<number, A | B>>>,
  Expect<Equal<typeof recovered, Result<string | number, A>>>,
];

// An AppError of any tag passes through fromUnknown, so it must not claim System.Unexpected
declare const thrown: unknown;
// @ts-expect-error the tag is not known
export const tag: 'System.Unexpected' = fromUnknown(thrown)._tag;

// === Early returns: the value type of a failed step does not join the success type ===
interface User { name: string }
declare function findUser(): Result<User, A>;
declare function charge(user: User): Promise<Result<number, B>>;

async function checkout() {
  const user = findUser();
  if (isErr(user)) return user;
  const charged = await charge(user.value);
  if (isErr(charged)) return charged;
  return ok({ user: user.value.name, amount: charged.value });
}
export async function useCheckout() {
  const result = await checkout();
  const view = result.match({ ok: (v) => v, 'T.A': () => null, 'T.B': (e) => e.data.id });
  type _view = Expect<Equal<typeof view, { user: string; amount: number } | string | null>>;
  const both = all([result, findUser()] as const);
  type _both = Expect<Equal<
    typeof both extends Result<infer V, AppError> ? V : never,
    readonly [{ user: string; amount: number }, User]
  >>;
  return [view, both] as unknown as [_view, _both];
}

// === Factory arguments ===
const Args = defineErrors('Args', {
  Any: { message: (d: any) => d.a },
  Static: { message: () => 'static' },
  Undefined: { message: (_d: undefined) => 'u' },
  Optional: { message: (d?: { id: string }) => d?.id ?? 'none' },
});
Args.Any({ a: 1 });
Args.Static();
Args.Undefined();
Args.Optional();
Args.Optional({ id: '1' });
// @ts-expect-error data is required
Args.Any();
// @ts-expect-error data is required
Errors.B();

// === attempt ===
export const parsed = attempt(() => JSON.parse('1') as unknown);
attempt(() => JSON.parse('1'));
attempt((): never => { throw new Error('x'); });
// @ts-expect-error a rejection would go unhandled; use attemptAsync
attempt(async () => 1);
// @ts-expect-error a rejection would go unhandled; use attemptAsync
attempt(async () => 1, { mapUnknown: Errors.A });

type Tags<R> = Awaited<R> extends infer X ? (X extends { error: AppError<infer Tag> } ? Tag : never) : never;
declare const signal: AbortSignal;
declare const maybeSignal: AbortSignal | undefined;
export const plain = attemptAsync(async () => 1);
export const mapped = attemptAsync(async () => 1, { mapUnknown: Errors.A });
export const declining = attempt(() => 1, { mapUnknown: (t) => (t === 1 ? Errors.A() : undefined) });
export const abortable = attemptAsync((s) => fetch('/', { signal: s }), { signal, mapUnknown: Errors.A });
export const maybeAbortable = attemptAsync(async () => 1, { signal: maybeSignal });
export const keptOne = attemptAsync(async () => 1, { errors: Errors.A });
export const keptGroups = attempt(() => 1, { errors: [Errors.A, defineErrors('U', { C: {}, D: {} })] });
export const keptOrMapped = attemptAsync(async () => 1, { errors: [Errors.A], mapUnknown: Errors.HTTPError, signal });
// @ts-expect-error an error is not a definition
attempt(() => 1, { errors: Errors.A() });
export type _attempts = [
  Expect<Equal<Tags<typeof keptOne>, 'T.A' | 'System.Unexpected'>>,
  Expect<Equal<Tags<typeof keptGroups>, 'T.A' | 'U.C' | 'U.D' | 'System.Unexpected'>>,
  Expect<Equal<Tags<typeof keptOrMapped>, 'T.A' | 'T.HTTPError' | 'System.Cancelled' | 'System.Timeout'>>,
  Expect<Equal<typeof plain, Promise<Result<number, UnexpectedError>>>>,
  Expect<Equal<Tags<typeof mapped>, 'T.A'>>,
  Expect<Equal<Tags<typeof declining>, 'T.A' | 'System.Unexpected'>>,
  Expect<Equal<Tags<typeof abortable>, 'T.A' | 'System.Cancelled' | 'System.Timeout'>>,
  Expect<Equal<Tags<typeof maybeAbortable>, 'System.Unexpected' | 'System.Cancelled' | 'System.Timeout'>>,
];

// === gen ===
const syncGen = gen(function* () {
  const user = yield* findUser();
  const n = yield* load(user.name.length);
  if (n > 3) return err(Errors.HTTPError());
  return { user, n };
});
const asyncGen = gen(async function* () {
  const user = yield* findUser();
  const amount = yield* await charge(user);
  return amount.toFixed();
});
const forwarded = gen(function* () { return load(yield* text.map((s) => s.length)); });
const infallible = gen(function* () { return 1; });
const parsedAny = gen(function* () { return JSON.parse('1'); });
export type _gen = [
  Expect<Equal<ResultValueOf<typeof syncGen>, { user: User; n: number }>>,
  Expect<Equal<Tags<typeof syncGen>, 'T.A' | 'T.B' | 'T.HTTPError'>>,
  Expect<Equal<ResultValueOf<Awaited<typeof asyncGen>>, string>>,
  Expect<Equal<Tags<typeof asyncGen>, 'T.A' | 'T.B'>>,
  Expect<Equal<typeof forwarded, Result<number, A | B>>>,
  Expect<Equal<typeof infallible, Result<number, never>>>,
  Expect<Equal<ResultValueOf<typeof parsedAny>, any>>,
];
type ResultValueOf<R> = R extends { readonly _type: 'ok'; readonly value: infer T } ? T : never;
export const annotatedGen = (): Promise<Result<string, A | B>> => asyncGen;
// @ts-expect-error T.B is missing from the annotation
export const incompleteGen = (): Promise<Result<string, A>> => asyncGen;

// === Open error types need a wildcard ===
// @ts-expect-error any tag is possible
deserializeResult('x').match({ ok: () => 'done' });
deserializeResult('x').match({ ok: () => 'done', _: () => 'failed' });

// === Generic code can use the wildcard form ===
export function toStatus<T, E extends AppError>(result: Result<T, E>): number {
  return result.match({ ok: () => 200, _: (error) => error.status ?? 500 });
}
export function describeResult<T, E extends AppError>(result: Result<T, E>) {
  return result.match({ ok: (value) => ({ value }), _: (error) => error.message });
}

// === Tags held in a union-typed variable ===
declare const eitherTag: 'T.A' | 'T.B';
// @ts-expect-error only one of the two is handled
export const unhandled: Result<number> = load(1).catchTag(eitherTag, () => ok(1));

// === isErrorTag with a group, fromUnknown with any, serialized data ===
export function groupTag(e: unknown): Infer<typeof Errors> | undefined {
  return isErrorTag(e, Errors) ? e : undefined;
}
declare const anything: any;
export type _fromAny = Expect<Equal<ReturnType<typeof fromAny>, AppError>>;
export const fromAny = () => fromUnknown(anything);
// @ts-expect-error a serialized Date is a string, so data has no known type
Errors.B({ id: '1' }).toJSON().data.id;

// === Boundaries ===
defineBoundary({ name: 'ok', from: Errors.A, to: Args, map: { 'T.A': () => Args.Static() } });
defineBoundary({
  name: 'wrong destination',
  from: Errors.A,
  to: Args,
  // @ts-expect-error T.B is not an Args error
  map: { 'T.A': () => Errors.B({ id: '1' }) },
});
defineBoundary({
  name: 'unknown tag',
  from: Errors.A,
  // @ts-expect-error T.Typo is not a source tag
  map: { 'T.A': () => Args.Static(), 'T.Typo': () => Args.Static() },
});

// === expose and fromProblemDetails ===
interface Address { readonly city: string; readonly tags?: readonly string[] }
interface Tree { readonly children: readonly Tree[] }
declare const dateSchema: StandardSchema<Date>;
const Wire = defineErrors('Wire', {
  Invalid: {
    status: 422,
    message: (d: { field: string; address: Address; attempted: string; at: Date }) => d.field,
    expose: { field: 'string', address: (v): v is Address => v !== null },
  },
  Hidden: { status: 404, message: (d: { secret: string }) => d.secret },
  Plain: { status: 401 },
});
const received = fromProblemDetails({}, [Wire]);
export type _wire = [
  Expect<Equal<
    Extract<typeof received, { _tag: 'Wire.Invalid' }>['data'],
    Pick<{ field: string; address: Address; attempted: string; at: Date }, 'field' | 'address'>
  >>,
  // Not exposed, so the client type does not claim it
  Expect<Equal<Extract<typeof received, { _tag: 'Wire.Hidden' }>['data'], undefined>>,
  Expect<Equal<
    (typeof received)['_tag'],
    'Wire.Invalid' | 'Wire.Hidden' | 'Wire.Plain' | 'System.Combined' | 'System.Unexpected'
  >>,
  // The server-side type is unaffected
  Expect<Equal<Parameters<typeof Wire.Invalid>[0]['at'], Date>>,
  Expect<Equal<ReturnType<typeof Wire.Invalid>['code'], 'WIRE_INVALID'>>,
];
export const responses = async () => {
  const fromResponse = await fromErrorResponse(new Response(), [Wire]);
  toErrorResponse(Wire.Plain());
  // @ts-expect-error it was defined without a status
  toErrorResponse(defineErrors('Wire', { Forgotten: {} }).Forgotten());
  // @ts-expect-error a Result is not an error
  toErrorResponse(ok(1));
  return fromResponse satisfies typeof received;
};
// === Results sent to a client ===
declare const anyFailure: Result<number, AppError>;
declare const outcome: Result<{ id: string }, ReturnType<typeof Wire.Plain> | ReturnType<typeof Wire.Hidden> | UnexpectedError>;
export const sentResults = (): void => {
  const sent = toClientResult(outcome);
  const read = fromClientResult(sent, Wire);
  // A framework that maps the type may lose which errors it had
  const mapped = fromClientResult(sent as { ok: true; value: string } | { ok: false; problem: never }, Wire.Plain);
  fromClientResult(sent, [Wire.Plain, Wire.Hidden]);
  // @ts-expect-error Wire.Hidden is not listed
  fromClientResult(sent, Wire.Plain);
  // @ts-expect-error the members of a combined error have to be listed as well
  fromClientResult(toClientResult(all([outcome, outcome])), [Wire.Plain]);
  fromClientResult(toClientResult(all([outcome, outcome])), Wire);
  // A success, and an error of any type, have nothing to list
  fromClientResult(toClientResult(ok(1)), []);
  fromClientResult(toClientResult(anyFailure), Wire.Plain);
  // @ts-expect-error it was defined without a status
  toClientResult(err(Errors.A()));
  // @ts-expect-error an error is not a Result
  toClientResult(Wire.Plain());
  // Without the library, the object can be read as it is
  const title = sent.ok ? sent.value.id : sent.problem.title;
  title satisfies string;
  read satisfies Result<{ id: string }, typeof received>;
  mapped satisfies Result<string, AppError>;
};
type Fetched<R> = R extends Promise<Result<infer T, infer E>> ? [T, E extends { _tag: infer Tag } ? Tag : never] : never;
declare const isAddress: (value: unknown) => value is Address;
const bare = () => fetchResult('/');
const typed = () => fetchResult('/', { errors: Wire.Invalid, data: isAddress, signal: AbortSignal.timeout(1) });
const schema = () => fetchResult('/', { method: 'POST', data: dateSchema });
export type _fetched = [
  Expect<Equal<Fetched<ReturnType<typeof bare>>, [unknown, 'System.Unexpected']>>,
  Expect<Equal<
    Fetched<ReturnType<typeof typed>>,
    [Address, 'Wire.Invalid' | 'System.Unexpected' | 'System.Combined' | 'System.Cancelled' | 'System.Timeout']
  >>,
  Expect<Equal<Fetched<ReturnType<typeof schema>>, [Date, 'System.Unexpected']>>,
];
// @ts-expect-error a function that proves nothing about the type
export const unproven = () => fetchResult<Address>('/', { data: (value) => value !== null });
const one = fromProblemDetails({}, Wire.Invalid);
export type _one = Expect<Equal<Exclude<(typeof one)['_tag'], `System.${string}`>, 'Wire.Invalid'>>;
defineErrors('Ok', {
  Recursive: { status: 400, message: (d: { tree: Tree }) => String(d), expose: { tree: (v): v is Tree => v !== null } },
  Server: { status: 503, message: (d: { host: string; retryAfter: number }) => d.host, expose: { retryAfter: 'number' } },
  MessageOnly: { status: 503, message: (d: { host: string }) => d.host, expose: {} },
  Static: { status: 503, message: 'Back soon', expose: {} },
  AnyStatus: { status: 400 as number, message: (d: { id: string }) => d.id, expose: { id: 'string' } },
  Named: {
    status: 400,
    message: (d: { n: number; b: boolean; list: string[]; opt?: number; optList?: readonly boolean[]; sort: 'asc' | 'desc'; one: 1 | 2; when: Date; extra: string }) => String(d),
    expose: {
      n: 'number', b: 'boolean', list: 'string[]', opt: 'number?', optList: 'boolean[]?', sort: ['asc', 'desc'], one: [2, 1],
      // A schema may turn the string JSON made back into a Date
      when: dateSchema,
    },
  },
});
defineErrors('Bad', {
  // @ts-expect-error not a field of data
  Typo: { status: 400, message: (d: { id: string }) => d.id, expose: { idd: 'string' } },
  // @ts-expect-error a Date arrives as a string
  Date: { status: 400, message: (d: { at: Date }) => String(d.at), expose: { at: (v: unknown): v is Date => true } },
  // @ts-expect-error nested values count too
  Nested: { status: 400, message: (d: { a: { n: bigint }[] }) => String(d), expose: { a: (v: unknown): v is { n: bigint }[] => true } },
  // @ts-expect-error neither a 4xx nor a 5xx, so it is sent as a bare 500
  Redirect: { status: 302, message: (d: { to: string }) => d.to, expose: { to: 'string' } },
  // @ts-expect-error no status means a bare 500
  NoStatus: { message: (d: { host: string }) => d.host, expose: { host: 'string' } },
  // @ts-expect-error there is no data
  NoData: { status: 400, expose: { x: 'string' } },
  // @ts-expect-error a fixed message has no data either
  FixedMessage: { status: 503, message: 'm', expose: { x: 'string' } },
  // @ts-expect-error the check is for another type
  Wrong: { status: 400, message: (d: { id: string }) => d.id, expose: { id: 'number' } },
  // @ts-expect-error the check may be for another type
  Unsure: { status: 400, message: (d: { id: string }) => d.id, expose: { id: 'string' as 'string' | 'number' } },
  // @ts-expect-error the client would believe any string is 'asc' | 'desc'
  Wide: { status: 400, message: (d: { sort: 'asc' | 'desc' }) => d.sort, expose: { sort: 'string' } },
  // @ts-expect-error the client would reject 'desc'
  Incomplete: { status: 400, message: (d: { sort: 'asc' | 'desc' }) => d.sort, expose: { sort: ['asc'] } },
  // @ts-expect-error the field may be absent
  Optional: { status: 400, message: (d: { id?: string }) => String(d.id), expose: { id: 'string' } },
  // @ts-expect-error the schema produces another type
  Schema: { status: 400, message: (d: { id: string }) => d.id, expose: { id: dateSchema } },
});
// @ts-expect-error same rules for a single error
defineError({ tag: 'Bad.One', status: 400, message: (d: { id: string }) => d.id, expose: { x: 'string' } });
export const single = defineError({ tag: 'Ok.One', code: 'ONE', status: 400, message: (d: { id: string }) => d.id, expose: { id: 'string' } });
// A defined status can be used without a check, as in `new Response(null, { status })`
export const definedStatus: 400 = single({ id: '1' }).status;
export type _single = Expect<Equal<InferReceived<typeof single>, AppError<'Ok.One', 'ONE', Pick<{ id: string }, 'id'>, 400>>>;

// === flattenErrors ===
const flat = flattenErrors(received);
export type _flat = Expect<Equal<
  (typeof flat)[number]['_tag'],
  'Wire.Invalid' | 'Wire.Hidden' | 'Wire.Plain' | 'System.Unexpected'
>>;

// === A forgotten status does not compile ===
const NoStatus = defineErrors('Domain', { Banned: {}, Gone: { status: 410 } });
export type _status = [
  Expect<Equal<Infer<typeof NoStatus.Gone>['status'], 410>>,
  Expect<Equal<Infer<typeof NoStatus.Banned>['status'], undefined>>,
];
declare const domain: Infer<typeof NoStatus>;
declare const combined: CombinedAppError<Infer<typeof NoStatus.Banned>>;
declare const wide: AppError;
declare const caught: unknown;
// @ts-expect-error Domain.Banned has no status
toProblemDetails(domain);
// @ts-expect-error nor does the member of a combined error
toProblemDetails(combined);
// @ts-expect-error withContext keeps the type
toProblemDetails(NoStatus.Banned().withContext({}));
toProblemDetails(NoStatus.Gone());
toProblemDetails(received);
toProblemDetails(wide);
toProblemDetails(caught);
toProblemDetails(anything);
// A shared helper takes AppError; every specific Result is assignable to it
export function reply(result: Result<unknown, AppError>): number {
  return result.match({ ok: () => 200, _: (error) => toProblemDetails(error).status });
}
reply(load(1));

// === throws ===
const findThing = throws([Errors.A, Errors.B], async (id: string, limit?: number) => ({ id, limit }));
const identity = throws(Errors, async <T>(value: T) => value);
const throwsChain = findThing('1').then((thing) => thing.id).finally(() => {});
export type _throws = [
  Expect<Equal<typeof findThing, (id: string, limit?: number) => TypedPromise<{ id: string; limit: number | undefined }, A | B>>>,
  Expect<Equal<typeof throwsChain, TypedPromise<string, A | B>>>,
  Expect<Equal<Awaited<ReturnType<typeof findThing>>['id'], string>>,
];
export const kept: Promise<number> = identity(1);
export const asPromise: Promise<{ id: string }> = findThing('1');
void findThing('1').catch((e) => (isErrorTag(e, Errors.B) ? e.data.id : e.message));
export const handledBoth: Promise<string | number> = findThing('1').then((t) => t.id, (e) => e.message.length);
// @ts-expect-error a synchronous function throws before there is a promise
throws(Errors.A, () => 1);
// @ts-expect-error not an error definition
throws({}, async () => 1);

// === transaction ===
interface Tx { insert(v: string): Promise<void> }
// The shapes of drizzle, Prisma and a synchronous driver
declare const drizzle: { transaction<T>(work: (tx: Tx) => Promise<T>, config?: { level: string }): Promise<T> };
declare const prisma: {
  $transaction<P extends Promise<unknown>[]>(list: [...P]): Promise<unknown[]>;
  $transaction<T>(work: (tx: Tx) => Promise<T>, options?: { timeout?: number }): Promise<T>;
};
declare const sqlite: { transaction<A extends unknown[], T>(work: (...args: A) => T): (...args: A) => T };
declare const syncDb: { transaction<T>(work: (tx: { get(): string }) => T): T };
declare const cond: boolean;
const viaDrizzle = transaction((settle) =>
  drizzle.transaction(async (tx) => {
    await tx.insert('a');
    if (cond) return settle(err(Errors.A()));
    return settle(ok(1));
  }, { level: 'serializable' }),
);
const viaPrisma = transaction((settle) =>
  prisma.$transaction((tx) => settle(gen(async function* () {
    await tx.insert('a');
    if (cond) return err(Errors.B({ id: '1' }));
    return yield* load(1);
  })), { timeout: 5 }),
);
const viaSqlite = transaction((settle) => sqlite.transaction(() => settle(cond ? err(Errors.A()) : ok(1)))());
const viaSync = transaction((settle) => syncDb.transaction((tx) => settle(ok(tx.get()))));
export type _transaction = [
  Expect<Equal<ResultValueOf<Awaited<typeof viaDrizzle>>, number>>,
  Expect<Equal<Tags<typeof viaDrizzle>, 'T.A'>>,
  Expect<Equal<ResultValueOf<Awaited<typeof viaPrisma>>, number>>,
  Expect<Equal<Tags<typeof viaPrisma>, 'T.A' | 'T.B'>>,
  Expect<Equal<Tags<typeof viaSqlite>, 'T.A'>>,
  Expect<Equal<ResultValueOf<typeof viaSync>, string>>,
];
// @ts-expect-error without settle, an err would commit
transaction(() => drizzle.transaction(async () => (cond ? err(Errors.A()) : ok(1))));
// @ts-expect-error one forgotten path is enough
transaction((settle) => drizzle.transaction(async () => (cond ? err(Errors.A()) : settle(ok(1)))));

// A whole Result, inferred as a union of several, given to a function that is generic in it
const several = async () => {
  if (cond) return err(Errors.A());
  if (!cond) return err(Errors.B({ id: '1' }));
  return ok({ n: 1 });
};
declare function logged<R extends Result<unknown, AppError>>(name: string, run: () => Promise<R>): Promise<R>;
const passed = logged('several', several);
const serialized = serializeResult(await several());
export type _wholeResult = [
  Expect<Equal<typeof passed, ReturnType<typeof several>>>,
  Expect<Equal<Extract<typeof serialized, { _type: 'ok' }>['value'], { n: number }>>,
];

// === retry ===
const retried = retry(several, { on: Errors.A });
const retriedWithSignal = retry(async (signal) => {
  const _signal: AbortSignal = signal;
  return cond ? err(Errors.B({ id: '1' })) : ok(1);
}, {
  on: (error) => error.data.id === '1',
  delay: (error, attempt) => error.data.id.length * attempt,
  signal: AbortSignal.timeout(1),
});
// `delay` gets the errors that are named, so there is no tag to check
retry(several, { on: Errors.B, delay: (error) => error.data.id.length });
retry(several, { on: [Errors.B], delay: (error, attempt) => error.data.id.length * attempt });
retry((): Promise<Result<number, AppError>> => Promise.reject(), { on: Errors.B, delay: (error) => error.data.id.length });
// @ts-expect-error A has no data
retry(several, { on: Errors, delay: (error) => error.data.id.length });
export type _retry = [
  Expect<Equal<Tags<typeof retried>, 'T.A' | 'T.B'>>,
  Expect<Equal<ResultValueOf<Awaited<typeof retried>>, { n: number }>>,
  Expect<Equal<Tags<typeof retriedWithSignal>, 'T.B' | 'System.Cancelled' | 'System.Timeout'>>,
];
// Part of a group, several errors, a function that is not async, and errors that are not known
retry(several, { on: Errors });
retry(several, { on: [Errors.A, Errors.B] });
retry(() => (cond ? err(Errors.A()) : ok(1)), { on: Errors.A, attempts: 5, delay: 0 });
retry((): Promise<Result<number, AppError>> => Promise.reject(), { on: Errors.A });
// @ts-expect-error it never fails with this error
retry(several, { on: Errors.HTTPError });
// @ts-expect-error neither does it with the second one
retry(several, { on: [Errors.A, Errors.HTTPError] });
// @ts-expect-error which errors are worth another attempt has to be said
retry(several, {});
// @ts-expect-error a function that throws does not return a Result
retry(async () => 1, { on: Errors.A });

// --- Generic functions can pass their own type parameters on ---

export const genericSend = <T, E extends AppError>(result: Result<T, E>) =>
  isErr(result) ? toErrorResponse(result.error) : result.value;
export const genericUnknown = <E extends AppError>(error: E) => fromUnknown(error);
export const genericNarrow = <T>(thrown: T) => narrowError(thrown, Errors);
export const genericAttempt = <T>(fn: () => T) => attempt(fn);
export const genericResult = <T, E extends AppError>(result: Result<T, E>) =>
  // @ts-expect-error a Result is still not an error
  toErrorResponse(result);
export const genericAsync = <T>(fn: () => Promise<T>) =>
  // @ts-expect-error a promise is still not caught
  attempt(fn);
declare const maybeAsync: () => number | Promise<number>;
// @ts-expect-error one of the two could reject
attempt(maybeAsync);
export const genericResponse = <T, E extends AppError>(result: Result<T, E>) => toResponse(result);
export const genericClientResult = <T, E extends AppError>(result: Result<T, E>) => toClientResult(result);

export const fromPromise = Promise.resolve(1).then(ok);
// An overload for `ok()` would make this `unknown`
export type _ok = [
  Expect<Equal<typeof fromPromise, Promise<ResultOk<number>>>>,
];
