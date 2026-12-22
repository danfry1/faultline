---
"eslint-plugin-faultline": minor
---

`uncovered-catch` and `throw-type-mismatch` suggest fixes, which editors offer and `oxlint --fix-suggestions` applies. They add an error to `throws` or `narrowError`, rethrow the errors that a catch block drops, or keep the block for the errors it can get and rethrow anything else. Imports are added where needed.
