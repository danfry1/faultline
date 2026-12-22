---
'eslint-plugin-faultline': minor
---

`uncovered-catch` reports `attempt` and `attemptAsync` when they hide an error that the function in them declares, and suggests the `errors` option that keeps it. It no longer expects a `catch` block around them to handle those errors, and it accepts a list of errors that is kept in a variable.
