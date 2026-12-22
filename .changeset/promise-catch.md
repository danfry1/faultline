---
"eslint-plugin-faultline": minor
---

`uncovered-catch` also checks functions given to `.catch()` and `.then()`, so `load(id).catch(() => null)` is reported when `load` declares errors.

A catch block that throws another error with the caught one as its cause is no longer reported.
