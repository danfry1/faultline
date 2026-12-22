---
"faultline": minor
---

Add `transaction`, which rolls a database transaction back when its work returns an `err`. Databases only roll back on a throw, so returning an `err` from a transaction callback used to commit the writes made before it. It works with any library, sync or async, and does not compile if the result is not passed through `settle`.
