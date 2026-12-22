---
'faultline': minor
---

`attempt` and `attemptAsync` take `errors`, the errors of yours that the function throws: `attemptAsync(() => getUser(id), { errors: UserErrors })`. They are kept with their types, where they used to become `System.Unexpected` unless a mapper returned them.
