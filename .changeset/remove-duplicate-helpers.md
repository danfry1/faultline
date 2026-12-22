---
"faultline": minor
---

Remove two duplicate helpers. Use the `result.match({ … })` method instead of `match(result, { … })`, and `isErr(result) && result.error._tag === tag` instead of `isErrTag(result, tag)`.
