# API reference

Everything is exported from `faultline`, except the [test helpers](./testing.md) and `errorResponses`.

## Definitions

| Export | Description |
|---|---|
| `defineError(def)` | Define one error |
| `defineErrors(namespace, defs)` | Define a group of errors, with a namespace |
| `Infer<T>` | The type of an error, or of any error in a group |
| `InferReceived<T>` | The same error as a client receives it: only the `expose` fields |
| `ErrorOutput` | The key that `Infer` reads. You only need it to write types like `Infer` yourself |
| `SystemErrors` | The errors that faultline creates itself, such as `System.Unexpected` |

## Result

| Export | Description |
|---|---|
| `ok(value)` | Create a success result. Without a value: `ok(undefined)` |
| `err(error)` | Create a failure result |
| `isOk(result)` / `isErr(result)` | Whether it is a success or a failure |

## Result methods

| Method | Description |
|---|---|
| `.map(fn)` | Transform the success value |
| `.mapErr(fn)` | Transform the error |
| `.andThen(fn)` | Chain to another Result-returning function |
| `.catchTag(tag, fn)` | Recover from a specific error tag |
| `.match(handlers)` | Handle each case |
| `.tap(fn)` / `.tapError(fn)` | Side effects without changing the result |
| `.withContext(frame)` | Add a context frame to the error |
| `.unwrap()` | Extract value or throw |
| `.unwrapOr(fallback)` | Extract value or use fallback |
| `.toJSON()` | Serialize; the error is made JSON-safe, the value is passed through |

## Several results

| Export | Description |
|---|---|
| `gen(function* () { … })` | Run fallible steps in sequence; `yield*` unwraps or stops |
| `flattenErrors(error)` | List the members of a combined error, or the error itself |
| `retry(fn, { on, … })` | Run a function again when it fails with one of these errors |
| `transaction(run)` | Run a database transaction that rolls back on an err |
| `all(results)` | Collect every value, or every error as `System.Combined` |

## Code that throws

| Export | Description |
|---|---|
| `attempt(fn, options?)` | Run a function and return a `Result`, also when it throws. `errors` names yours to keep |
| `attemptAsync(fn, options?)` | The same for an async function, with an optional `signal` |
| `fromUnknown(thrown, options?)` | Make an `AppError` of anything. One that already is stays as it is |
| `throws(errors, fn)` | Declare which errors an async function throws |
| `TypedPromise<T, E>` | The same as a type, for interfaces and declarations |
| `narrowError(e, groups)` | One typed union for these errors, and `System.Unexpected` for anything else |
| `isAppError(e)` | Whether it is a faultline error |
| `isErrorTag(e, source)` | Whether it is this error, or one of this group. Also takes a tag |

## Boundaries

| Export | Description |
|---|---|
| `defineBoundary({ name, from, map })` | Map each error of one group to another |

## Server and client

| Export | Description |
|---|---|
| `toErrorResponse(thrown, options?)` | A `Response` that is safe to send to a client |
| `toResponse(result, options?)` | The same for a `Result`: its value as JSON, or its error |
| `toProblemDetails(thrown, options?)` | Only the body of an error response, in the RFC 9457 format |
| `fetchResult(url, { errors, data, …init })` | `fetch` that returns the checked body or a typed error |
| `fromErrorResponse(response, sources)` | Read the typed error from a failed `fetch` |
| `fromProblemDetails(body, sources)` | The same, from a body that is already parsed |
| `toClientResult(result, options?)` | A plain object that is safe to send, for server actions and RPC |
| `fromClientResult(sent, sources)` | Turn that object back into a `Result` with typed errors |
| `errorResponses(sources, options?)` | OpenAPI responses for these errors. From `faultline/openapi` |

## Logs and services

| Export | Description |
|---|---|
| `serializeError(error)` | Plain data with everything about the error, except what you redact |
| `deserializeError(data)` | Turn it back into an error, in a `Result` |
| `serializeResult(result)` | The same for a whole `Result` |
| `deserializeResult(data)` | Turn it back into a `Result` |

## Configuration

| Export | Description |
|---|---|
| `configureErrors(options)` | Set `redactPaths` and `captureStack` for the whole program |
| `getErrorConfig()` | The current settings |
| `resetErrorConfig()` | Go back to the defaults, for example after a test |

## System errors

Faultline creates these itself. You can handle them like your own:

| Factory | Tag | When |
|---|---|---|
| `SystemErrors.Unexpected` | `System.Unexpected` | Something was thrown that is not one of your errors |
| `SystemErrors.Timeout` | `System.Timeout` | `AbortSignal.timeout()` ran out |
| `SystemErrors.Cancelled` | `System.Cancelled` | Another signal was aborted |
| `SystemErrors.SerializationFailed` | `System.SerializationFailed` | `deserializeError` or `deserializeResult` got something else |
| `SystemErrors.BoundaryViolation` | `System.BoundaryViolation` | A boundary got an error that is not in its `map` |

`all()` makes a `System.Combined` when several Results fail. List its members with `flattenErrors`.
