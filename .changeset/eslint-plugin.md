---
'eslint-plugin-faultline': minor
---

The rules find two more ways to lose or leak an error, and no longer crash on recursive types.

- The new rule `uncovered-switch` reports a `switch (error._tag)` that has no case for some of the errors and no `default`, so that nothing happens when they occur. Every preset turns it on as an error.
- `no-leaked-error` finds errors and Results inside the value that is sent, such as `const body = { error }; res.json(body)`, and names the property.
- Types that contain a list of themselves, such as `type Json = string | Json[]`, no longer stop the lint run.
