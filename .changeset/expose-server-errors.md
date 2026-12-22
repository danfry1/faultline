---
"faultline": minor
---

A server error can reach the client when its definition has `expose`. Use `expose: {}` to send only the message and code, for messages written for users such as `Updating: { status: 503, message: 'Back at 6pm', expose: {} }`. Other 5xx errors stay hidden.

`error.status` is no longer typed as possibly `undefined` when the definition has a status.
