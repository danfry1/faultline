# Getting started

Define an error once, and use that definition everywhere: to throw it, to send it to a client, and to handle it there. This page takes about five minutes. Your existing `try`/`catch` code keeps working throughout.

## Install

```bash
npm install faultline
npm install -D eslint-plugin-faultline  # recommended
```

Faultline supports TypeScript 7.1 and later. The types mention `Response` and `AbortSignal`, so your project needs `@types/node` or the `DOM` library, as most have.

## Define your errors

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

The parameter of `message` is the data the error carries. Each error also gets a **tag** to recognize it by, `'User.NotFound'`, and a **code** for logs and responses, `'USER_NOT_FOUND'`. To keep a code you already use, write it in the definition: `code: 'ERR_AUTH_401'`.

## Throw one

```ts
async function getUser(id: string): Promise<User> {
  const user = await db.users.findUnique({ where: { id } });
  if (!user) throw UserErrors.NotFound({ userId: id });
  return user;
}
```

It is a real `Error` with a stack trace, so everything that handles errors handles it.

## Handle it

```ts
import { isErrorTag } from 'faultline';

try {
  await getUser(id);
} catch (e) {
  if (!isErrorTag(e, UserErrors.NotFound)) throw e;
  console.log(e.data.userId); // string
}
```

## Turn on the linter

The rules run in [Oxlint](https://oxc.rs):

```bash
npm install -D oxlint
```

```js
// oxlint.config.ts
import faultline from 'eslint-plugin-faultline';
import { defineConfig } from 'oxlint';

export default defineConfig({
  jsPlugins: ['eslint-plugin-faultline'],
  rules: { ...faultline.configs.recommended.rules },
});
```

Using ESLint? [The setup is much the same](./linting.md#eslint). It now points out every `throw new Error(…)`, so you can replace them as you go. [Linting](./linting.md) describes the stricter presets.

## See where your errors go

```bash
npx faultline
```

It lists every error, the functions it goes through, and where it is handled:

```
User errors.ts
  NotFound  404
    created     getUser (users.ts:9)
    handled     showUser (users.ts:17)
    undeclared  getUser
```

`undeclared` means that nothing in the type of `getUser` says that it throws. That is fine to begin with, and [`throws`](./throw-and-catch.md#declare-what-a-function-throws) adds it. In a project that throws plain errors, the command lists those, as a place to start. [More about the command](./command-line.md).

## When it does not compile

Most messages say what to do, in the last line: `Property ''add a handler for'' is missing … 'add a handler for': "User.Banned"`. TypeScript words these itself, so they need a translation:

| The compiler says | What to do |
|---|---|
| `Type 'Promise<…>' must have a '[Symbol.asyncIterator]()' method`, in `gen` | Add `await`: `yield* await findUser(id)` |
| `Argument of type 'string' is not assignable to parameter of type 'AppError<…>'`, for `err('…')` | Create the error with a definition: `err(UserErrors.NotFound({ userId }))` |
| `Property 'value' does not exist on type 'ResultErr<…>'` | Check for a failure first: `if (isErr(result)) return result;` |
| `Argument of type 'AppError<…>' is not assignable to parameter of type 'ErrorSource'` | Pass the definition without calling it: `UserErrors.NotFound`, not `UserErrors.NotFound({ … })` |
| `Argument of type 'ResultErr<…>' is not assignable to parameter of type 'Result<…>'`, when calling your own `<T, E>(result: Result<T, E>)` | TypeScript infers only the first of several errors. Take `Result<unknown, AppError>`, or `<R extends Result<unknown, AppError>>(result: R)` to keep the type |

## Where to go next

- **Keep throwing.** [Throw and catch](./throw-and-catch.md) covers typed `catch` blocks, and having the linter check them.
- **Return errors instead.** [Results](./results.md) lets the compiler track every failure.
- **Send errors to a client.** [Server and client](./server-and-client.md) covers safe HTTP responses, and typed errors in the browser.
- **Not building a web server?** [Tools, workers and libraries](./tools-workers-and-libraries.md) covers exit codes, queues and packages.
- **Convert an existing codebase.** There are guides for [`try`/`catch`](./migrating-from-try-catch.md) and [neverthrow](./migrating-from-neverthrow.md).
