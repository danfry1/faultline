# Boundaries between layers

You often do not need this page. [`toProblemDetails`](./server-and-client.md#send-a-response) already turns domain errors into responses. Use a boundary when one layer should not know about another layer's errors, for example when a package has its own public errors.

## Map one group to another

Map domain errors to HTTP errors (or any other layer) with `defineBoundary`. The mapping is exhaustive — add a new domain error and the compiler tells you to add a handler.

```ts
import { defineBoundary } from 'faultline';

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
// Original error preserved as .cause, boundary context auto-added
```

The original error is always set as the mapped error's `.cause` — even if a handler sets its own cause, the boundary overwrites it. If an error whose tag isn't in `map` reaches the boundary (only possible via an `any`, a cast, or an error from outside the source group — exhaustive typing prevents it otherwise), the boundary **throws** `System.BoundaryViolation`. Since boundaries usually sit at a transport edge, either wrap the call or use the non-throwing variant:

```ts
const result = userToHttp.try(domainError); // Result<HttpError, System.BoundaryViolation>
if (isErr(result)) logUnmappedError(result.error);
else respondWith(result.value);
```
