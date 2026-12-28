# Changelog

## 0.4.0

### Minor Changes

- cbc9ba8: A misspelled field in a definition, such as `stauts: 404`, does not compile. It used to be ignored, so the error was sent as a 500.
  
  The `faultline` command follows errors further:
  
  - `faultline diff` reported every error as new if `node_modules` was a link or was above the repository, as in a git worktree.
  - Functions that throw an error made by a helper or by a boundary are listed under `undeclared`.
  - An error that a boundary converts is `handled` there. It was shown as `ends in`.
  - `check` reports a misspelled tag in `isErrorTag(e, 'User.NotFond')`, and warns if the project does not compile.
  - `--version` prints the version.

## 0.3.1

### Patch Changes

- 24b449d: npm installs the package again in a project that has a TypeScript older than 7.1, for example because typescript-eslint needs it. The optional `typescript` peer dependency of 0.3.0 made npm refuse. TypeScript 7.1 or later is still the supported version.

## 0.3.0

### Minor Changes

- 71b73a1: Errors keep their type from the code that creates them to the browser that shows them, async code uses plain promises, and a new command shows every error in a project.

  **Breaking changes**

  | Before                                                         | Now                                           |
  | -------------------------------------------------------------- | --------------------------------------------- |
  | `await attemptAsync(fn).run({ signal })`                       | `await attemptAsync(fn, { signal })`          |
  | `.map()` and `.andThen()` on a `TaskResult`, `result.toTask()` | `gen`, or the methods of the awaited `Result` |
  | `typedAsync<User, NotFound>()(fn)`                             | `throws([UserErrors.NotFound], fn)`           |
  | `match(result, { … })`                                         | `result.match({ … })`                         |
  | `catchTag(result, tag, fn)`                                    | `result.catchTag(tag, fn)`                    |
  | `isErrTag(result, tag)`                                        | `isErr(result) && result.error._tag === tag`  |
  | `combinedError(errors)`                                        | `all(results)`                                |

  - TypeScript 7.1 or later is required.
  - `TaskResult`, `TaskContext` and `TaskRunOptions` are removed. `attemptAsync` starts at once and returns a `Promise<Result>`. `System.Cancelled` is only in its error type when a signal is passed, and `System.Timeout` is added for `AbortSignal.timeout()`.
  - The `mapAbort` option is removed. Use `.catchTag('System.Cancelled', …)` or `.mapErr(…)`.
  - Stacks are captured in production. Use `configureErrors({ captureStack: false })` to turn them off.
  - `attempt` does not compile with an async function, whose rejections it could not catch.
  - `fromUnknown(value)` returns `AppError`, because any faultline error passes through it. Use `narrowError` for a typed union.
  - Passing a whole `Result` to `fromUnknown` or `narrowError` is a type error. Pass `result.error`.
  - `defineBoundary` rejects unknown tags in `map`, and handlers that return an error outside `to`.
  - `.match()` on a plain `AppError`, whose tag can be anything, needs a `_` handler.
  - Codes of names with acronyms are typed as they are at runtime: `HTTPERROR`, not `H_T_T_P_ERROR`.
  - `toJSON()` types `data` as `unknown`, and class instances are serialized key by key.
  - Explicit type arguments on `Result` methods, `isOk()` and `isErr()` need updating. Inferred calls do not.
  - Undocumented exports are removed: `getBoundaryMeta`, `getFactoryMeta`, `getGroupMeta`, `isSerializedAppError`, `isSerializedCause`, the `SERIALIZED_…_FORMAT_VERSION` constants, `boundary.definition` and their types.

  **Errors between server and client**

  - A definition lists the `data` fields that clients may see in `expose`, with a check for each. The other fields stay on the server.
  - `toErrorResponse` and `toProblemDetails` turn any thrown value into a response that is safe to send, in the RFC 9457 format. `fromErrorResponse` and `fromProblemDetails` restore the typed error.
  - `toResponse` turns a `Result` into a response, with its value as JSON or its error.
  - `fetchResult` calls `fetch` and returns a `Result` with the checked body or the typed error.
  - `toClientResult` and `fromClientResult` do the same for server actions, RPC calls and messages.
  - `errorResponses` from `faultline/openapi` makes the error responses of an OpenAPI document.
  - An error's `status` is part of its type, and sending a typed error without one does not compile.

  **Writing code that can fail**

  - `gen` runs several steps as straight-line code, stops at the first error and infers the errors of all of them.
  - `throws` declares the errors of a function that throws, and infers everything else.
  - `attempt` and `attemptAsync` keep the errors listed in `errors`. `mapUnknown` may return `undefined` for a throw it does not recognize.
  - `retry` runs a function again when it fails with one of the errors you name. Naming one that it never returns does not compile.
  - `transaction` rolls a database transaction back when its work returns an `err`.
  - `boundary.try(error)` returns a `Result` where the boundary would throw.
  - `flattenErrors` lists the members of a combined error, so that one handler per tag covers both.
  - `Result` methods infer every error of a function that returns several, without an annotation.
  - Functions with a type parameter can pass their error on to `toErrorResponse`, `narrowError` and the like.
  - The compiler says what to do about common mistakes, such as `'add a handler for': "User.Banned"` or `'write yield* instead of yield'`.
  - `expectThrown` from `faultline/test` checks code that throws. The other helpers show the error's data when they fail.

  **The `faultline` command**

  - `npx faultline` follows each error from where it is created to where it is handled or sent, including in Express, Hono, Fastify and Next.js. `--html` writes it as a page.
  - `npx faultline check` reports mistakes in CI, such as duplicate codes, incomplete boundaries, and errors that are missing from the API docs.
  - It shows errors that end in code outside of any function, such as the last lines of a tool or the callback of a queue.
  - It follows errors through your own helpers, such as a `send(result)` that calls `toErrorResponse`.
  - `npx faultline explain User.NotFound` shows all about one error.
  - `npx faultline diff main` shows how a branch changes the errors.

  **Fixes**

  - Redaction: `data.credentials.*` redacts everything below it instead of nothing, `**.password` redacts a key at any depth, thrown values that are not faultline errors are redacted too, and the settings are shared between the ESM and CommonJS builds.
  - Serializing does not throw on cyclic causes, invalid dates or throwing getters, and its output is limited to 100,000 values. `[Circular]` is only written for real cycles. Native cause chains and the members of an `AggregateError` are kept.
  - A deserialized tag such as `constructor` cannot select a handler in `.match()` or a boundary.
  - A printed error leaves out `status`, `data` and `context` when it has none.
  - `attemptAsync` does not start work when its signal is already aborted.
  - Factories ignore extra arguments, so they can be passed as callbacks.

## 0.2.0

Released on 2026-03-20.

### Features

- `faultline/test` with `expectOk`, `expectErr` and `expectErrTag`, for checking a `Result` in any test runner

## 0.1.0

Initial release.

### Features

- `defineError` and `defineErrors` for type-safe error definitions with auto-generated tags and codes
- `Result<T, E>` type with `ok`, `err`, `isOk`, `isErr`, `match`, `catchTag`, and `all`
- `TaskResult` for lazy async computation with AbortSignal support
- `attempt` and `attemptAsync` for wrapping throwing code as Results
- `defineBoundary` for exhaustive cross-layer error mapping
- `serializeError` / `deserializeError` with JSON safety, circular reference handling, and redaction
- `narrowError` and `isErrorTag` for typed catch blocks
- `TypedPromise` for typed `.catch()` handlers
- Context frames for structured observability
- `configureErrors` for stack capture control and PII redaction
- Built-in system errors: Unexpected, Timeout, Cancelled, SerializationFailed, BoundaryViolation

### Ecosystem

- `eslint-plugin-faultline` with rules: `no-raw-throw`, `uncovered-catch`, `throw-type-mismatch`
