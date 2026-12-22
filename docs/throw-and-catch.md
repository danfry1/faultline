# Throw and catch

You can use faultline without changing how your code is structured. Errors are thrown and caught as before, but they have types.

## Catch one error

`isErrorTag` narrows a caught value to one error, or to any error in a group:

```ts
import { isErrorTag } from 'faultline';

try {
  await getUser(id);
} catch (e) {
  if (isErrorTag(e, UserErrors.NotFound)) return createProfile(e.data.userId);
  if (isErrorTag(e, PaymentErrors)) return showBanner(e.message);
  throw e;
}
```

## Catch several

`narrowError` gives you one union to `switch` over. Anything that is not in the list becomes `System.Unexpected`, with the original as its `cause`:

```ts
import { narrowError } from 'faultline';

try {
  await getUser(id);
} catch (e) {
  const error = narrowError(e, [UserErrors, PaymentErrors]);

  switch (error._tag) {
    case 'User.NotFound':     return { status: 404 };
    case 'User.Unauthorized': return { status: 401 };
    case 'Payment.Declined':  return { status: 402 };
    default:                  return { status: 500 };
  }
}
```

If all you need is an HTTP response, [`toProblemDetails`](./server-and-client.md#send-a-response) does this for you.

## Declare what a function throws

TypeScript does not record what a function throws. `throws` does:

```ts
import { throws } from 'faultline';

const loadProfile = throws([UserErrors.NotFound], async (id: string) => {
  const user = await db.users.find(id);
  if (!user) throw UserErrors.NotFound({ userId: id });
  return user;
});

const user = await loadProfile(id).catch((e) => {
  // e: User.NotFound | Error, not any
  if (isErrorTag(e, UserErrors.NotFound)) return createProfile(e.data.userId);
  throw e;
});
```

Arguments and return type are inferred, and the function runs unchanged. With the `strict` [lint preset](./linting.md), two mistakes are now reported:

- A `catch` that handles some of the errors and drops the others.
- A function that throws an error it does not list, itself or through a function it calls.

An interface has no body to infer from, so write the type there:

```ts
import type { Infer, TypedPromise } from 'faultline';

interface UserStore {
  find(id: string): TypedPromise<User, Infer<typeof UserErrors.NotFound>>;
}
```

## Keep the original error

When you replace a library's error with one of your own, keep it as the cause. It appears in logs, and never in responses:

```ts
try {
  await db.users.create({ email });
} catch (e) {
  if (!isUniqueViolation(e)) throw e;
  throw UserErrors.InvalidEmail({ email, reason: 'already registered' }).withCause(e);
}
```
