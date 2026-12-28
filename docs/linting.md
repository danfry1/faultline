# Linting

The lint rules report what TypeScript cannot, such as errors that are thrown and never handled. For an overview of the whole project, see [the command line](./command-line.md). They run in Oxlint and in [ESLint](#eslint). [Getting started](./getting-started.md#turn-on-the-linter) shows the setup.

## Presets

| Preset | `no-leaked-error` | `no-unused-result` | `uncovered-switch` | `no-raw-throw` | `uncovered-catch` | `throw-type-mismatch` |
|---|---|---|---|---|---|---|
| `recommended` | error | error | error | warn | warn, for `attempt` only | off |
| `strict` | error | error | error | warn | warn | error |
| `all` | error | error | error | error, for every `throw` | error | error |

Start with `recommended`. Move to `strict` once your most-used functions are declared with [`throws`](./throw-and-catch.md#declare-what-a-function-throws). Choose `all` only if the codebase returns [Results](./results.md) everywhere.

## Rules

### no-leaked-error

```ts
Response.json(getUser(id)); // reported: a failure sends its data, context and causes
```

An error or a `Result` that is turned into JSON has everything in it, as it does for logs. Send `toResponse(result)`, `toErrorResponse(error)`, `toProblemDetails(error)` or the value instead. The same goes for a value with an error somewhere inside, such as `const body = { error }`, and for the `e` of a `catch` block, which can be any error. The rule knows `Response.json`, `new Response(JSON.stringify(…))`, and `json`, `send` and `end` of a response in Express, Fastify, Hono and Node.

To send everything to a service that you trust, say so with `serializeError(error)` or `serializeResult(result)`, which are not reported.

### no-unused-result

```ts
chargeCard(user, cart.total); // reported: if the card is declined, nobody finds out
```

Handle the result, return it, or write `void chargeCard(…)` to discard it on purpose.

### uncovered-switch

```ts
const result = await chargeCard(user, cart.total);
if (isErr(result)) {
  switch (result.error._tag) { // reported: nothing happens for Payment.Unavailable
    case 'Payment.Declined':
      alert('Try another card');
  }
}
```

TypeScript only reports a missing case when the function has to return a value. Add the case or a `default`, or deal with the other errors after the switch, for example with `return result`. `result.match({ … })` needs no rule, because it does not compile without every case.

### no-raw-throw

Reports `throw new Error(…)`. A failure that a caller might handle deserves a definition. Helpers that take a `never`, such as `assertNever`, are left alone.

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

The same goes for `loadAccount(id).catch(() => null)`.

End the block with `throw e` to pass on what you do not handle, keep the error as the cause of another one, or give it to a function that handles it, such as `return errorResponse(e)`. Logging it does not count. When someone adds an error to `loadAccount`, every catch block that drops it is reported.

`attempt` and `attemptAsync` are checked as well, because they turn every error that `errors` does not name into `System.Unexpected`:

```ts
const account = await attemptAsync(() => loadUser(id)); // reported if loadUser declares errors
const kept = await attemptAsync(() => loadUser(id), { errors: UserErrors });
```

An error given to `mapUnknown` counts as handled. This part is on in every preset. To have it alone, set the rule to `['warn', { only: 'attempt' }]`.

### throw-type-mismatch

Reports a function that throws an error missing from its `throws` list, itself or through a function it calls.

## Apply a suggestion

Editors offer these for a report, and `oxlint --fix-suggestions` applies the first one everywhere. Missing imports are added.

| Report | Suggestions |
|---|---|
| A function throws an error that `throws` does not list | Add the error to the list |
| A catch block ignores every error | Keep the block for the errors it can get, and rethrow anything else. Or rethrow those errors |
| A catch block handles some errors and drops others | Rethrow the others |
| `narrowError` is not given every error | Add the missing ones |
| `attempt` hides errors | Name them in `errors` |

The first one for a catch block also stops it from hiding bugs:

```ts
try {
  return await getUser(id);
} catch (error) {
  if (!isErrorTag(error, UserErrors.NotFound) && !isErrorTag(error, UserErrors.Unauthorized)) throw error; // added
  return null;
}
```

They change what the code does or declares, so `--fix` leaves them alone. Look at the result before you commit it. If some reports are left, run the command again: fixes in one file that add the same imports are applied one at a time.

## Limits

The two catch rules see only functions declared with `throws`, or that return a `TypedPromise`. See [the full list](https://github.com/danfry1/faultline/blob/main/packages/eslint-plugin-faultline/LIMITATIONS.md) of what they miss.

## ESLint

The same plugin and presets work in ESLint:

```js
// eslint.config.js
import tseslint from 'typescript-eslint';
import faultline from 'eslint-plugin-faultline';

export default tseslint.config({
  files: ['**/*.ts', '**/*.tsx'],
  languageOptions: { parser: tseslint.parser },
  ...faultline.configs.recommended,
});
```

`projectService` is not needed: the plugin reads types with TypeScript 7 itself. typescript-eslint still needs an older version, so install 7 next to it:

```bash
npm install -D @typescript/native@npm:typescript@7
```

Both versions come with a `tsc` command, and `npx tsc` can run either one. `npx tsc -v` shows which.
