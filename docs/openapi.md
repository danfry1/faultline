# OpenAPI

`errorResponses` from `faultline/openapi` describes the [responses that clients get](./server-and-client.md#send-a-response) for an OpenAPI document. They come from the definitions, so they change when an error does:

```ts
import { errorResponses } from 'faultline/openapi';

const signUp = {
  summary: 'Create an account',
  responses: {
    201: { description: 'Created' },
    ...errorResponses(SignupErrors),
  },
};
// 409 → 'Conflict: SIGNUP_EMAIL_TAKEN', with a schema for the body
// 422 → 'Unprocessable Content: SIGNUP_INVALID_FIELD', …
// 500 → 'Internal Server Error', which anything unexpected becomes
```

Pass the errors that the route can send: a group, or a list such as `[SignupErrors.EmailTaken, UserErrors]`. `npx faultline` shows them under `sent by`.

- **It describes what clients get.** An error that stays hidden is only a status, without its code. Fields that are not in `expose` are not mentioned.
- **For a handler that uses `all()`**, add `{ combined: true }` to describe several errors in one response.
- **Checks from `expose` become schemas.** Zod 4.2, ArkType 2.1.28 and other libraries with [Standard JSON Schema](https://standardschema.dev/json-schema) describe themselves. For a type guard, the schema allows any value.
- **OpenAPI 3.0** needs `{ version: '3.0' }` if you use such a library. Everything else is the same in both versions.
- **`extensions` are not included**, as they are made for each response.

## Keep the documentation complete

`errorResponses` describes the errors you give it. When a service starts to fail in a new way, `npx faultline check` tells you which routes can now send an error that their docs leave out:

```
routes.ts:12: warning: User.Banned can be sent by POST /signup, but its API docs do not list it.
```

It works for routes in Express, Hono, Fastify and Next.js, whose docs use `errorResponses` and are either given to the route, or have the same method and path in `paths`. A status that you describe yourself counts as listed. If part of the docs cannot be read, such as a spread of generated ones, or two routes match, it says nothing.

Errors of middleware for the whole app are not checked, and neither are ones that clients see as a plain 500.
