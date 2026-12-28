# Results

A `Result` is a return value that is either a success or an error. The compiler then knows every way a function can fail, and callers cannot forget one.

## Return a Result

```ts
import { err, ok } from 'faultline';

function getUser(id: string) {
  const user = db.get(id);
  if (!user) return err(UserErrors.NotFound({ userId: id }));
  return ok(user);
}
// Result<User, User.NotFound>, inferred
```

An async function returns `Promise<Result>`. There is no separate async type. When there is nothing to return, write `ok(undefined)`.

Write the type out where you want it checked: `Result<User, Infer<typeof UserErrors.NotFound>>`.

## Read it

Check it like any other value:

```ts
import { isErr } from 'faultline';

const result = getUser(id);

if (isErr(result)) {
  result.error._tag; // 'User.NotFound'
  result.error.data.userId; // string
  return;
}

const user = result.value; // User
```

Or handle each case. Leaving one out does not compile:

```ts
result.match({
  ok: (user) => `Updated ${user.name}`,
  'User.NotFound': (e) => `No user ${e.data.userId}`,
  'User.InvalidEmail': (e) => `Bad email: ${e.data.reason}`,
});
```

Add `_: (error) => …` to handle the remaining errors together.

## Several steps

`gen` runs steps in order:

```ts
import { gen, err } from 'faultline';

const checkout = (userId: string, cartId: string) =>
  gen(async function* () {
    const user = yield* await findUser(userId);
    const cart = yield* await loadCart(cartId);
    if (cart.total === 0) return err(CartErrors.Empty());

    const charge = yield* await chargeCard(user, cart.total);
    return { user, charge };
  });
// Promise<Result<{ user: User; charge: Charge }, User.NotFound | Cart.NotFound | Cart.Empty | Payment.Declined | Payment.Unavailable>>
```

`yield*` unwraps a success and stops at the first error, which `gen` returns. The error types of every step are collected for you. Steps without I/O work the same way with `function*` and no `await`. `finally` blocks run when a step fails.

Run independent steps concurrently with `all`:

```ts
import { all } from 'faultline';

const loaded = all(await Promise.all([findUser(userId), loadCart(cartId)]));
// Result<readonly [User, Cart], System.Combined>
```

**Exceptions are not errors.** A throw inside `gen`, or in a function passed to `.map()`, propagates like any other exception. Results are for failures you expect; a bug should still crash loudly. Wrap calls that throw in `attempt`.

## Collect every error

`all` does not stop at the first error, which is what a form needs:

```ts
import { all, flattenErrors, isErr } from 'faultline';

const result = all([
  validateName(input.name),
  validateEmail(input.email),
  validateAge(input.age),
]);

if (isErr(result)) {
  for (const e of flattenErrors(result.error)) showFieldError('form', e.message);
} else {
  const [name, email, age] = result.value; // string, string, number
}
```

The errors always arrive as one `System.Combined`, even if only one check failed, so handle that tag in `.match()`. `flattenErrors` lists what is in it. Given any other error, it lists that error.

## Recover from an error

```ts
import { ok } from 'faultline';

const user = getUser(userId)
  .catchTag('User.NotFound', (e) => ok({ id: e.data.userId, name: 'Guest', email: '' }));
// Result<User, never>: the handled error is gone from the type
```

`.unwrapOr(value)` replaces any error. `.unwrap()` throws it, for callers that use `catch`.

## Code that throws

`attempt` and `attemptAsync` turn code that throws, yours or a library's, into a `Result`:

```ts
import { attempt, attemptAsync } from 'faultline';

const parsed = attempt(() => JSON.parse(raw) as unknown);
// Result<unknown, System.Unexpected>

const user = await attemptAsync(() => db.users.create({ email }), {
  // Name the failures you expect. Return undefined for the rest.
  mapUnknown: (thrown) =>
    isUniqueViolation(thrown)
      ? UserErrors.InvalidEmail({ email, reason: 'already registered' })
      : undefined,
});
// Result<User, User.InvalidEmail | System.Unexpected>
```

Whatever was thrown is kept as the error's `.cause`.

If the code throws your own errors, name them in `errors` to keep them. Any that you leave out becomes `System.Unexpected`:

```ts
const user = await attemptAsync(() => loadUser(id), { errors: UserErrors.NotFound });
// Result<User, User.NotFound | System.Unexpected>
```

Pass a `signal` to stop waiting. Only then can the result be `System.Cancelled` or `System.Timeout`, so only then are they in its type:

```ts
const user = await attemptAsync(
  async (signal) => {
    const response = await fetch(`/api/users/${id}`, { signal });
    return (await response.json()) as User;
  },
  { signal: AbortSignal.timeout(5_000) },
);
// Result<User, System.Unexpected | System.Cancelled | System.Timeout>
```

Read the body inside the same call, as above. `fetch` resolves as soon as the headers arrive, so a server that stalls halfway through the body times out while you read it.

Aborting stops the wait, not the work. Hand the signal to whatever does the work, or a cancelled call can still commit its write.

## Try again

Some failures go away by themselves. `retry` runs the function again, but only for the errors you name:

```ts
import { retry } from 'faultline';

const charge = await retry(() => chargeCard(user, cart.total), { on: PaymentErrors.Unavailable });
// the type that chargeCard returns
```

A declined card comes back at once. Naming an error that `chargeCard` never returns does not compile.

`on` takes a definition, a group, a list, or a function. The function runs three times at most, with a wait of about 200 ms that doubles each time. Change that with `attempts` and `delay`, which can read the error:

```ts
const charge = await retry((signal) => chargeCard(user, cart.total, signal), {
  on: (error) => error._tag === 'Payment.Unavailable',
  attempts: 5,
  delay: (error, attempt) => attempt * 1_000,
  signal: AbortSignal.timeout(30_000), // for all attempts together, and given to the function
});
```

Only retry what is safe to run twice. A request that timed out may still have done its work, so send an idempotency key with a payment. An exception is not retried.

## Write a helper for any Result

Give the whole result one type parameter. `<T, E>` does not match a function that returns several errors without an annotation, as TypeScript then settles on one of them:

```ts
import { isErr } from 'faultline';
import type { AppError, Result } from 'faultline';

function logFailure<R extends Result<unknown, AppError>>(result: R): R {
  if (isErr(result)) logger.error(result.error);
  return result;
}

const user = logFailure(await findUser(userId)); // the type that findUser returns
```

`ResultValue<R>` and `ResultError<R>` are its value and error types.

## Chain, if you prefer

```ts
const updated = getUser(userId)
  .andThen((user) => validateEmail(newEmail).map((email) => ({ ...user, email })));
// Result<User, User.NotFound | User.InvalidEmail>
```

The [API reference](./api.md#result-methods) lists every method.
