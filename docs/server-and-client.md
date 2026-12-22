# Server and client

One definition can describe an error on both sides of the network. The server decides what a client may see, and the client gets it back typed.

## Send a response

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
- **A 5xx message written for users** is sent when its definition has `expose`. `expose: {}` sends the message and code alone: `Updating: { status: 503, message: 'Back at 6pm', expose: {} }`.
- **A forgotten status does not compile.** Passing a typed error defined without a `status` is a type error that names it. A `catch` variable is `unknown`, so there an error without a status is sent as a 500.
- **`data`** is sent only for the fields a definition lists in `expose` (see below).
- Other `data`, `context`, `cause` and stacks are never sent. Add your own members with `extensions: (error) => ({ … })`.
- A combined error from `all()` lists each failure under `errors`, unless one of them has to stay hidden.

> **Don't send `error.toJSON()` to clients.** It is the format for logs and trusted services, and includes `data`, `context` and the stacks of native causes.

## In your framework

Put it in the error handler, so every route uses it.

```ts
import { fromUnknown, toProblemDetails } from 'faultline';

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
  const problem = toProblemDetails(thrown, { instance: c.req.path });
  return Response.json(problem, {
    status: problem.status,
    headers: { 'content-type': 'application/problem+json' },
  });
});

// Fastify
fastify.setErrorHandler((thrown, request, reply) => {
  logger.error(fromUnknown(thrown).toJSON());
  const problem = toProblemDetails(thrown, { instance: request.url });
  reply.status(problem.status).type('application/problem+json').send(problem);
});
```

A framework's own errors, such as Fastify's validation errors, are not faultline errors, so they are sent as a 500. Convert the ones a client should see to an error of your own first.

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

- **The compiler verifies `expose`.** It rejects unknown fields, a check that does not fit the field's type, a missing value in a list, and errors without a 4xx or 5xx status. A `Date` arrives as a string, so it needs a schema that converts it back.
- **The client type has only the exposed fields.** Reading `e.data.existingUserId` does not compile. Use `InferReceived<typeof SignupErrors>` to name the type.
- **Anything unrecognized is `System.Unexpected`**: a 5xx without `expose`, a proxy's HTML page, an error newer than the client, or a field that fails its check. The body is its `cause`.

Narrow received errors by `_tag`. `isErrorTag` and `narrowError` describe the full server-side `data`.

[`examples/booking`](https://github.com/danfry1/faultline/tree/main/examples/booking) is a small app with a server, a database and a form that share one file of definitions.
