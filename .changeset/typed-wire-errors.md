---
"faultline": minor
---

Errors keep their type across the network. A definition lists the `data` fields a client may see in `expose`, `toProblemDetails` sends them, and the new `fromProblemDetails(body, sources)` restores the typed error, including the members of a combined error. The compiler rejects unknown fields, values JSON would change, and errors without a 4xx status. `InferReceived` names the client-side type.
