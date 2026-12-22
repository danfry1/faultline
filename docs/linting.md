# Linting

The ESLint plugin reports what TypeScript cannot: errors that are thrown and never handled. [Getting started](./getting-started.md#turn-on-the-linter) shows the setup.

## Presets

| Preset | `no-unused-result` | `no-raw-throw` | `uncovered-catch` | `throw-type-mismatch` |
|---|---|---|---|---|
| `recommended` | error | warn | off | off |
| `strict` | error | warn | warn | error |
| `all` | error | error, for every `throw` | error | error |

Start with `recommended`. Move to `strict` once your most-used functions are declared with [`throws`](./throw-and-catch.md#declare-what-a-function-throws). Choose `all` only if the codebase returns [Results](./results.md) everywhere.

## Rules

### no-unused-result

```ts
chargeCard(user, cart.total); // reported: if the card is declined, nobody finds out
```

Handle the result, return it, or write `void chargeCard(…)` to discard it on purpose.

### no-raw-throw

Reports `throw new Error(…)`. A failure that a caller might handle deserves a definition.

### uncovered-catch

```ts
const loadAccount = throws([UserErrors.NotFound, UserErrors.Unauthorized], async (id: string) => {
  const user = await db.users.find(id);
  if (!user) throw UserErrors.NotFound({ userId: id });
  if (!user.name) throw UserErrors.Unauthorized();
  return user;
});

try {
  await loadAccount(id);
} catch (e) {
  // reported: this catch block does not handle User.Unauthorized
  if (isErrorTag(e, UserErrors.NotFound)) return createProfile(id);
}
```

End the block with `throw e` to pass on what you do not handle. When someone adds an error to `loadAccount`, every catch block that drops it is reported.

### throw-type-mismatch

Reports a function that throws an error missing from its `throws` list, itself or through a function it calls.

## Limits

The two catch rules see only functions declared with `throws`, or that return a `TypedPromise`. See [the full list](https://github.com/danfry1/faultline/blob/main/packages/eslint-plugin-faultline/LIMITATIONS.md) of what they miss.

## Command line

```bash
npx faultline <command> [path] [--json]
```

The CLI ships with the `faultline` package and statically analyzes your project with the TypeScript compiler, so it needs `typescript` installed in the project (an optional peer dependency; the library itself does not use it).

| Command | Description |
|---|---|
| `catalog` | List all error definitions in the project |
| `graph` | Visualize boundary mappings between error groups |
| `lint` | Detect raw throws and transport leaks |
| `doctor` | Diagnose duplicate tags, missing boundary cases, and more |
