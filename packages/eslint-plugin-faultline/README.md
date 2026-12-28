# eslint-plugin-faultline

Type-aware lint rules for [Oxlint](https://oxc.rs) and ESLint, for [faultline](https://github.com/danfry1/faultline) — typed errors for TypeScript, from the database to the browser.

The plugin is Stage 2 of faultline's adoption path: once your errors are typed factories, these rules tell you when a `catch` block misses an error type, when a `throw` drifts from a function's declared error union, or when a raw `new Error()` should be a typed factory.

## Install

```bash
npm install -D eslint-plugin-faultline oxlint typescript@7
```

```js
// oxlint.config.ts
import faultline from 'eslint-plugin-faultline';
import { defineConfig } from 'oxlint';

export default defineConfig({
  jsPlugins: ['eslint-plugin-faultline'],
  rules: { ...faultline.configs.recommended.rules },
});
```

In `.oxlintrc.json`, list the rules instead:

```json
{
  "jsPlugins": ["eslint-plugin-faultline"],
  "rules": {
    "faultline/no-leaked-error": "error",
    "faultline/no-unused-result": "error",
    "faultline/uncovered-switch": "error",
    "faultline/no-raw-throw": ["warn", { "allowAppErrors": true }]
  }
}
```

The rules read types with TypeScript 7.1 or later, which the plugin runs itself, because Oxlint gives plugins no type information. JavaScript plugins are in alpha in Oxlint. For ESLint, see [the documentation](https://danfry1.github.io/faultline/docs/linting.html#eslint).

## Presets

Faultline is adopted in stages — the presets mirror that path. Start with `recommended` and tighten as you go.

| Preset | Stage | `no-leaked-error` | `no-unused-result` | `uncovered-switch` | `no-raw-throw` | `uncovered-catch` | `throw-type-mismatch` |
|---|---|---|---|---|---|---|---|
| `recommended` | 1 — typed factories | `error` | `error` | `error` | `warn` (allows `throw AppError`) | `warn` (`attempt` only) | off |
| `strict` | 2 — handle errors in catches | `error` | `error` | `error` | `warn` | `warn` | `error` |
| `all` | 3 — Result types everywhere | `error` | `error` | `error` | `error` (no throws) | `error` | `error` |

In ESLint, spread the whole preset (`...faultline.configs.strict`). In Oxlint, spread its `rules`.

## Rules

### `no-leaked-error`

Reports an error or a `Result` that is sent to a client as it is, such as `Response.json(result)` or `res.json(error)`, or inside another value, such as `res.json(body)` with an error in `body.error`. The `e` of a `catch` block counts as well. Its JSON includes `data`, `context` and causes. Use `toResponse`, `toErrorResponse`, `toProblemDetails` or `toClientResult`.

### `no-unused-result`

Reports a `Result` or `Promise<Result>` that nothing receives, such as `await save(order);`. An error returned as a value is easy to drop without noticing, and TypeScript does not warn. Handle it, return it, log it with `.tapError(…)`, or write `void save(order)` to discard it on purpose.

### `uncovered-switch`

Reports a `switch (error._tag)` that has no case for some of the errors and no `default`, so that nothing happens when they occur. TypeScript only notices when the function has to return a value. Code after the switch that deals with the other errors is enough, such as `return err(error)`.

### `no-raw-throw`

Flags `throw new Error(...)` (and other raw throws) in favor of typed faultline factories. With `{ allowAppErrors: true }`, throwing a faultline error is allowed, whether it is created there or comes from a variable, and only throws without a type are reported. At Stage 3 (`all`), all throws are reported in favor of `Result`/`attempt`.

### `uncovered-catch`

Ensures a `catch` block accounts for every faultline error type the `try` block can produce. It extracts error tags from the error-typed return signatures of functions called inside the `try`, then checks that `narrowError` / `isErrorTag` handling covers them. Surfaces the case where a new error type is added upstream and an existing catch silently fails to handle it.

Also reports `attempt(fn)` and `attemptAsync(fn)` when `fn` declares errors that the `errors` option does not name, because they become `System.Unexpected`.

### `throw-type-mismatch`

Checks functions that declare their errors, with `throws(errors, fn)` or a `TypedPromise<T, E>` return type. Every `throw`, and every error of an awaited or returned call, must be declared or caught in the function.

## Suggestions

`uncovered-catch` and `throw-type-mismatch` suggest a fix for most reports, with the imports it needs: declare the error, rethrow it, name it in the `errors` of `attempt`, or keep a catch block for the errors it is meant for. Apply them in the editor, or everywhere with `oxlint --fix-suggestions`. See [the documentation](https://danfry1.github.io/faultline/docs/linting.html#apply-a-suggestion).

## Known limitations

These rules use static type analysis, and some patterns can't be analyzed reliably (implicit return types, generic helpers, dynamic throws, getters, etc.). Each is documented — with the rationale and a workaround — in [LIMITATIONS.md](./LIMITATIONS.md). Read it before filing a false-negative report; the gap may be a documented constraint with a one-line fix on your side (usually: annotate the throwing function's error-typed return).

## License

MIT © Daniel Fry
