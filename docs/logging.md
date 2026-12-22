# Logging and context

## Log an error

```ts
import { fromUnknown } from 'faultline';

try {
  await getUser(id);
} catch (thrown) {
  const error = fromUnknown(thrown); // an AppError, whatever was thrown
  logger.error({ ...error.toJSON(), stack: error.stack });
}
```

`toJSON()` includes the tag, code, status, data, context and causes. The stack of the error itself is left out, so add it as above if you want it.

## Add context

Add structured context to any error for observability:

```ts
error.withContext({
  layer: 'service',      // 'ui' | 'client' | 'service' | 'domain' | 'infra' | 'transport'
  operation: 'getUser',
  component: 'UserService',
  requestId: 'req-abc-123',
  traceId: 'trace-xyz',
  meta: { userId: '42' },
});
```

Context frames are preserved through boundaries, serialization, and cause chains.

## Remove secrets

```ts
import { configureErrors } from 'faultline';

configureErrors({
  redactPaths: [
    '**.password',           // ** = redact this key at ANY depth (recommended)
    '**.token',
    'data.ssn',              // exact path, rooted at the serialized error
    'context.*.meta.apiKey', // * = one wildcard level
    'data.credentials.*',    // trailing * = everything inside
  ],
});
// serializeError() now replaces matched paths with '[REDACTED]'
```

> **Important:** paths are matched against the *serialized error* (whose root has
> `data`, `context`, `cause`, …), not against your raw value. A path that matches
> nothing is a silent no-op — so for sensitive keys prefer the globstar form
> `**.password`, which redacts that key wherever it appears, over a brittle exact
> path like `password` (which would match only a top-level key and silently leak
> anything nested).

Redaction covers `serializeError()`, `error.toJSON()`, causes, and the members of combined errors. It works on keys, so it cannot remove a secret interpolated into a `message`.

Stacks are captured in every environment. Creating an error costs a few microseconds, most of it the stack; if you create errors at a rate where that matters, `configureErrors({ captureStack: false })` reduces `error.stack` to its `Name: message` line.

## Send errors between services

Errors round-trip through JSON — tag, code, status, data, context, and cause chains, including native causes and the members of a combined error. Serialization never throws: cycles, invalid dates, throwing getters and very deep values are replaced with placeholders such as `'[Circular]'`.

```ts
import { serializeError, deserializeError } from 'faultline';

const serialized = serializeError(error);
// { _format: 'faultline', _version: 1, _tag: 'User.NotFound', code: 'USER_NOT_FOUND', ... }

JSON.stringify(serialized); // safe — handles circular refs, BigInt, Symbol, etc.
```

The input may not be an error at all, so `deserializeError` returns a `Result`:

```ts
import { deserializeError, narrowError } from 'faultline';

const restored = deserializeError(JSON.parse(raw));
if (restored._type === 'ok') {
  const error = narrowError(restored.value, [UserErrors, PaymentErrors]);
  if (error._tag === 'User.NotFound') console.log(error.data.userId);
}
```

Only the envelope is checked. `data` is whatever the sender put there, so after a deploy that changes an error, old messages in a queue still have the old shape.

To store a whole outcome, use `serializeResult` and `deserializeResult`. Use them for worker threads as well: `postMessage` and `structuredClone` copy an error without its tag and data.

This format includes everything, so use it between services you trust, and [`toProblemDetails`](./server-and-client.md#send-a-response) for clients.

## System errors

Faultline creates these itself:

| Factory | Tag | Use case |
|---|---|---|
| `SystemErrors.Unexpected` | `System.Unexpected` | Wrapped unknown throws |
| `SystemErrors.Timeout` | `System.Timeout` | `AbortSignal.timeout()` expired |
| `SystemErrors.Cancelled` | `System.Cancelled` | AbortSignal cancellations |
| `SystemErrors.SerializationFailed` | `System.SerializationFailed` | Serialization failures |
| `SystemErrors.BoundaryViolation` | `System.BoundaryViolation` | Unmapped boundary errors |

`System.Combined` is produced by `all()` when multiple Results fail.
