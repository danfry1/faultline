# Boundaries between layers

You often do not need this page. [`toProblemDetails`](./server-and-client.md#send-a-response) already turns domain errors into responses. Use a boundary when one layer should not know about another layer's errors, for example when a package has its own public errors.

## Map one group to another

`defineBoundary` takes a function for each error of the group. When someone adds an error, it does not compile until there is one for it:

```ts
import { defineBoundary, defineErrors } from 'faultline';

const HttpErrors = defineErrors('Http', {
  NotFound: { status: 404, message: (data: { resource: string; id: string }) => `${data.resource} ${data.id} not found` },
  BadRequest: { status: 400, message: (data: { errors: { field: string; message: string }[] }) => 'Bad request' },
  Forbidden: { status: 403 },
});

const userToHttp = defineBoundary({
  name: 'user-to-http',
  from: UserErrors,
  map: {
    'User.NotFound': (e) => HttpErrors.NotFound({ resource: 'user', id: e.data.userId }),
    'User.InvalidEmail': (e) => HttpErrors.BadRequest({ errors: [{ field: 'email', message: e.data.reason }] }),
    'User.Unauthorized': () => HttpErrors.Forbidden(),
  },
});

const httpError = userToHttp(domainError);
// Http.NotFound, with the User.NotFound as its cause
```

The original error becomes the `cause` of the new one, even if a handler sets another.

## Errors that are not in the map

The compiler makes sure that `map` is complete, but an `any` or a cast can still let another error through. The boundary then throws `System.BoundaryViolation`. Where a throw would do harm, use `try`, which returns a `Result`:

```ts
import { isErr } from 'faultline';

const result = userToHttp.try(domainError); // Result<HttpError, System.BoundaryViolation>
if (isErr(result)) logUnmappedError(result.error);
else respondWith(result.value);
```
