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

Say where an error came from, and what was going on:

```ts
const described = error.withContext({
  layer: 'service',      // 'ui' | 'client' | 'service' | 'domain' | 'infra' | 'transport'
  operation: 'getUser',
  component: 'UserService',
  requestId: 'req-abc-123',
  traceId: 'trace-xyz',
  meta: { userId: '42' },
});
```

It returns a new error. Each call adds an entry, which stays with the error in boundaries, in JSON and as a cause.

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

**Write `**.password`, not `password`.** A path starts at the logged error, which has `data`, `context` and `cause` at the top, so `password` alone finds nothing. Nothing warns you about a path that finds nothing. `**` finds the key wherever it is.

Redaction covers `serializeError()`, `error.toJSON()`, causes, and the members of combined errors. It works on keys, so it cannot remove a secret interpolated into a `message`. `console.error(error)` does not use it: Node.js prints the `data` as it is, so log `serializeError(error)`.

## Send errors between services

`serializeError` turns an error into plain data, and `deserializeError` turns it back, with its tag, code, status, data, context and causes. It never throws. What has no JSON, such as a cycle, becomes a placeholder like `'[Circular]'`.

```ts
import { serializeError, deserializeError } from 'faultline';

const serialized = serializeError(error);
// { _format: 'faultline', _version: 1, _tag: 'User.NotFound', code: 'USER_NOT_FOUND', ... }

JSON.stringify(serialized); // always works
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

## Turn stacks off

Creating an error takes a few microseconds, most of it for the stack. If you create so many that it matters, `configureErrors({ captureStack: false })` leaves only the first line, `Name: message`.
