---
"eslint-plugin-faultline": minor
---

The rules follow errors more accurately.

- `throw-type-mismatch` ignores errors that a `catch` in the same function deals with. It now also checks returned calls, ternaries, `Promise.all` and class properties.
- `uncovered-catch` reports an error that an `isErrorTag` catch block neither tests for nor passes on.
- `uncovered-catch` accepts `toProblemDetails`, `serializeError` and a rethrow as handling, and does not count errors that an inner `catch` deals with.
- Neither rule treats a function that returns a `Result` as one that throws.
- `no-raw-throw` allows rethrowing the caught error with `throw e`.
