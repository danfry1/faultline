# API reference

Everything is exported from `faultline`, except the [test helpers](./testing.md) and `errorResponses`.

## Error Definition

| Export | Description |
|---|---|
| `defineError(def)` | Create a single error factory |
| `defineErrors(namespace, defs)` | Create a group of error factories under a namespace |
| `Infer<T>` | Extract the error type from a factory or group |
| `InferReceived<T>` | The same error as a client receives it: only the `expose` fields |
| `ErrorOutput` | Symbol key for error type extraction |
| `SystemErrors` | The errors that faultline creates itself, such as `System.Unexpected` |

## Result

| Export | Description |
|---|---|
| `ok(value)` | Create a success result |
| `err(error)` | Create a failure result |
| `isOk(result)` / `isErr(result)` | Type guard narrowing |

## Result Methods

| Method | Description |
|---|---|
| `.map(fn)` | Transform the success value |
| `.mapErr(fn)` | Transform the error |
| `.andThen(fn)` | Chain to another Result-returning function |
| `.catchTag(tag, fn)` | Recover from a specific error tag |
| `.match(handlers)` | Pattern match on success/failure |
| `.tap(fn)` / `.tapError(fn)` | Side effects without changing the result |
| `.withContext(frame)` | Add a context frame to the error |
| `.unwrap()` | Extract value or throw |
| `.unwrapOr(fallback)` | Extract value or use fallback |
| `.toJSON()` | Serialize; the error is made JSON-safe, the value is passed through |

## Composition

| Export | Description |
|---|---|
| `gen(function* () { … })` | Run fallible steps in sequence; `yield*` unwraps or stops |
| `flattenErrors(error)` | List the members of a combined error, or the error itself |
| `retry(fn, { on, … })` | Run a function again when it fails with one of these errors |
| `transaction(run)` | Run a database transaction that rolls back on an err |
| `all(results)` | Collect every value, or every error as `System.Combined` |

## Error Handling

| Export | Description |
|---|---|
| `attempt(fn, options?)` | Wrap sync code — catches throws, returns `Result`. `errors` names yours to keep |
| `attemptAsync(fn, options?)` | Wrap async code — returns `Promise<Result>`. The same, with optional `signal` |
| `fromUnknown(thrown, options?)` | Convert any thrown value to an `AppError` (an existing one passes through) |
| `throws(errors, fn)` | Declare which errors an async function throws |
| `TypedPromise<T, E>` | The same as a type, for interfaces and declarations |
| `narrowError(e, groups)` | Type-narrow a caught value against error groups |
| `isAppError(e)` | Type guard for `AppError` |
| `isErrorTag(e, source)` | Type guard for a factory, a group, or a tag string |

## Boundaries

| Export | Description |
|---|---|
| `defineBoundary({ name, from, map })` | Create an exhaustive error mapping between layers |

## Serialization

| Export | Description |
|---|---|
| `toErrorResponse(thrown, options?)` | Client-safe `Response` with that body, its status and content type |
| `fetchResult(url, { errors, data, …init })` | `fetch` that returns the checked body or a typed error |
| `fromErrorResponse(response, sources)` | Read the typed error from a failed `fetch` |
| `toProblemDetails(thrown, options?)` | Client-safe RFC 9457 response body |
| `fromProblemDetails(body, sources)` | Check that body and restore the typed error |
| `toClientResult(result, options?)` | Client-safe plain object of a `Result`, for server actions and RPC |
| `fromClientResult(sent, sources)` | Restore that `Result`, with typed errors |
| `errorResponses(sources, options?)` | OpenAPI responses for these errors. From `faultline/openapi` |
| `serializeError(error)` | Convert any error to a JSON-safe object, with redaction |
| `deserializeError(data)` | Restore from serialized form |
| `serializeResult(result)` | Serialize a `Result` |
| `deserializeResult(data)` | Restore from serialized form |

## Configuration

| Export | Description |
|---|---|
| `configureErrors(options)` | Set global stack capture and redaction paths |
| `getErrorConfig()` | Read current config (frozen) |
| `resetErrorConfig()` | Reset to defaults (useful in tests) |
