---
"faultline": minor
---

Passing a whole `Result` to `toProblemDetails`, `fromUnknown` or `narrowError` is a type error. It compiled before, and the error became `System.Unexpected`. Pass `result.error`.
