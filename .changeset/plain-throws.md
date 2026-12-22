---
'faultline': minor
---

`npx faultline` follows errors that are thrown by functions without `throws`, through every function that lets them pass, including `catch` blocks that rethrow. A wrong path no longer ends in a stack trace, and an empty project is told where to start.
