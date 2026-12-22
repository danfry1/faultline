---
"faultline": minor
---

Production behavior changes:

- Stacks are captured when `NODE_ENV=production`. They were off by default, which left error reporters without a trace. Traces now start at the code that created the error rather than inside faultline.
- `captureStack: false` leaves `stack` as its `Name: message` line instead of `undefined`, and avoids most of the cost of creating an error.
- `attemptAsync` does not start work when its signal is already aborted, and keeps the abort reason as the cause.
- Factories ignore extra arguments instead of throwing a `TypeError`, so they can be passed as callbacks (`mapUnknown: Errors.Failed`).

Redaction fixes:

- A path ending in a wildcard, such as `data.credentials.*`, redacts everything below it. It used to redact nothing.
- `redactPaths` now applies to thrown values that are not `AppError`s.
- Configuration is shared between the ESM and CommonJS builds. Redaction configured through one did not apply to the other.

Serialization fixes:

- Output is limited to 100,000 values. A few dozen objects linking to each other used to expand to gigabytes.
- Class instances are written key by key instead of as `[object Object]`, and binary data as its size.
- `toJSON()` types `data` as `unknown`, because serializing changes it.
- Serializing no longer throws on cyclic causes, invalid dates, throwing getters or null-prototype objects.
- A value referenced twice is no longer replaced with `[Circular]`.
- Native cause chains, `code` and `AggregateError` members are kept, and combined errors keep the full detail of each member.
- `deserializeError` returns a `Result` for malformed `context` and very deep causes instead of throwing.

`.match()` and boundaries no longer let a deserialized tag such as `ok` or `constructor` select a handler, and an error whose `message` function throws keeps its tag. A boundary handler that throws produces `System.BoundaryViolation`, so `boundary.try()` never throws.
