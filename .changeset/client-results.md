---
'faultline': minor
---

`toClientResult(result)` turns a `Result` into a plain object that is safe to send to a client, for server actions, RPC calls and messages. `fromClientResult(sent, SignupErrors)` restores it with typed errors, and does not compile if the server can send a 4xx error that the definitions leave out.
