---
"faultline": minor
---

`fetchResult(url, { errors, data, ...init })` calls `fetch` and returns a `Result`: the body, checked by a schema or type guard, or the typed error the server sent. A lost connection, a body that is not JSON and one that fails the check are `System.Unexpected`.
