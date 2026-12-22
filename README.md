# faultline

[![npm](https://img.shields.io/npm/v/faultline.svg)](https://www.npmjs.com/package/faultline)
[![CI](https://github.com/danfry1/faultline/actions/workflows/ci.yml/badge.svg)](https://github.com/danfry1/faultline/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://www.npmjs.com/package/faultline?activeTab=dependencies)

Typed errors for TypeScript, from the database to the browser.

Define an error once. That one definition gives you an `Error` to throw or return, a safe HTTP response, the same typed error back in the client, and a compiler or lint error when someone forgets to handle it.

**Define it**, in a file the server and the client share:

```ts
import { defineErrors } from 'faultline';

const SignupErrors = defineErrors('Signup', {
  EmailTaken: {
    status: 409,
    message: (data: { email: string; existingUserId: string }) => `${data.email} is already registered`,
    expose: { email: 'string' }, // existingUserId never leaves the server
  },
});
```

**Throw it** on the server, and turn whatever was thrown into a response:

```ts
import { toErrorResponse } from 'faultline';

async function handler(request: Request) {
  try {
    const { email } = (await request.json()) as { email: string };
    const existing = await db.users.findByEmail(email);
    if (existing) throw SignupErrors.EmailTaken({ email, existingUserId: existing.id });
    return Response.json(await db.users.create({ email }), { status: 201 });
  } catch (thrown) {
    return toErrorResponse(thrown); // anything unexpected becomes a bare 500
  }
}
```

**Handle it** in the browser, with its type intact:

```ts
import { fromErrorResponse } from 'faultline';

const response = await fetch('/api/signup', { method: 'POST', body: JSON.stringify({ email }) });
if (!response.ok) {
  const error = await fromErrorResponse(response, SignupErrors);

  if (error._tag === 'Signup.EmailTaken') showFieldError('email', `${error.data.email} is taken`);
  else showBanner('Something went wrong. Try again.');
}
```

Reading `error.data.existingUserId` there does not compile, because the server never sends it.

No dependencies, no runtime to adopt, under 8 KB minified and gzipped if you use all of it.

**[Read the documentation](https://danfry1.github.io/faultline/)**, or see one small app that does all of this: [`examples/booking`](https://github.com/danfry1/faultline/tree/main/examples/booking).

## Install

```bash
npm install faultline
npm install -D eslint-plugin-faultline  # recommended
```

Faultline supports TypeScript 7.1 and later. [Getting started](https://github.com/danfry1/faultline/blob/main/docs/getting-started.md) takes about five minutes.

## Why

TypeScript checks the shape of your data, but not of your failures. A `catch` gives you `unknown`. So the same failure gets described again at every layer: an error class in the service, a rollback rule around the transaction, a status code in the route, a string comparison in the client. Those copies drift apart, and nothing tells you when they do.

With faultline each layer reads the one definition:

| Layer | What the definition gives you |
|---|---|
| Service | A real `Error` with a tag, a code, a status and typed data. [Throw it](https://github.com/danfry1/faultline/blob/main/docs/throw-and-catch.md) or [return it](https://github.com/danfry1/faultline/blob/main/docs/results.md) |
| Database | A [transaction that rolls back](https://github.com/danfry1/faultline/blob/main/docs/transactions.md) when its work returns an error |
| HTTP | An [RFC 9457 response](https://github.com/danfry1/faultline/blob/main/docs/server-and-client.md#send-a-response) with nothing internal in it |
| Client | The [same typed error](https://github.com/danfry1/faultline/blob/main/docs/server-and-client.md#handle-it-in-the-client), checked on arrival |
| Logs | [JSON that never throws](https://github.com/danfry1/faultline/blob/main/docs/logging.md), with context, causes and redaction |
| Compiler and linter | [A failed check](https://github.com/danfry1/faultline/blob/main/docs/linting.md) when a new error is not handled |

You can adopt one layer at a time, and keep `throw` and `catch` for as long as you like.

## Return errors, if you prefer

Where a function has several expected failures, return them. The compiler then collects every error, and does not let you forget one:

```ts
import { err, gen } from 'faultline';

const checkout = (userId: string, cartId: string) =>
  gen(async function* () {
    const user = yield* await findUser(userId); // stops here if there is no such user
    const cart = yield* await loadCart(cartId);
    if (cart.total === 0) return err(CartErrors.Empty());
    return { user, cart };
  });

const checkedOut = await checkout(userId, cartId);
checkedOut.match({
  ok: ({ user }) => `Thank you, ${user.name}`,
  'User.NotFound': () => 'Log in first',
  'Cart.NotFound': () => 'This cart has expired',
  'Cart.Empty': () => 'Your cart is empty', // remove a line, and it does not compile
});
```

It is ordinary `async` code, without a type of its own to learn. [Results](https://github.com/danfry1/faultline/blob/main/docs/results.md) covers the rest: wrapping code that throws, trying again, and collecting every error of a form.

## See every error in your project

`npx faultline` follows each error from the line that creates it to the code that handles it:

```
Booking errors.ts
  SoldOut  409  clients see seatsLeft
    created     openStore.hold (store.ts:29)
    reaches     openStore.reserve, book, createBooking
    handled     submit (client.ts:24)
    sent by     serve
```

It can also fail CI for errors that go wrong on the way, show how a branch changes them, and explain an error code from your logs. [More about the command](https://github.com/danfry1/faultline/blob/main/docs/command-line.md).

The [lint rules](https://github.com/danfry1/faultline/blob/main/docs/linting.md), for Oxlint and ESLint, report the same kind of mistake as you type: a `catch` that drops an error, a `Result` that nobody looks at, or private data on its way to a client.

## Documentation

- **Start:** [Getting started](https://github.com/danfry1/faultline/blob/main/docs/getting-started.md), or move over from [`try`/`catch`](https://github.com/danfry1/faultline/blob/main/docs/migrating-from-try-catch.md) or [neverthrow](https://github.com/danfry1/faultline/blob/main/docs/migrating-from-neverthrow.md)
- **Handle errors:** [Throw and catch](https://github.com/danfry1/faultline/blob/main/docs/throw-and-catch.md), [Results](https://github.com/danfry1/faultline/blob/main/docs/results.md), [Testing](https://github.com/danfry1/faultline/blob/main/docs/testing.md)
- **Find mistakes:** [Lint rules](https://github.com/danfry1/faultline/blob/main/docs/linting.md), [Command line](https://github.com/danfry1/faultline/blob/main/docs/command-line.md)
- **Across layers:** [Server and client](https://github.com/danfry1/faultline/blob/main/docs/server-and-client.md), [OpenAPI](https://github.com/danfry1/faultline/blob/main/docs/openapi.md), [Transactions](https://github.com/danfry1/faultline/blob/main/docs/transactions.md), [Boundaries](https://github.com/danfry1/faultline/blob/main/docs/boundaries.md), [Logging](https://github.com/danfry1/faultline/blob/main/docs/logging.md)
- **Without a server:** [Tools, workers and libraries](https://github.com/danfry1/faultline/blob/main/docs/tools-workers-and-libraries.md)
- **Reference:** [API](https://github.com/danfry1/faultline/blob/main/docs/api.md), [comparison with neverthrow, better-result and Effect](https://github.com/danfry1/faultline/blob/main/docs/comparison.md)

## Contributing

[CONTRIBUTING.md](https://github.com/danfry1/faultline/blob/main/CONTRIBUTING.md) explains the setup. Found a bug? [Open an issue](https://github.com/danfry1/faultline/issues). For a vulnerability, follow [SECURITY.md](https://github.com/danfry1/faultline/blob/main/SECURITY.md) instead.

## License

MIT © Daniel Fry
