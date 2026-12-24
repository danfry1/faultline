---
'eslint-plugin-faultline': minor
---

- The new rule `uncovered-switch` reports a `switch (error._tag)` that has no case for some of the errors and no `default`, so that nothing happens when they occur. Every preset turns it on as an error.
- `no-leaked-error` finds errors and Results inside the value that is sent, such as `const body = { error }; res.json(body)`, and names the property.
- The rules no longer crash on types that contain a list of themselves, such as `type Json = string | Json[]`.
