---
'eslint-plugin-faultline': minor
---

Add the `no-leaked-error` rule, on in every preset. It reports an error or a `Result` that is sent to a client as it is, as in `Response.json(result)`, which includes its data, context and causes.
