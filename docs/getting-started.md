# Getting started

Define an error once, and use that definition everywhere: to throw it, to send it to a client, and to handle it there. This page takes about five minutes. Your existing `try`/`catch` code keeps working throughout.

## Install

```bash
npm install faultline
npm install -D typescript@7 oxlint eslint-plugin-faultline
```

Faultline supports TypeScript 7.1 and later. If other tools need an older one, [keep both](./linting.md#eslint). The last two packages are for [the linter](#turn-on-the-linter), which is optional.

Starting from an empty folder? Run `npm init -y`, `npm pkg set type=module` and `npx tsc --init` as well. The code on this page uses `import`, which Node.js otherwise does not expect in a new project.

## Define your errors

```ts
// errors.ts
import { defineErrors } from 'faultline';

export const UserErrors = defineErrors('User', {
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
// users.ts
import { UserErrors } from './errors.js';

const users = new Map([['1', { id: '1', name: 'Ada' }]]);

export function getUser(id: string) {
  const user = users.get(id);
  if (!user) throw UserErrors.NotFound({ userId: id });
  return user;
}
```

It is a real `Error` with a stack trace, so everything that handles errors handles it.

## Handle it

```ts
// app.ts
import { isErrorTag } from 'faultline';
import { UserErrors } from './errors.js';
import { getUser } from './users.js';

function showUser(id: string): string {
  try {
    return getUser(id).name;
  } catch (e) {
    if (!isErrorTag(e, UserErrors.NotFound)) throw e;
    return `There is no user ${e.data.userId}`; // userId is a string
  }
}

console.log(showUser('2'));
```

Compile and run it with `npx tsc && node app.js`. It prints `There is no user 2`.

## Turn on the linter

The rules run in [Oxlint](https://oxc.rs), with `npx oxlint`:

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
  InvalidEmail  400
  NotFound  404
    created     getUser (users.ts:8)
    handled     showUser (app.ts:10)
    undeclared  getUser
  Unauthorized  401
```

`undeclared` means that nothing in the type of `getUser` says that it throws. That is fine to begin with, and [`throws`](./throw-and-catch.md#declare-what-a-function-throws) adds it. In a project that throws plain errors, the command lists those, as a place to start. [More about the command](./command-line.md).

## When it does not compile

Most messages say what to do, in the last line: `Property ''add a handler for'' is missing … 'add a handler for': "User.Banned"`. TypeScript words these itself, so they need a translation:

| The compiler says | What to do |
|---|---|
| `Type 'Promise<…>' must have a '[Symbol.asyncIterator]()' method`, in `gen` | Add `await`: `yield* await findUser(id)` |
| `Argument of type 'string' is not assignable to parameter of type 'AppError<…>'`, for `err('…')` | Create the error with a definition: `err(UserErrors.NotFound({ userId }))` |
| `Property 'value' does not exist on type 'ResultErr<…>'` | Check for a failure first: `if (isErr(result)) return result;` |
| `Property '[ErrorOutput]' is missing in type 'AppError<…>'`, or `Argument of type 'AppError<…>' is not assignable to parameter of type …`, for `isErrorTag`, `throws` and others that take a definition | Pass the definition without calling it: `UserErrors.NotFound`, not `UserErrors.NotFound({ … })` |
| `Argument of type 'ResultErr<…>' is not assignable to parameter of type 'Result<…>'`, when calling your own `<T, E>(result: Result<T, E>)` | TypeScript infers only the first of several errors. Take `Result<unknown, AppError>`, or `<R extends Result<unknown, AppError>>(result: R)` to keep the type |

## Where to go next

- **Keep throwing.** [Throw and catch](./throw-and-catch.md) covers typed `catch` blocks, and having the linter check them.
- **Return errors instead.** [Results](./results.md) lets the compiler track every failure.
- **Send errors to a client.** [Server and client](./server-and-client.md) covers safe HTTP responses, and typed errors in the browser.
- **Not building a web server?** [Tools, workers and libraries](./tools-workers-and-libraries.md) covers exit codes, queues and packages.
- **Convert an existing codebase.** There are guides for [`try`/`catch`](./migrating-from-try-catch.md) and [neverthrow](./migrating-from-neverthrow.md).
