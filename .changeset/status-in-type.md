---
"faultline": minor
---

An error's `status` is part of its type, so `error.status` is `404` rather than `number`. `toProblemDetails` no longer compiles for a typed error defined without a `status`, which used to be sent as a 500. The built-in system errors now have a status: 504 for `System.Timeout` and 500 for the rest.
