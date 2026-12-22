# Changelog

> Versioning and per-package changelogs are managed with [Changesets](https://github.com/changesets/changesets).
> Each published package keeps its own `CHANGELOG.md` (`packages/*/CHANGELOG.md`), generated at release time.
> Unreleased changes live as files under [`.changeset/`](./.changeset). This file retains the pre-Changesets history.

## 0.2.0

Released on 2026-03-20.

### Features

- `faultline/test` with `expectOk`, `expectErr` and `expectErrTag`, for checking a `Result` in any test runner
- `eslint-plugin-faultline`: `throw-type-mismatch` also reports an awaited call that can throw errors missing from the function's own `TypedPromise`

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
