# Migrating from `try`/`catch` and `Error` classes

Each step is useful by itself, and you can stop after any of them. Faultline errors are real `Error` objects, so old and new code can throw through each other while you migrate.

## 1. Replace the classes

```ts
class UserNotFoundError extends Error {
  readonly status = 404;
  constructor(readonly userId: string) {
    super(`User ${userId} not found`);
    this.name = 'UserNotFoundError';
  }
}
```

```ts
import { defineErrors } from 'faultline';

const UserErrors = defineErrors('User', {
  NotFound: {
    status: 404,
    message: (data: { userId: string }) => `User ${data.userId} not found`,
  },
});
```

| Before | After |
|---|---|
| `throw new UserNotFoundError(id)` | `throw UserErrors.NotFound({ userId: id })` |
| `e instanceof UserNotFoundError` | `isErrorTag(e, UserErrors.NotFound)` |
| `e.userId` | `e.data.userId` |
| `new ApiError(message, { cause: e })` | `ApiErrors.Failed().withCause(e)` |

Replace a class and its `instanceof` checks together: the new error is not an instance of the old class.

`error.name` becomes the tag, `'User.NotFound'`. If your alerts or error tracker group by name, expect new groups. If clients or logs rely on an existing code, keep it with `code: 'ERR_USER_404'`.

Turn on the `recommended` preset of [`eslint-plugin-faultline`](./getting-started.md#turn-on-the-linter) to list the remaining `throw new Error(…)`. Not all of them need to change. A failure a caller might handle deserves a definition; a "this can't happen" check does not.

## 2. Tidy the `catch` blocks

Comparing messages or codes by hand becomes a check on the definition:

```ts
try {
  await db.users.find(id);
} catch (e) {
  if (e instanceof Error && e.message.includes('not found')) return createProfile(id);
  throw e;
}
```

```ts
import { isErrorTag } from 'faultline';

try {
  await db.users.find(id);
} catch (e) {
  if (isErrorTag(e, UserErrors.NotFound)) return createProfile(e.data.userId);
  throw e;
}
```

Use `narrowError(e, [UserErrors, PaymentErrors])` to `switch` over several at once.

Errors from libraries are not yours to define, so convert them where you call the library and keep the original as the cause:

```ts
async function createUser(email: string) {
  try {
    return await db.users.create({ email });
  } catch (e) {
    if (isUniqueViolation(e)) throw UserErrors.InvalidEmail({ email, reason: 'already registered' }).withCause(e);
    throw e;
  }
}
```

## 3. Replace the error middleware

Most codebases have one place that turns errors into responses, with a branch per class. `toProblemDetails` replaces the branches:

```ts
import { fromUnknown, toProblemDetails } from 'faultline';

function errorResponse(thrown: unknown) {
  const error = fromUnknown(thrown);
  logger.error({ ...error.toJSON(), stack: error.stack });

  const problem = toProblemDetails(thrown);
  return Response.json(problem, {
    status: problem.status,
    headers: { 'content-type': 'application/problem+json' },
  });
}
```

**Classes you have not replaced yet become a 500**, even if they have a `status`. Replace the ones a client depends on first, or keep their branches until you do.

**The body changes shape.** If existing clients read other fields, send those as well while they move over:

```ts
const problem = toProblemDetails(error, {
  // Called for 5xx errors too, so send only what a client may see
  extensions: (e) => ({ error: e.status && e.status < 500 ? e.code : 'INTERNAL_ERROR' }),
});
```

The client can then read [the same typed errors](./server-and-client.md#handle-it-in-the-client).

## 4. Let the linter check the `catch` blocks

List what a function throws, and switch to the `strict` preset:

```ts
import { throws } from 'faultline';

const loadUser = throws([UserErrors.NotFound], async (id: string) => {
  const user = await db.users.find(id);
  if (!user) throw UserErrors.NotFound({ userId: id });
  return user;
});
```

A caller that catches some of its errors and drops the others is now reported, and so is a function that throws something it does not list. Only functions declared this way are checked, so begin with the ones that have the most callers.

## 5. Return errors where it pays off

You may never need this step. It helps most in code with several expected failures in a row, such as a checkout, because there the compiler rather than the linter tracks them:

```ts
import { attemptAsync, err, gen, ok } from 'faultline';

const rename = (id: string, name: string) =>
  gen(async function* () {
    const user = yield* await attemptAsync(() => db.users.find(id));
    if (!user) return err(UserErrors.NotFound({ userId: id }));
    return ok({ ...user, name });
  });
// Promise<Result<User, User.NotFound | System.Unexpected>>
```

The definitions stay the same. `.unwrap()` throws the error for callers that still use `catch`, so you can convert one function without touching the ones above it.

> A database transaction rolls back when its callback throws, not when it returns an error. Before you convert code inside one, read [Database Transactions](./transactions.md).
