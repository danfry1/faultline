# Command line

`npx faultline` shows every error in a project: where it is created, which functions fail with it, and where it is handled. It comes with the `faultline` package and needs no setup.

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

| Line | Lists |
|---|---|
| `created` | The code that creates the error |
| `reaches` | The functions that fail with it |
| `handled` | The code that names it, such as a `case` or `isErrorTag` |
| `sent by` | The functions that turn it into a response |
| `ends in` | The functions and files that get it, but neither name it, send it nor pass it on: often a catch-all, sometimes a mistake |
| `undeclared` | The functions that throw it, or let it through, without saying so. Wrap them in [`throws`](./throw-and-catch.md#declare-what-a-function-throws) to have the linter check their callers |

Add `--json` to use the data yourself.

## Check it in CI

`npx faultline check` prints only what is wrong. It fails if there are errors, and passes if there are only warnings:

- **Errors:** a tag that is defined twice, a misspelled tag in `isErrorTag(e, 'User.NotFond')`, a [boundary](./boundaries.md) that misses a case, and a Next.js action that returns a `Result`.
- **Warnings:** a code that is used twice, an error that nothing creates, an error without a status that is sent to clients, one that is [missing from the API docs](./openapi.md#keep-the-documentation-complete), and code that does not compile, as its errors cannot be followed.

Files named `*.test.ts` or `*.spec.ts` are not read, so an error that only a test creates counts as never created. One that a method of an interface declares does not, because its implementation may be elsewhere.

## Routes and error handlers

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

## Look up one error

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

## Review what a branch changes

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

## Start in an existing project

In a project that does not use faultline yet, `npx faultline` lists every `throw new …` by class and file, as a place to start.
