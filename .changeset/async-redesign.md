---
"faultline": minor
---

`TaskResult` is removed. Async code now uses plain `Promise<Result>`, so there is one kind of result to learn and no `.run()` to forget.

- `attemptAsync(fn, options)` runs immediately and returns `Promise<Result>`. Pass a signal as `{ signal }`. `System.Cancelled` and the new `System.Timeout` outcome (from `AbortSignal.timeout()`) are in the error type only when a signal is passed. `mapAbort` is removed; use `.catchTag('System.Cancelled', …)` or `.mapErr(…)`.
- `gen` runs several fallible steps as straight-line code. `yield*` unwraps each `Result` and stops at the first error, and the errors of every step are inferred.
- `mapUnknown` may return `undefined` for a throw it does not recognize, which becomes `System.Unexpected`. What was thrown is always kept as the cause.
- `attempt` rejects async functions at compile time. Their rejections used to go unhandled.
- The standalone `catchTag()` and `Result.toTask()` are removed. Use the `.catchTag()` method.

To migrate, replace `await attemptAsync(fn).run({ signal })` with `await attemptAsync(fn, { signal })`, and `.map`/`.andThen` chains on a task with `gen`.
