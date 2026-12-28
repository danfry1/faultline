# eslint-plugin-faultline

## 0.5.0

### Minor Changes

- 0ab3bd3: `no-leaked-error` reports the `e` of a `catch` block when it is sent to a client, as in `res.json({ error: e })`. It can be any error, with its data, context and causes.
  
  Linting files that no `tsconfig.json` includes is much faster. A project with 500 directories of such files took 11 seconds, and now takes 2.
  
  `no-raw-throw` allows an error made by a helper or a boundary, as in `throw notFound()`, and a choice between typed errors, as in `throw found ? Errors.Gone() : Errors.NotFound()`.

## 0.4.0

### Minor Changes

- c5a3afa: The rules find two more ways to lose or leak an error, and no longer crash on recursive types.
  
  - The new rule `uncovered-switch` reports a `switch (error._tag)` that has no case for some of the errors and no `default`, so that nothing happens when they occur. Every preset turns it on as an error.
  - `no-leaked-error` finds errors and Results inside the value that is sent, such as `const body = { error }; res.json(body)`, and names the property.
  - Types that contain a list of themselves, such as `type Json = string | Json[]`, no longer stop the lint run.

## 0.3.1

### Patch Changes

- 24b449d: npm installs the plugin again next to an older `typescript`, with TypeScript 7 as `@typescript/native`, which is the documented setup for typescript-eslint. The optional `typescript` peer dependency of 0.3.0 made npm refuse.

## 0.3.0

### Minor Changes

- 71b73a1: The rules run in Oxlint as well as ESLint, find far more, and suggest fixes.

  **Breaking changes**

  - TypeScript 7.1 or later has to be installed, as the plugin reads types with it. ESLint no longer needs `projectService` or `@typescript-eslint/utils` for the plugin.
  - Node.js 20.19 or later, or 22.12 or later, is required, and ESLint 8.40 or later.
  - Every preset turns on two new rules as errors: `no-unused-result` and `no-leaked-error`.
  - The `recommended` preset also warns about an `attempt` that hides a declared error.
  - `throw-type-mismatch` only counts errors declared with `throws` or `TypedPromise`. It no longer reports functions that return an error or a `Result`.

  **New rules**

  - `no-unused-result` reports a `Result` that nothing receives, which would silently discard its error.
  - `no-leaked-error` reports an error or a `Result` that is sent to a client as it is, as in `Response.json(result)`, which includes its data, context and causes.

  **Better reports**

  - `uncovered-catch` and `throw-type-mismatch` suggest fixes, which editors offer and `oxlint --fix-suggestions` applies, with the imports they need.
  - `uncovered-catch` also checks `.catch()` and `.then()` callbacks, errors that a `catch` block neither handles nor passes on, and `attempt` calls that hide a declared error.
  - `uncovered-catch` accepts a `catch` block that rethrows, gives the error to a function, or throws another error with it as the cause. Only logging it is still reported.
  - `throw-type-mismatch` checks overloads, returned calls, ternaries and class properties, and ignores errors that the function catches itself.
  - Both follow errors through `Promise.all`, async callbacks and promises that are awaited later.
  - `no-raw-throw` says so when a definition is thrown without calling it, as in `throw UserErrors.NotFound`.
  - `no-raw-throw` allows throwing a variable that holds a typed error, such as the result of `narrowError`, rethrowing the caught error, and helpers that take a `never`.
  - `import faultline from 'eslint-plugin-faultline'` works in ES modules, and the package includes its README.

## 0.2.0

Released on 2026-03-20.

### Features

- `throw-type-mismatch` also reports an awaited call that can throw errors missing from the function's own `TypedPromise`
