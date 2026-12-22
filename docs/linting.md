# Linting

The lint rules report what TypeScript cannot: errors that are thrown and never handled. They run in Oxlint and in [ESLint](#eslint). [Getting started](./getting-started.md#turn-on-the-linter) shows the setup.

## Presets

| Preset | `no-leaked-error` | `no-unused-result` | `no-raw-throw` | `uncovered-catch` | `throw-type-mismatch` |
|---|---|---|---|---|---|
| `recommended` | error | error | warn | off | off |
| `strict` | error | error | warn | warn | error |
| `all` | error | error | error, for every `throw` | error | error |

Start with `recommended`. Move to `strict` once your most-used functions are declared with [`throws`](./throw-and-catch.md#declare-what-a-function-throws). Choose `all` only if the codebase returns [Results](./results.md) everywhere.

## Rules

### no-leaked-error

```ts
Response.json(getUser(id)); // reported: a failure sends its data, context and causes
```

An error or a `Result` that is turned into JSON has everything in it, as it does for logs. Send `toErrorResponse(error)`, `toProblemDetails(error)` or the value instead. The rule knows `Response.json`, `new Response(JSON.stringify(…))`, and `json`, `send` and `end` of a response in Express, Fastify, Hono and Node.

To send everything to a service that you trust, say so with `serializeError(error)` or `serializeResult(result)`, which are not reported.

### no-unused-result

```ts
chargeCard(user, cart.total); // reported: if the card is declined, nobody finds out
```

Handle the result, return it, or write `void chargeCard(…)` to discard it on purpose.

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

An error given to `mapUnknown` counts as handled.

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

## Command line

```bash
npx faultline                       # the whole project, in the terminal
npx faultline --html errors.html    # the same as a page, with a diagram per error
npx faultline check                 # problems only; fails CI if there are errors
npx faultline diff main             # what this branch changes
npx faultline explain User.NotFound # all about one error
```

```
Booking errors.ts
  SoldOut  409  clients see seatsLeft
    created     openStore.hold (store.ts:29)
    reaches     openStore.reserve, book, createBooking
    handled     submit (client.ts:24)
    sent by     serve
```

It follows every error from the line that creates it, through the functions that fail with it, to the code that handles it. `sent by` lists functions that turn it into a response. `ends in` lists functions that call something failing with the error, and neither name it, send it nor pass it on: often a catch-all, sometimes a mistake. `undeclared` lists functions that throw an error, or let one through, without saying so: wrap them in `throws` to have the linter check their callers. `check` reports duplicate tags and codes, errors that nothing creates, errors without a status that are sent to clients, boundaries that miss a case, and errors [missing from API docs](./server-and-client.md#keep-the-documentation-complete). Add `--json` to use the data yourself.

### Routes and error handlers

In Express, Hono and Fastify, a route throws and the framework gives the error to one handler for the whole app. The command follows it there:

```
User errors.ts
  NotFound  404
    created     getUser (users.ts:9)
    reaches     GET /users/:id
    sent by     app error handler
```

A route has the path of the router it is part of, and the nearest error handler gets its errors. In Express, `next(error)` and `.catch(next)` count as passing one on. If an app has no error handler, the error `ends in` the route, and the framework answers with a response of its own.

Express 4 does not catch what an `async` route throws, so wrap those routes or call `next`. The command assumes Express 5, which does.

### Next.js

Route handlers, pages, layouts and server actions are shown by what they are: `GET /api/users/:id`, `page /users`, `signUp action`. Errors of pages, of the server components in them, and of `generateMetadata` and `generateViewport` are followed to the nearest `error.tsx`. Those of `proxy.ts`, `generateStaticParams` and files such as `sitemap.ts` end there, as Next.js has nothing that handles them.

`check` reports what does not reach the browser as you would expect:

- a route handler or `proxy.ts` that throws an error with a 4xx status, as Next.js answers with a 500
- a server action that throws one, as Next.js hides what it says
- a server action that returns a `Result`, which is an error, as the browser never gets the value

[Server and client](./server-and-client.md#nextjs) shows what to do instead.

### Look up one error

When an error turns up in the logs, `npx faultline explain` tells its story. It takes the tag, the code, or a part of either:

```
$ npx faultline explain BOOKING_SOLD_OUT

Booking.SoldOut  BOOKING_SOLD_OUT
Defined at errors.ts:16

Clients get
  HTTP 409, with its code, the message, `seatsLeft`

Created
  store.ts:29
    return err(BookingErrors.SoldOut({ eventId, seatsLeft: event.seats_left }));

Path, from where it starts to where it ends
  openStore.hold store.ts:16  creates it
  └ openStore.reserve store.ts:40
    └ book service.ts:20
      └ serve server.ts:6  sends it to clients
  createBooking client.ts:7  gets it from a response, or from code that does not declare it
  └ submit client.ts:16  handles it

Handled by name
  client.ts:24
    case 'Booking.SoldOut': form.fields.seats = `Only ${e.data.seatsLeft} left`; break;
```

### Review what a branch changes

A new error is a change for everyone who calls the function, and a removed field can break a client. Neither stands out in a code review. `npx faultline diff main` lists them:

```diff
+ Booking.CardDeclined
+   code           BOOKING_CARD_DECLINED
+   status         402
+   clients see    the message, reason
+   can fail       book, createBooking
+   sent by        serve

  Booking.SoldOut
-   status         409
+   status         410
-   clients see    seatsLeft
```

It compares the files as they are now with the commit where the branch left `main`. Without a name, it compares with the last commit. `can fail` lists exported functions only. Moving or rewriting code that keeps the same errors shows `No errors changed.`

Your repository is not touched: the old version is read into a temporary folder, with links to the packages and generated files you have now. If the branch updates a dependency, the old version is read with the new one.

To add it to pull requests, print it in a `diff` block, which GitHub colors:

```yaml
- uses: actions/checkout@v6
  with:
    fetch-depth: 0 # to find where the branch started
- run: npm ci
- run: |
    { echo '```diff'; npx faultline diff "origin/$GITHUB_BASE_REF"; echo '```'; } >> "$GITHUB_STEP_SUMMARY"
```

### Start in an existing project

In a project that does not use faultline yet, it lists every `throw new …` by class and file, as a place to start.

The command comes with the `faultline` package and needs TypeScript 7.1 or later, like the lint rules.
