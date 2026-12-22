---
"eslint-plugin-faultline": minor
---

Add the `no-unused-result` rule, on in every preset. It reports a `Result` or `Promise<Result>` that nothing receives, which would silently discard its error. It needs type information and does nothing without it.
