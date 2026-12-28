# Lint rules: known limitations

The `eslint-plugin-faultline` rules use type-aware analysis. Some patterns are inherently difficult or impossible to analyze statically. This document captures what the rules currently miss, so adopters know where to apply manual review.

## `no-leaked-error`

The rule goes by the type of what is sent, including the properties of objects and lists in it. It misses what the type does not say: a value of type `unknown` or `object`, and a `Record<string, AppError>`. The `e` of a `catch` block is reported when it is sent as it is or in an object literal, but not through a variable. It looks at no more than 200 types for one value, and does not know `ctx.body = error` in Koa.

## `no-unused-result`

Only statements are checked. A Result returned from a callback whose return value is ignored, such as `orders.forEach((order) => save(order))`, or assigned to a variable that is never read, is not reported.

## `uncovered-switch`

Only `switch (error._tag)` is checked, not a chain of `if`, `switch (error.code)`, or a tag that was stored in a variable first. An error whose tag can be anything, such as a plain `AppError`, is not reported. Any use of the error after the switch counts as handling the others, even logging it.

## `uncovered-catch`

### Design constraint: requires declared error return types

The rule reads the errors of a call from its return type. Only functions declared with `throws(errors, fn)` or a `TypedPromise<T, E>` return type carry them. For any other function the rule reports nothing, even if it throws faultline errors at runtime.

**Workaround:** declare what the function throws:

```ts
const getUser = throws(UserErrors.NotFound, async (id: string) => {
  if (!id) throw UserErrors.NotFound({ userId: id });
  return { id };
});
```

A `throw` written directly in the try block is always seen. A function that returns a `Result` does not throw its errors, so it is ignored.

### Passing the error on counts as handling it

With `isErrorTag`, the rule reports errors that the catch block neither tests for nor passes on. Rethrowing the error, or giving it to any function (`log(e)`), counts as passing it on.

A catch block that tests for nothing may give the error to a function, such as `errorResponse(e)`. The rule trusts that function to handle it. It does not trust `console`, methods and functions named `log`, `debug`, `info`, `warn`, `error` or `trace`, `String(e)` and `JSON.stringify(e)`.

### Options of `attempt` that are kept elsewhere

`attemptAsync(fn, options)` and `{ ...options }` are not reported, because the options may name the errors or have a `mapUnknown`. A mapper is trusted with every error. Only `attempt` and `attemptAsync` imported from `faultline` are checked.

### Getter access is not a CallExpression

```ts
class Service { get value() { throw E.Bad(); return 0; } }
try { new Service().value; } catch (e) {}
```

The rule scans `CallExpression` nodes; getter access is a `MemberExpression`. TypeScript resolves getter signatures, but the ESTree visitor pattern used by the rule relies on `CallExpression` to trigger signature resolution. The `class-methods` torture fixture marks getter detection as `shouldNotReport` for this reason.

**Workaround:** expose getters as regular methods with a `TypedPromise` return type annotation.

### Generic helpers with external definitions

Inline arrow lambdas passed to generic helpers (`runWith(() => { throw E.Foo(); })`) are detected — the rule descends into the arrow expression, and the `generics` fixture confirms this works. But if the generic helper is defined in a different file with an opaque `<T>(fn: () => T) => T` signature, the type system cannot recover the inner throws — the helper's return type resolves to `T`, not to a faultline-typed union.

**Workaround:** annotate the helper's return type explicitly, or refactor away from generic identity wrappers when faultline errors are involved.

### `walkNode` does not descend into async closures

Throws inside `setTimeout(async () => ...)` or similar deferred async callbacks happen on a future tick and don't propagate to the surrounding try. The rule skips `async` function literals to avoid misattributing those throws to the outer catch.

Synchronous inline lambdas (e.g., `runWith(() => ...)`) ARE descended into because their throws DO propagate synchronously to the enclosing try block.

The callback in `await Promise.all(ids.map(async (id) => …))` is descended into as well, because the `await` brings its errors back.

This is intentional design, not a bug — listed here so the asymmetry is clear.

## `throw-type-mismatch`

### Calls it cannot see through

The errors of awaited and returned promises are checked, including in ternaries, `a ?? b`, `Promise.all` and `Promise.race`, and when the promise was stored in a variable first. The type has to say `TypedPromise`: an `async` function without `throws` returns a plain `Promise`, so its errors are only followed when it is written inline in `Promise.all(ids.map(async (id) => …))`.

### Dynamic throws of unknown-type values

```ts
async function declaresA(): TypedPromise<number, Infer<typeof E.A>> {
  const wrong: unknown = E.B();
  throw wrong; // reported as undeclaredThrow
}
```

The rule reports `throw <identifier>` when the surrounding function declares a TypedPromise error and the thrown variable's type has no resolvable `_tag`. The variable's actual runtime value is not inspected. If `wrong` happened to carry an `E.A` error at runtime, the rule would still report it as undeclared because the declared type is `unknown`.

## Performance

The rules open each TypeScript project once per run. A file that no `tsconfig.json` includes is checked with the options of the nearest one, which costs a little for every folder of such files.

## Out of scope

- Reflection-based throws (`Reflect.construct`, proxy traps, `Symbol.iterator` side effects)
- Throws from `eval`
- Throws from dynamically required/imported modules where the module path is not statically known (`require()` with a computed path resolves to `any`; there are no declared signatures to inspect)
- Throws routed through Promises that the rule cannot trace (custom queue libraries, etc.)

If you encounter a pattern not listed here that you believe a rule should detect, please file an issue with a minimal reproduction.
