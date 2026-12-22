---
"faultline": minor
---

Add `throws(errors, fn)`, which declares the errors an async function throws and infers everything else. It replaces `typedAsync`, which is removed. `TypedPromise` now keeps its errors through `.then(fn)` and `.finally(fn)`.

`faultline lint` no longer treats a call that returns a `Result` as one that throws.
