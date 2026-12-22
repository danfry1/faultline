---
"faultline": minor
---

Add `toProblemDetails(thrown, options?)`, which converts any thrown value into an RFC 9457 response body that is safe to send to a client. 4xx errors expose their message and code. Unknown throws, errors without a status and server errors that do not opt in expose only a status and title.
