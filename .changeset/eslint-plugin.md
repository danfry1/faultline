---
'eslint-plugin-faultline': minor
---

`no-leaked-error` reports the `e` of a `catch` block when it is sent to a client, as in `res.json({ error: e })`. It can be any error, with its data, context and causes.
