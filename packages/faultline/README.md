# faultline

[![npm](https://img.shields.io/npm/v/faultline.svg)](https://www.npmjs.com/package/faultline)
[![CI](https://github.com/danfry1/faultline/actions/workflows/ci.yml/badge.svg)](https://github.com/danfry1/faultline/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://www.npmjs.com/package/faultline?activeTab=dependencies)

The incremental type-safe error system for TypeScript.

Define your errors. Throw them like normal. The ESLint plugin tells you when you miss something. Adopt Result types and boundaries when you're ready — or don't. Either way, your app is better off.

```ts
import { defineErrors } from 'faultline';

const UserErrors = defineErrors('User', {
  NotFound: {
    status: 404,
    message: (data: { userId: string }) => `User ${data.userId} not found`,
  },
  Unauthorized: { status: 401 },
});

// Just throw — it's a real Error with typed data, a code, and a status
throw UserErrors.NotFound({ userId: '42' });
```

## Why

TypeScript tells you the shape of your data, but not the shape of your failures. Catch blocks give you `unknown`. Hand-rolled error classes drift out of sync. A new error type gets added and nothing tells you to handle it.

Faultline fixes this incrementally. You don't need to rewrite your app. You don't need to learn a new paradigm. Start with what you already know — `throw` and `catch` — and let the tooling guide you forward.

## How faultline differs

**vs. neverthrow, ts-results, true-myth.** These are solid Result-type libraries. Faultline's difference is that it doesn't ask you to convert your throws first. Stage 1 — typed factories plus the ESLint plugin — delivers most of the value while your code keeps using `throw` and `catch`. Result types are there when you want them at Stage 3.

**vs. Effect.** Effect is more powerful and more mature. Faultline is narrowly focused on errors: no effect system, no runtime, no scheduler. Just typed errors plus optional Results. The learning curve is hours, not weeks.

**vs. typed `Error` subclasses.** Custom Error classes work. Faultline derives consistent tags, codes, status values, and serialization from a single declaration, ships an ESLint plugin that catches drift, and gives you a smooth path to Result types if you want them later.

**vs. the `?=` proposal.** You may have seen the TC39 [Safe Assignment Operator (`?=`) proposal](https://github.com/nicolo-ribaudo/tc39-proposal-safe-assignment-operator) or libraries that return `[error, value]` tuples. Faultline uses discriminated unions instead because: (1) TypeScript narrows discriminated unions more reliably than tuple truthiness — after `if (isErr(result))`, the compiler *guarantees* the error type; (2) the `?=` proposal doesn't type the error — it's still `unknown`; (3) a single `result` value composes with `.match()`, returns cleanly from functions, and chains methods. If you prefer tuple syntax, a one-line helper gets you there and your errors stay fully typed (see "Why not `[err, value]` tuples?" below).

## Install

```bash
npm install faultline
npm install -D eslint-plugin-faultline  # recommended
```

## The Adoption Path

Faultline is designed to be adopted in stages. Start with Stage 1 — you'll get immediate value. Go further if and when it makes sense.

### Stage 1: Define and throw

Replace `throw new Error(...)` with typed error factories. Everything else stays the same.

**Define your errors once:**

```ts
import { defineErrors } from 'faultline';

const UserErrors = defineErrors('User', {
  NotFound: {
    status: 404,
    message: (data: { userId: string }) => `User ${data.userId} not found`,
  },
  InvalidEmail: {
    status: 400,
    message: (data: { email: string; reason: string }) => `Invalid email: ${data.email}`,
  },
  Unauthorized: { status: 401 },
});
```

Tags and codes are auto-generated:
- `UserErrors.NotFound(...)._tag` → `'User.NotFound'`
- `UserErrors.NotFound(...).code` → `'USER_NOT_FOUND'`

**Codes default to auto-generated `SCREAMING_SNAKE_CASE` from the tag.** If you have an existing error-code convention, pass an explicit `code` — it's preserved at the type level too, so downstream consumers see the literal string:

```ts
const UserErrors = defineErrors('User', {
  // Auto-generated: code === 'USER_NOT_FOUND'
  NotFound: {
    status: 404,
    message: (data: { userId: string }) => `User ${data.userId} not found`,
  },
  // Explicit: code === 'ERR_AUTH_401' (literal type preserved)
  Unauthorized: {
    code: 'ERR_AUTH_401',
    status: 401,
  },
});
```

**Throw them like you already do:**

```ts
async function getUser(id: string): Promise<User> {
  const user = await db.users.findUnique({ where: { id } });
  if (!user) throw UserErrors.NotFound({ userId: id });
  return user;
}
```

**Enable the ESLint plugin:**

```js
// eslint.config.js
import faultline from 'eslint-plugin-faultline';

export default [
  faultline.configs.recommended,
];
```

Now the linter warns whenever you `throw new Error(...)` instead of using a typed factory. That's it. Your errors now have consistent tags, codes, status values, typed data, and structured serialization. Every error is a real `Error` instance with full stack traces.

**Catch with type safety:**

```ts
import { isErrorTag, narrowError } from 'faultline';

try {
  const user = await getUser(id);
} catch (e) {
  // Check a specific error — data is fully typed
  if (isErrorTag(e, UserErrors.NotFound)) {
    console.log(e.data.userId); // string
  }
}
```

Or type everything at once with `narrowError`:

```ts
catch (e) {
  const error = narrowError(e, [UserErrors, PaymentErrors]);
  //    ^? Infer<typeof UserErrors> | Infer<typeof PaymentErrors> | UnexpectedError

  switch (error._tag) {
    case 'User.NotFound':     return { status: 404 };
    case 'User.Unauthorized': return { status: 401 };
    case 'Payment.Declined':  return { status: 402 };
    default:                  return { status: 500 };
  }
}
```

If all you need is an HTTP response, [`toProblemDetails`](#http-responses) does this mapping for you, without leaking internals.

**What you get at Stage 1:**
- Every error has a tag, code, status, and typed data
- `isErrorTag` and `narrowError` give you typed catch blocks
- The ESLint plugin catches `throw new Error(...)` and nudges you toward factories
- Structured serialization works out of the box (`error.toJSON()`)
- Zero changes to your existing async/await, try/catch patterns

### Stage 2: Typed catch blocks

When you're ready, turn up the ESLint rules:

```js
faultline.configs.strict
```

Then list what an async function throws. Arguments and return type are inferred, and it runs unchanged:

```ts
import { throws } from 'faultline';

const loadProfile = throws([UserErrors.NotFound], async (id: string) => {
  const user = await db.users.find(id);
  if (!user) throw UserErrors.NotFound({ userId: id });
  return user;
});

const user = await loadProfile(id).catch((e) => {
  // e: User.NotFound | Error, not any
  if (isErrorTag(e, UserErrors.NotFound)) return createProfile(e.data.userId);
  throw e;
});
```

Now the linter also:
- **Warns on uncovered catch blocks** — if a function throws `NotFound` and `Unauthorized`, the linter tells you when your catch handles only one of them and drops the other
- **Catches drift** — if a function throws an error it does not list, itself or through a function it calls, the linter flags it. Errors it catches don't count

In an interface or declaration there is no body to infer from, so write the type: `find(id: string): TypedPromise<User, Infer<typeof UserErrors.NotFound>>`.

You're still using `throw` and `catch`. But now the tooling ensures your catch blocks are complete.

### Stage 3: Result types

For code where you want the compiler to track every error through the pipeline — no exceptions, no `unknown`, no surprises — use `Result<T, E>`:

```ts
import { ok, err, isOk, isErr, type Result, type Infer } from 'faultline';

function getUser(id: string): Result<User, Infer<typeof UserErrors.NotFound>> {
  const user = db.get(id);
  if (!user) return err(UserErrors.NotFound({ userId: id }));
  return ok(user);
}
```

**Use Results with plain if/else — no chaining required:**

```ts
const result = getUser(id);

if (isErr(result)) {
  result.error._tag;        // 'User.NotFound' — literal type
  result.error.data.userId; // string — fully typed
  result.error.status;      // 404
  return;
}

// TypeScript knows this is ok — result.value is User
const user = result.value;
```

**Compose multiple Results with early returns:**

```ts
function updateUserEmail(userId: string, newEmail: string) {
  const userResult = getUser(userId);
  if (isErr(userResult)) return userResult;

  const emailResult = validateEmail(newEmail);
  if (isErr(emailResult)) return emailResult;

  return ok({ ...userResult.value, email: emailResult.value });
  // Return type: Result<User, User.NotFound | User.InvalidEmail>
}
```

This is just normal imperative code. No new paradigm — just typed errors instead of `unknown`. For longer sequences, [`gen`](#several-steps) removes the repetition.

**Exhaustive match — remove a handler, get a compile error:**

```ts
result.match({
  ok: (user) => `Updated ${user.name}`,
  'User.NotFound': (e) => `No user ${e.data.userId}`,
  'User.InvalidEmail': (e) => `Bad email: ${e.data.reason}`,
});
```

**Chaining is also available** if you prefer a more functional style:

```ts
const result = getUser(userId)
  .andThen(user => validateEmail(newEmail).map(email => ({ ...user, email })));
// Result<User, User.NotFound | User.InvalidEmail>
```

**Recover from specific errors:**

```ts
getUser(userId)
  .catchTag('User.NotFound', (e) => ok({ id: e.data.userId, name: 'Guest', email: '' }));
// Result<User, never>
// NotFound is gone from the type — handled. Any other errors would remain.
```

**Collect all errors at once:**

```ts
const result = all([
  validateName(input.name),
  validateEmail(input.email),
  validateAge(input.age),
] as const);
// Ok → typed tuple [string, string, number]
// Err → System.Combined containing ALL validation errors
```

Enable the strictest ESLint config when you're here:

```js
faultline.configs.all
```

This errors on any raw `throw` and any uncovered catch — pushing you toward Result types for all error handling.

### Why not `[err, value]` tuples?

We chose discriminated unions over tuples (see "How faultline differs" above). If you prefer the tuple syntax, a one-line helper gets you there — and your errors stay fully typed:

```ts
function tryResult<T, E extends AppError>(
  result: Result<T, E>,
): [E, undefined] | [undefined, T] {
  return isErr(result) ? [result.error, undefined] : [undefined, result.value];
}

const [err, user] = tryResult(getUser(id));
if (err) {
  err.data.userId; // still typed
  return;
}
user.name; // still typed
```

## Going Deeper

These features are available at any stage but become especially powerful with Result types.

### Code That Throws

`attempt` and `attemptAsync` turn code that throws, yours or a library's, into a `Result`:

```ts
import { attempt, attemptAsync } from 'faultline';

const parsed = attempt(() => JSON.parse(raw) as unknown);
// Result<unknown, System.Unexpected>

const user = await attemptAsync(() => db.users.create({ email }), {
  // Name the failures you expect. Return undefined for the rest.
  mapUnknown: (thrown) =>
    isUniqueViolation(thrown)
      ? UserErrors.InvalidEmail({ email, reason: 'already registered' })
      : undefined,
});
// Result<User, User.InvalidEmail | System.Unexpected>
```

Whatever was thrown is kept as the error's `.cause`.

Pass a `signal` to stop waiting. Only then can the result be `System.Cancelled` or `System.Timeout`, so only then are they in its type:

```ts
const response = await attemptAsync(
  (signal) => fetch(`/api/users/${id}`, { signal }),
  { signal: AbortSignal.timeout(5_000) },
);
// Result<Response, System.Unexpected | System.Cancelled | System.Timeout>
```

Aborting stops the wait, not the work. Hand the signal to whatever does the work, as above, or a cancelled call can still commit its write.

### Several Steps

Async functions that can fail return `Promise<Result>`. There is no separate async type to learn. Use early returns, as in Stage 3, or `gen` when there are more than a couple of steps:

```ts
import { gen, err } from 'faultline';

const checkout = (userId: string, cartId: string) =>
  gen(async function* () {
    const user = yield* await findUser(userId);
    const cart = yield* await loadCart(cartId);
    if (cart.total === 0) return err(CartErrors.Empty());

    const charge = yield* await chargeCard(user, cart.total);
    return { user, charge };
  });
// Promise<Result<{ user: User; charge: Charge }, User.NotFound | Cart.NotFound | Cart.Empty | Payment.Declined>>
```

`yield*` unwraps a success and stops at the first error, which `gen` returns. The error types of every step are collected for you. Steps without I/O work the same way with `function*` and no `await`. `finally` blocks run when a step fails.

Run independent steps concurrently with `all`:

```ts
const loaded = all(await Promise.all([findUser(userId), loadCart(cartId)]));
// Result<readonly [User, Cart], System.Combined>
```

**Exceptions are not errors.** A throw inside `gen`, or in a function passed to `.map()`, propagates like any other exception. Results are for failures you expect; a bug should still crash loudly. Wrap calls that throw in `attempt`.

### Database Transactions

A database rolls back when its callback **throws**. Returning an `err` is not a throw, so on its own it *commits* whatever was written before it. `transaction` closes that gap:

```ts
import { gen, transaction } from 'faultline';

const placeOrder = (cart: Cart) =>
  transaction((settle) =>
    db.transaction((tx) =>
      settle(
        gen(async function* () {
          const order = yield* await createOrder(tx, cart);
          yield* await takeStock(tx, cart); // an error here undoes createOrder
          return order;
        }),
      ),
    ),
  );
// Promise<Result<Order, Order.Invalid | Stock.OutOfStock>>
```

Call your database library as usual, sync or async, and return `settle(result)` from its callback. If you forget `settle`, it does not compile. Exceptions, including a failed commit, propagate as usual.

### Error Boundaries

Map domain errors to HTTP errors (or any other layer) with `defineBoundary`. The mapping is exhaustive — add a new domain error and the compiler tells you to add a handler.

```ts
import { defineBoundary } from 'faultline';

const HttpErrors = defineErrors('Http', {
  NotFound: { status: 404, message: (data: { resource: string; id: string }) => `${data.resource} ${data.id} not found` },
  BadRequest: { status: 400, message: (data: { errors: { field: string; message: string }[] }) => 'Bad request' },
  Forbidden: { status: 403 },
});

const userToHttp = defineBoundary({
  name: 'user-to-http',
  from: UserErrors,
  map: {
    'User.NotFound': (e) => HttpErrors.NotFound({ resource: 'user', id: e.data.userId }),
    'User.InvalidEmail': (e) => HttpErrors.BadRequest({ errors: [{ field: 'email', message: e.data.reason }] }),
    'User.Unauthorized': () => HttpErrors.Forbidden(),
  },
});

const httpError = userToHttp(domainError);
// Original error preserved as .cause, boundary context auto-added
```

The original error is always set as the mapped error's `.cause` — even if a handler sets its own cause, the boundary overwrites it. If an error whose tag isn't in `map` reaches the boundary (only possible via an `any`, a cast, or an error from outside the source group — exhaustive typing prevents it otherwise), the boundary **throws** `System.BoundaryViolation`. Since boundaries usually sit at a transport edge, either wrap the call or use the non-throwing variant:

```ts
const result = userToHttp.try(domainError); // Result<HttpError, System.BoundaryViolation>
if (isErr(result)) logUnmappedError(result.error);
else respondWith(result.value);
```

### HTTP Responses

`toProblemDetails` turns any thrown value into an [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) problem body that is safe to send to a client:

```ts
import { fromUnknown, toProblemDetails } from 'faultline';

async function handler(request: Request): Promise<Response> {
  try {
    return Response.json(await getUser(request));
  } catch (thrown) {
    const error = fromUnknown(thrown);
    logger.error({ ...error.toJSON(), stack: error.stack }); // full detail, for your logs

    const problem = toProblemDetails(thrown, { instance: new URL(request.url).pathname });
    return Response.json(problem, {
      status: problem.status,
      headers: { 'content-type': 'application/problem+json' },
    });
  }
}
// 404 → { type: 'about:blank', title: 'Not Found', status: 404,
//         code: 'USER_NOT_FOUND', detail: 'User 42 not found', instance: '/users/42' }
// anything unexpected → { type: 'about:blank', title: 'Internal Server Error', status: 500, … }
```

- **4xx errors** send their `message` and `code`, so write 4xx messages with the client in mind.
- **5xx errors and unknown throws** send only a status and title.
- **A forgotten status does not compile.** Passing a typed error defined without a `status` is a type error that names it. A `catch` variable is `unknown`, so there an error without a status is sent as a 500.
- **`data`** is sent only for the fields a definition lists in `expose` (see below).
- Other `data`, `context`, `cause` and stacks are never sent. Add your own members with `extensions: (error) => ({ … })`.
- A combined error from `all()` lists each failure under `errors` when all of them are 4xx.

> **Don't send `error.toJSON()` to clients.** It is the format for logs and trusted services, and includes `data`, `context` and the stacks of native causes.

### Typed Errors in the Client

An error can keep its type across the network. List the `data` fields a client may see in `expose`, with a check for each, and share the definitions between server and client:

```ts
const SignupErrors = defineErrors('Signup', {
  InvalidField: {
    status: 422,
    message: (data: { field: 'email' | 'password'; problem: string }) => data.problem,
    expose: { field: ['email', 'password'], problem: 'string' },
  },
  EmailTaken: {
    status: 409,
    message: (data: { email: string; existingUserId: string }) => `${data.email} is already registered`,
    expose: { email: 'string' }, // existingUserId stays on the server
  },
});
```

`toProblemDetails` sends those fields. On the client, `fromProblemDetails` checks them and turns the response back into the same typed error:

```ts
import { err, flattenErrors, fromProblemDetails, isErr, ok } from 'faultline';

async function signUp(form: FormData) {
  const response = await fetch('/api/signup', { method: 'POST', body: form });
  if (response.ok) return ok((await response.json()) as User);

  const body = await response.json().catch(() => undefined);
  return err(fromProblemDetails(body, SignupErrors));
}

const result = await signUp(form);
if (isErr(result)) {
  for (const e of flattenErrors(result.error)) {
    switch (e._tag) {
      case 'Signup.InvalidField': showFieldError(e.data.field, e.data.problem); break;
      case 'Signup.EmailTaken':   showFieldError('email', `${e.data.email} is taken`); break;
      default:                    showBanner(e.message);
    }
  }
}
```

`flattenErrors` lists the members of a combined error from `all()`, or the single error, so a form with one problem and a form with five take the same path.

| Check | Accepts |
|---|---|
| `'string'`, `'number'`, `'boolean'` | That type |
| `'string[]'` and so on | An array of it |
| `'string?'` and so on | An optional field |
| `['asc', 'desc']` | One of these values |
| `(v): v is Address => …` | Whatever your type guard accepts |
| A [Standard Schema](https://standardschema.dev), such as `z.object({ … })` | Whatever the schema accepts. It must be synchronous |

- **The compiler verifies `expose`.** It rejects unknown fields, a check that does not fit the field's type, a missing value in a list, and errors without a 4xx status. A `Date` arrives as a string, so it needs a schema that converts it back.
- **The client type has only the exposed fields.** Reading `e.data.existingUserId` does not compile. Use `InferReceived<typeof SignupErrors>` to name the type.
- **Anything unrecognized is `System.Unexpected`**: a 5xx, a proxy's HTML page, an error newer than the client, or a field that fails its check. The body is its `cause`.

Narrow received errors by `_tag`. `isErrorTag` and `narrowError` describe the full server-side `data`.

### Serialization

Errors round-trip through JSON — tag, code, status, data, context, and cause chains, including native causes and the members of a combined error. Serialization never throws: cycles, invalid dates, throwing getters and very deep values are replaced with placeholders such as `'[Circular]'`.

```ts
import { serializeError, deserializeError } from 'faultline';

const serialized = serializeError(error);
// { _format: 'faultline', _version: 1, _tag: 'User.NotFound', code: 'USER_NOT_FOUND', ... }

JSON.stringify(serialized); // safe — handles circular refs, BigInt, Symbol, etc.
```

### Context Frames

Add structured context to any error for observability:

```ts
error.withContext({
  layer: 'service',      // 'ui' | 'client' | 'service' | 'domain' | 'infra' | 'transport'
  operation: 'getUser',
  component: 'UserService',
  requestId: 'req-abc-123',
  traceId: 'trace-xyz',
  meta: { userId: '42' },
});
```

Context frames are preserved through boundaries, serialization, and cause chains.

### Configuration

```ts
import { configureErrors } from 'faultline';

configureErrors({
  redactPaths: [
    '**.password',           // ** = redact this key at ANY depth (recommended)
    '**.token',
    'data.ssn',              // exact path, rooted at the serialized error
    'context.*.meta.apiKey', // * = one wildcard level
    'data.credentials.*',    // trailing * = everything inside
  ],
});
// serializeError() now replaces matched paths with '[REDACTED]'
```

> **Important:** paths are matched against the *serialized error* (whose root has
> `data`, `context`, `cause`, …), not against your raw value. A path that matches
> nothing is a silent no-op — so for sensitive keys prefer the globstar form
> `**.password`, which redacts that key wherever it appears, over a brittle exact
> path like `password` (which would match only a top-level key and silently leak
> anything nested).

Redaction covers `serializeError()`, `error.toJSON()`, causes, and the members of combined errors. It works on keys, so it cannot remove a secret interpolated into a `message`.

Stacks are captured in every environment. Creating an error costs a few microseconds, most of it the stack; if you create errors at a rate where that matters, `configureErrors({ captureStack: false })` reduces `error.stack` to its `Name: message` line.

## Built-in System Errors

| Factory | Tag | Use case |
|---|---|---|
| `SystemErrors.Unexpected` | `System.Unexpected` | Wrapped unknown throws |
| `SystemErrors.Timeout` | `System.Timeout` | `AbortSignal.timeout()` expired |
| `SystemErrors.Cancelled` | `System.Cancelled` | AbortSignal cancellations |
| `SystemErrors.SerializationFailed` | `System.SerializationFailed` | Serialization failures |
| `SystemErrors.BoundaryViolation` | `System.BoundaryViolation` | Unmapped boundary errors |

`System.Combined` is produced by `all()` when multiple Results fail.

## Ecosystem

### ESLint Plugin

Three preset configs matching the adoption stages:

| Config | Stage | Behavior |
|---|---|---|
| `recommended` | 1 | Warns on `throw new Error()` — start replacing with typed factories |
| `strict` | 2 | Enforces typed catch blocks, detects throw/type drift |
| `all` | 3 | Errors on all raw throws — use Result types everywhere |

**Rules:**

| Rule | Description |
|---|---|
| `faultline/no-unused-result` | Disallow ignoring a returned `Result`, which loses its error (on in every preset) |
| `faultline/no-raw-throw` | Enforce typed error factories over `throw new Error()` |
| `faultline/uncovered-catch` | Ensure catch blocks handle all throwable error types |
| `faultline/throw-type-mismatch` | Detect drift between the errors a function throws and the ones it lists in `throws` |

**Known limitations:** see [`eslint-plugin-faultline/LIMITATIONS.md`](https://github.com/danfry1/faultline/blob/main/packages/eslint-plugin-faultline/LIMITATIONS.md) for patterns the rules can't currently detect.

### CLI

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

### VS Code Extension (experimental)

> Not yet published to the Marketplace — build from `packages/faultline-vscode`.

- Diagnostics for missing error coverage
- Hover info showing throwable errors
- Quick fixes for common issues

## API Reference

### Error Definition

| Export | Description |
|---|---|
| `defineError(def)` | Create a single error factory |
| `defineErrors(namespace, defs)` | Create a group of error factories under a namespace |
| `Infer<T>` | Extract the error type from a factory or group |
| `InferReceived<T>` | The same error as a client receives it: only the `expose` fields |
| `ErrorOutput` | Symbol key for error type extraction |

### Result

| Export | Description |
|---|---|
| `ok(value)` | Create a success result |
| `err(error)` | Create a failure result |
| `isOk(result)` / `isErr(result)` | Type guard narrowing |

### Result Methods

| Method | Description |
|---|---|
| `.map(fn)` | Transform the success value |
| `.mapErr(fn)` | Transform the error |
| `.andThen(fn)` | Chain to another Result-returning function |
| `.catchTag(tag, fn)` | Recover from a specific error tag |
| `.match(handlers)` | Pattern match on success/failure |
| `.tap(fn)` / `.tapError(fn)` | Side effects without changing the result |
| `.withContext(frame)` | Add a context frame to the error |
| `.unwrap()` | Extract value or throw |
| `.unwrapOr(fallback)` | Extract value or use fallback |
| `.toJSON()` | Serialize; the error is made JSON-safe, the value is passed through |

### Composition

| Export | Description |
|---|---|
| `gen(function* () { … })` | Run fallible steps in sequence; `yield*` unwraps or stops |
| `flattenErrors(error)` | List the members of a combined error, or the error itself |
| `transaction(run)` | Run a database transaction that rolls back on an err |
| `all(results)` | Collect every value, or every error as `System.Combined` |

### Error Handling

| Export | Description |
|---|---|
| `attempt(fn, options?)` | Wrap sync code — catches throws, returns `Result` |
| `attemptAsync(fn, options?)` | Wrap async code — returns `Promise<Result>`, with optional `signal` |
| `fromUnknown(thrown, options?)` | Convert any thrown value to an `AppError` (an existing one passes through) |
| `throws(errors, fn)` | Declare which errors an async function throws |
| `narrowError(e, groups)` | Type-narrow a caught value against error groups |
| `isAppError(e)` | Type guard for `AppError` |
| `isErrorTag(e, source)` | Type guard for a factory, a group, or a tag string |

### Boundaries

| Export | Description |
|---|---|
| `defineBoundary({ name, from, map })` | Create an exhaustive error mapping between layers |

### Serialization

| Export | Description |
|---|---|
| `toProblemDetails(thrown, options?)` | Client-safe RFC 9457 response body |
| `fromProblemDetails(body, sources)` | Check that body and restore the typed error |
| `serializeError(error)` | Convert any error to a JSON-safe object, with redaction |
| `deserializeError(data)` | Restore from serialized form |
| `serializeResult(result)` | Serialize a `Result` |
| `deserializeResult(data)` | Restore from serialized form |

### Configuration

| Export | Description |
|---|---|
| `configureErrors(options)` | Set global stack capture and redaction paths |
| `getErrorConfig()` | Read current config (frozen) |
| `resetErrorConfig()` | Reset to defaults (useful in tests) |

## Contributing

This is a Bun monorepo:

| Package | Published as | Status |
|---|---|---|
| [`packages/faultline`](https://github.com/danfry1/faultline/tree/main/packages/faultline) | [`faultline`](https://www.npmjs.com/package/faultline) (library + CLI) | stable (CLI beta) |
| [`packages/eslint-plugin-faultline`](https://github.com/danfry1/faultline/tree/main/packages/eslint-plugin-faultline) | [`eslint-plugin-faultline`](https://www.npmjs.com/package/eslint-plugin-faultline) | stable |
| [`packages/faultline-vscode`](https://github.com/danfry1/faultline/tree/main/packages/faultline-vscode) | — | experimental |

```bash
bun install          # install workspace deps
bun run typecheck    # type-check every package
bun run test         # run all tests (core enforces a coverage gate)
bun run lint         # oxlint
bun run build        # build all packages
```

Releases are managed with [Changesets](https://github.com/changesets/changesets): include a changeset with any user-facing change (`bun run changeset`). See [CONTRIBUTING.md](https://github.com/danfry1/faultline/blob/main/CONTRIBUTING.md) for the full workflow.

- 🐛 Found a bug? [Open an issue](https://github.com/danfry1/faultline/issues).
- 🔒 Security concern? See [SECURITY.md](https://github.com/danfry1/faultline/blob/main/SECURITY.md) — please don't file public issues for vulnerabilities.

## License

MIT © Daniel Fry
