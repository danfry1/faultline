---
"faultline": minor
---

`npx faultline` shows which functions send an error to clients, directly or through a helper, and follows errors that `all()` combined. `npx faultline check` warns when an error without a `status` is sent, which clients see as a bare 500.
