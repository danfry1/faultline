# Server and client

One definition can describe an error on both sides of the network. The server decides what a client may see, and the client gets it back typed.

## Send a response

`toErrorResponse` turns any thrown value into a `Response` that is safe to send to a client, with an [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) problem body:

```ts
import { fromUnknown, toErrorResponse } from 'faultline';

async function handler(request: Request): Promise<Response> {
  try {
    return Response.json(await getUser(request));
  } catch (thrown) {
    const error = fromUnknown(thrown);
    logger.error({ ...error.toJSON(), stack: error.stack }); // full detail, for your logs

    return toErrorResponse(thrown, { instance: new URL(request.url).pathname });
  }
}
// 404 → { type: 'about:blank', title: 'Not Found', status: 404,
//         code: 'USER_NOT_FOUND', detail: 'User 42 not found', instance: '/users/42' }
// anything unexpected → { type: 'about:blank', title: 'Internal Server Error', status: 500, … }
```

- **4xx errors** send their `message` and `code`, so write 4xx messages with the client in mind.
- **5xx errors and unknown throws** send only a status and title.
- **A 5xx message written for users** is sent when its definition has `expose`. `expose: {}` sends the message and code alone: `Updating: { status: 503, message: 'Back at 6pm', expose: {} }`.
- **A forgotten status does not compile.** Passing a typed error defined without a `status` is a type error that names it. A `catch` variable is `unknown`, so there an error without a status is sent as a 500.
- **`data`** is sent only for the fields a definition lists in `expose` ([see below](#handle-it-in-the-client)).
- Other `data`, `context`, `cause` and stacks are never sent. Add your own members with `extensions: (error) => ({ … })`.
- A combined error from `all()` lists each failure under `errors`, unless one of them has to stay hidden. Its status is the one they share. If they differ, it is 400 when all are 4xx, and 500 otherwise.

If your functions return Results, `toResponse` sends either outcome:

```ts
import { toResponse } from 'faultline';

async function handlePost(request: Request): Promise<Response> {
  const result = await createUser(await request.formData());
  return toResponse(result, { status: 201 });
}
```

The value is sent as JSON, as it is, and an error as `toErrorResponse` sends it. `status` and `headers` are for the value only, so an error is never cached by accident. A value of `undefined` makes an empty 204. To log the errors, put `.tapError((error) => logger.error(error.toJSON()))` before it.

A body that is not JSON, or not a form, makes `request.json()` or `request.formData()` throw. That is the client's mistake, so give it a 4xx error of its own, or it is sent as a 500:

```ts
const RequestErrors = defineErrors('Request', { Malformed: { status: 400, message: 'The body is not valid JSON' } });

const readJson = (request: Request) =>
  attemptAsync(() => request.json() as Promise<unknown>, { mapUnknown: () => RequestErrors.Malformed() });
// Result<unknown, Request.Malformed>
```

> **Don't send `error.toJSON()` to clients.** It is the format for logs and trusted services, and includes `data`, `context` and the stacks of native causes. `Response.json(error)` and `Response.json(result)` send the same. The [`no-leaked-error`](./linting.md#no-leaked-error) lint rule reports them.

## In your framework

Put it in the error handler, so every route uses it. Where a framework has its own response object, `toProblemDetails` gives you the body to send.

```ts
import { fromUnknown, toErrorResponse, toProblemDetails } from 'faultline';

// Express
express.use((thrown, req, res, next) => {
  if (res.headersSent) return next(thrown);
  logger.error(fromUnknown(thrown).toJSON());
  const problem = toProblemDetails(thrown, { instance: req.path });
  res.status(problem.status).type('application/problem+json').json(problem);
});

// Hono
hono.onError((thrown, c) => {
  logger.error(fromUnknown(thrown).toJSON());
  return toErrorResponse(thrown, { instance: c.req.path });
});

// Fastify
fastify.setErrorHandler((thrown, request, reply) => {
  logger.error(fromUnknown(thrown).toJSON());
  const problem = toProblemDetails(thrown, { instance: request.url });
  reply.status(problem.status).type('application/problem+json').send(problem);
});
```

A framework's own errors, such as Fastify's validation errors, are not faultline errors, so they are sent as a 500. Convert the ones a client should see to an error of your own first.

### Next.js

Next.js has no error handler for the whole app. A route handler that throws answers with a bare 500, whatever the status of the error, so wrap each one:

```ts
type Handler = (request: Request) => Promise<Response>;

const withErrors = (handler: Handler): Handler => async (request) => {
  try {
    return await handler(request);
  } catch (thrown) {
    unstable_rethrow(thrown); // from 'next/navigation'
    logger.error(fromUnknown(thrown).toJSON());
    return toErrorResponse(thrown);
  }
};

// app/api/user/route.ts: export const GET = …
const GET = withErrors(async (request) => Response.json(await getUser(request)));
```

`redirect` and `notFound` work by throwing, and `unstable_rethrow` lets Next.js have those. Without it, a redirect becomes a 500.

Server actions cannot send an error or a `Result` to the browser. In production, Next.js removes the message and data of an error that is thrown, and a successful `Result` arrives as an empty list. Return `toClientResult(result)`, as [the next section](#without-a-response) shows.

[`npx faultline check`](./command-line.md#nextjs) finds the route handlers and actions that get this wrong.

## Handle it in the client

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

The response carries those fields. On the client, `fetchResult` checks them and turns the response back into the same typed error:

```ts
import { fetchResult, flattenErrors, isErr } from 'faultline';

const result = await fetchResult('/api/signup', {
  method: 'POST',
  body: form,
  errors: SignupErrors,
  data: UserSchema, // a Zod schema, or a type guard
});

if (isErr(result)) {
  for (const e of flattenErrors(result.error)) {
    switch (e._tag) {
      case 'Signup.InvalidField': showFieldError(e.data.field, e.data.problem); break;
      case 'Signup.EmailTaken':   showFieldError('email', `${e.data.email} is taken`); break;
      default:                    showBanner(e.message);
    }
  }
} else {
  showWelcome(result.value); // User
}
```

`fetchResult` takes the same options as `fetch` and never rejects. A lost connection, a page that is not JSON and a body that fails the `data` check are all `System.Unexpected`. Pass `signal: AbortSignal.timeout(5_000)` for a time limit, which adds `System.Timeout` to the type. To use another `fetch`, such as a fake one in a test, pass it as `fetch`. If you call `fetch` yourself, read a failed response with `await fromErrorResponse(response, SignupErrors)`.

To try again when the server is down or the connection is lost, look at the status, which is missing if there was no response:

```ts
const user = await retry(() => fetchResult(`/api/users/${id}`, { errors: UserErrors, data: UserSchema }), {
  on: (error) =>
    error._tag === 'System.Unexpected' && [undefined, 502, 503, 504].includes(error.data.status),
});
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

- **The compiler verifies `expose`.** It rejects unknown fields, a check that does not fit the field's type, a missing value in a list, and errors without a 4xx or 5xx status. A `Date` arrives as a string, so it needs a schema that converts it back.
- **The client type has only the exposed fields.** Reading `e.data.existingUserId` does not compile. Use `InferReceived<typeof SignupErrors>` to name the type.
- **Anything unrecognized is `System.Unexpected`**: a 5xx without `expose`, a proxy's HTML page, an error newer than the client, or a field that fails its check. The HTTP status is in `data.status`, and the body is its `cause`.

Without `fetch`, give the parsed body to `fromProblemDetails(body, SignupErrors)`. With axios that is `thrown.response?.data`.

Narrow received errors by `_tag`. `isErrorTag` and `narrowError` describe the full server-side `data`.

## Without a `Response`

A server action, an RPC call or a message to another window has no status code to tell a success from a failure. `toClientResult` turns a `Result` into a plain object that is safe to send, and `fromClientResult` turns it back:

```ts
// 'use server'
async function signUp(form: FormData) {
  return toClientResult(await createUser(form));
}

// In the component
const result = fromClientResult(await signUp(form), SignupErrors);
// Result<User, Signup.InvalidField | Signup.EmailTaken | …>
```

- **The same is hidden as in a response.** The object is `{ ok: true, value }` or `{ ok: false, problem }`, where `problem` is what `toProblemDetails` makes of the error.
- **The compiler checks the definitions.** If the action can send a 4xx error that is not in `SignupErrors`, `fromClientResult` does not compile and names it.
- **The value is sent as it is**, so return only what the client may see.

With `useActionState`, name the type of the state. React cannot infer it from an action whose first parameter is `unknown`:

```ts
type Sent = Awaited<ReturnType<typeof signUp>> | null;
const [sent, submit] = useActionState<Sent, FormData>((_, form) => signUp(form), null);
const result = sent && fromClientResult(sent, SignupErrors);
```

If the function throws instead of returning a `Result`, name the errors to keep. Any other becomes `System.Unexpected`:

```ts
return toClientResult(await attemptAsync(() => loadUser(id), { errors: UserErrors }));
```

In Next.js, call `redirect` and `notFound` outside of `attemptAsync`, because they work by throwing.

A call that never reaches the server still rejects in the browser, as before.

Do not use `serializeResult` for this. It includes everything about the error.

To describe these responses in an API document, see [OpenAPI](./openapi.md).

[`examples/booking`](https://github.com/danfry1/faultline/tree/main/examples/booking) is a small app with a server, a database and a form that share one file of definitions.
