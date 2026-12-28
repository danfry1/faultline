---
'eslint-plugin-faultline': minor
---

`no-leaked-error` reports the `e` of a `catch` block when it is sent to a client, as in `res.json({ error: e })`. It can be any error, with its data, context and causes.

Linting files that no `tsconfig.json` includes is much faster. A project with 500 directories of such files took 11 seconds, and now takes 2.

`no-raw-throw` allows an error made by a helper or a boundary, as in `throw notFound()`, and a choice between typed errors, as in `throw found ? Errors.Gone() : Errors.NotFound()`.
