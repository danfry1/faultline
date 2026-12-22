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

An async function returns `Promise<Result>`. There is no separate async type.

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
// Promise<Result<{ user: User; charge: Charge }, User.NotFound | Cart.NotFound | Cart.Empty | Payment.Declined>>
```

`yield*` unwraps a success and stops at the first error, which `gen` returns. The error types of every step are collected for you. Steps without I/O work the same way with `function*` and no `await`. `finally` blocks run when a step fails.

Run independent steps concurrently with `all`:

```ts
const loaded = all(await Promise.all([findUser(userId), loadCart(cartId)]));
// Result<readonly [User, Cart], System.Combined>
```

**Exceptions are not errors.** A throw inside `gen`, or in a function passed to `.map()`, propagates like any other exception. Results are for failures you expect; a bug should still crash loudly. Wrap calls that throw in `attempt`.

## Collect every error

`all` does not stop at the first error, which is what a form needs:

```ts
import { all, flattenErrors } from 'faultline';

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

The errors arrive as one `System.Combined`. `flattenErrors` lists its members, or the error itself if there is only one.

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

## Write a helper for any Result

Give the whole result one type parameter. `<T, E>` does not match a function that returns several errors without an annotation, as TypeScript then settles on one of them:

```ts
import { isErr } from 'faultline';
import type { AppError, Result } from 'faultline';

async function retry<R extends Result<unknown, AppError>>(times: number, run: () => Promise<R>): Promise<R> {
  const result = await run();
  return isErr(result) && times > 1 ? retry(times - 1, run) : result;
}

const user = await retry(3, () => findUser(userId)); // the type that findUser returns
```

`ResultValue<R>` and `ResultError<R>` are its value and error types.

## Chain, if you prefer

```ts
const updated = getUser(userId)
  .andThen((user) => validateEmail(newEmail).map((email) => ({ ...user, email })));
// Result<User, User.NotFound | User.InvalidEmail>
```

The [API reference](./api.md#result-methods) lists every method.
