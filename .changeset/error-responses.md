---
"faultline": minor
---

`toErrorResponse(thrown)` makes a `Response` with the right status, body and content type, and `fromErrorResponse(response, sources)` reads the typed error back from a failed `fetch`. When the response is not from faultline, such as a proxy's HTML page, the error keeps the HTTP status in `data.status`.
