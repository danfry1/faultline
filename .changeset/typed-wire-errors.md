---
"faultline": minor
---

Errors keep their type across the network. A definition lists the `data` fields a client may see in `expose`, with a check for each: `expose: { email: 'string' }`. `toProblemDetails` sends them, and the new `fromProblemDetails(body, sources)` checks them and restores the typed error. A check can be a type name, a list of allowed values, a type guard or a Standard Schema, and the compiler verifies that it fits the field. `InferReceived` names the client-side type.

`flattenErrors(error)` lists the members of a combined error, or the error itself, so one handler per tag covers both.
