# Getting started

Define an error once, and use that definition everywhere: to throw it, to send it to a client, and to handle it there. This page takes about five minutes. Your existing `try`/`catch` code keeps working throughout.

## Install

```bash
npm install faultline
npm install -D eslint-plugin-faultline  # recommended
```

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

The rules read types, so ESLint needs the TypeScript parser:

```bash
npm install -D eslint typescript-eslint
```

```js
// eslint.config.js
import tseslint from 'typescript-eslint';
import faultline from 'eslint-plugin-faultline';

export default tseslint.config({
  files: ['**/*.ts', '**/*.tsx'],
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { projectService: true },
  },
  ...faultline.configs.recommended,
});
```

It now points out every `throw new Error(…)`, so you can replace them as you go. [Linting](./linting.md) describes the stricter presets.

## Where to go next

- **Keep throwing.** [Throw and catch](./throw-and-catch.md) covers typed `catch` blocks, and having the linter check them.
- **Return errors instead.** [Results](./results.md) lets the compiler track every failure.
- **Send errors to a client.** [Server and client](./server-and-client.md) covers safe HTTP responses, and typed errors in the browser.
- **Convert an existing codebase.** There are guides for [`try`/`catch`](./migrating-from-try-catch.md) and [neverthrow](./migrating-from-neverthrow.md).
