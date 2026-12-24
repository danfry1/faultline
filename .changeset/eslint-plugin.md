---
'eslint-plugin-faultline': minor
---

- The new rule `uncovered-switch` reports a `switch (error._tag)` that has no case for some of the errors and no `default`, so that nothing happens when they occur. Every preset turns it on as an error.
