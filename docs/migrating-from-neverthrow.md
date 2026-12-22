# Migrating from neverthrow

Both libraries return failures as values, so most code keeps its shape. Three things change:

- **An error must be a defined one.** neverthrow accepts any value as an error, such as a string. Faultline accepts only errors made by `defineErrors`, because the tag, status and message are what the rest of the library works from. This is most of the work.
- **There is no `ResultAsync`.** An async function returns `Promise<Result>`, and `gen` replaces the chain.
- **`match` takes one handler per error** instead of one for all of them.

You can migrate one function at a time. See [Running both](#running-both).

## 1. Define the errors

```ts neverthrow
type UserError =
  | { type: 'NotFound'; userId: string }
  | { type: 'InvalidEmail'; email: string; reason: string };

const notFound = (userId: string): Result<User, UserError> => err({ type: 'NotFound', userId });
```

```ts
import { defineErrors, err, type Infer } from 'faultline';

const UserErrors = defineErrors('User', {
  NotFound: { status: 404, message: (data: { userId: string }) => `User ${data.userId} not found` },
  InvalidEmail: { status: 400, message: (data: { email: string; reason: string }) => `Invalid email: ${data.reason}` },
});
type UserError = Infer<typeof UserErrors>;

const notFound = (userId: string) => err(UserErrors.NotFound({ userId }));
```

The discriminant moves from `error.type` to `error._tag`, with the namespace in front (`'User.NotFound'`). The fields move under `error.data`.

Return types can usually be left out: the errors a function returns are inferred as a union.

## 2. Replace `ResultAsync`

Return `Promise<Result>`, and write the steps in `gen`:

```ts neverthrow
const checkout = (userId: string, cartId: string) =>
  findUser(userId)
    .andThen((user) => loadCart(cartId).map((cart) => ({ user, cart })))
    .andThen(({ user, cart }) => chargeCard(user, cart.total));
```

```ts
import { gen } from 'faultline';

const checkout = (userId: string, cartId: string) =>
  gen(async function* () {
    const user = yield* await findUser(userId);
    const cart = yield* await loadCart(cartId);
    return yield* await chargeCard(user, cart.total);
  });
```

If you use `safeTry`, change the name to `gen`, add `await` before a step that returns a promise, and return the value itself. `return ok(value)` also works.

## 3. Wrap code that throws

`fromThrowable` wraps a function. `attempt` runs one:

```ts neverthrow
const parseJson = fromThrowable(JSON.parse, () => ({ type: 'BadJson' as const }));
const parsed = parseJson(raw);

const created = await ResultAsync.fromPromise(db.users.create({ email }), (thrown) =>
  isUniqueViolation(thrown)
    ? { type: 'InvalidEmail' as const, email, reason: 'already registered' }
    : { type: 'Unexpected' as const, thrown },
);
```

```ts
import { attempt, attemptAsync } from 'faultline';

const parsed = attempt(() => JSON.parse(raw) as unknown);
// Result<unknown, System.Unexpected>

const created = await attemptAsync(() => db.users.create({ email }), {
  mapUnknown: (thrown) =>
    isUniqueViolation(thrown)
      ? UserErrors.InvalidEmail({ email, reason: 'already registered' })
      : undefined, // anything else is System.Unexpected, with the original as its cause
});
```

`attemptAsync` takes a function rather than a promise, so it also catches a throw that happens before the promise exists.

## 4. Handle each error

```ts neverthrow
const message = getUser(userId).match(
  (user) => `Hello ${user.name}`,
  (error) => (error.type === 'NotFound' ? 'No such user' : 'Something went wrong'),
);
```

```ts
const message = getUser(userId).match({
  ok: (user) => `Hello ${user.name}`,
  'User.NotFound': () => 'No such user',
});
```

Leaving out an error does not compile. To handle the rest together, as before, add `_: (error) => …`.

## Every method

| neverthrow | faultline |
|---|---|
| `ok(v)`, `err(e)` | The same, with a defined error |
| `r.isOk()`, `r.isErr()` | `isOk(r)`, `isErr(r)` |
| `.map`, `.mapErr`, `.andThen`, `.unwrapOr` | The same |
| `.match(onOk, onErr)` | `.match({ ok: onOk, _: onErr })`, or one handler per tag |
| `.orElse(fn)` | `.catchTag('User.NotFound', fn)`, once per error you recover from |
| `.andTee(fn)`, `.orTee(fn)` | `.tap(fn)`, `.tapError(fn)`. A throw inside `fn` is not swallowed |
| `.andThrough(fn)` | A step in `gen` whose value you ignore: `yield* check(user)` |
| `.asyncMap`, `.asyncAndThen`, `.asyncAndThrough` | A step in `gen` |
| `okAsync(v)`, `errAsync(e)` | `ok(v)`, `err(e)` from an `async` function |
| `ResultAsync<T, E>` | `Promise<Result<T, E>>` |
| `fromThrowable(fn, onThrow)` | `attempt(() => fn(…), { mapUnknown })` |
| `ResultAsync.fromPromise(promise, onThrow)` | `attemptAsync(() => promise, { mapUnknown })` |
| `fromSafePromise(promise)` | `ok(await promise)` |
| `safeTry` | `gen` |
| `Result.combineWithAllErrors(list)` | `all(list)`. The errors arrive as one `System.Combined`; list them with `flattenErrors` |
| `Result.combine(list)` | `all(list)`, which reports every error, not only the first |
| `ResultAsync.combine(list)` | `all(await Promise.all(list))` |
| `_unsafeUnwrap()` | `.unwrap()`, which throws the error itself |
| `_unsafeUnwrap()` and `_unsafeUnwrapErr()` in tests | `expectOk(r)` and `expectErr(r)` from `faultline/test` |
| `eslint-plugin-neverthrow` | `faultline/no-unused-result`, on in every preset of `eslint-plugin-faultline` |

`no-unused-result` reports a Result that nothing receives. It does not report one that is assigned to a variable and never checked.

## Running both

Convert where a migrated function meets one that is not. A neverthrow `Result` turns into a faultline one with `match`:

```ts
const user = legacyFindUser(id).match(
  (value) => ok(value),
  (error) => err(UserErrors.NotFound({ userId: error.userId })),
);
```

For a `ResultAsync`, `await` it first. Start with the functions that call nothing else, such as queries and validation, and work up to the routes.

## What you can use next

- [`toProblemDetails`](./server-and-client.md#send-a-response) replaces the function that maps errors to status codes.
- [`fromProblemDetails`](./server-and-client.md#handle-it-in-the-client) gives the client the same typed errors.
- [`transaction`](./transactions.md) rolls back when a step returns an error. With neverthrow, returning an `err` from a transaction callback commits it.
