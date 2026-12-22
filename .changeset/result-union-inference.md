---
"faultline": minor
---

`Result` methods and helpers now infer every error of a function that returns several `err(…)` values without a return annotation. Previously `.match()`, `match()`, `.andThen()` and similar failed to compile on such a function. `match` handlers may also return different types.

Also corrected in the types:

- Auto-generated codes match the runtime for names with acronyms or digits. `HTTPError` was typed `H_T_T_P_ERROR` but is `HTTPERROR` at runtime. Error names longer than about 45 characters no longer fail to compile.
- `fromUnknown(unknown)` returns `AppError` instead of `UnexpectedError`, because an `AppError` of any tag passes through. Use `narrowError` for a typed union.
- `isErrorTag(e, Group)` matches any error of the group. It compiled before but was always false.
- `match` on a plain `AppError`, whose tag can be anything, requires a `_` handler.
- `defineBoundary` checks that handlers return an error of `to`, and rejects unknown tags in `map`.
- `message` functions with no parameter, an optional parameter or an `any` parameter produce callable factories.
- Explicit type arguments on `Result` methods, `match()`, `isOk()`, `isErr()` and `isErrTag()` need updating. Inferred calls are unaffected.
