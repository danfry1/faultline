---
"faultline": minor
---

`expectThrown(() => loadUser('missing'), UserErrors.NotFound)` from `faultline/test` checks code that throws or rejects, and returns the typed error.

`expectOk`, `expectErr` and `expectErrTag` accept a function that returns several errors without a type annotation, which did not compile before. Their messages include the error's data, with the error itself as the cause, and `expectErr` no longer crashes on `ok(undefined)`.
