---
"eslint-plugin-faultline": minor
---

The rules run in Oxlint as well as ESLint, with the same results.

- The plugin reads types with TypeScript 7.1 or later, which has to be installed. ESLint no longer needs `projectService` for it.
- `import faultline from 'eslint-plugin-faultline'` works in ES modules. The package could only be loaded with `require` before.
- `@typescript-eslint/utils` is no longer needed.
- `throw-type-mismatch` no longer reports functions that return an error, a Result, or another library's `_tag` union. Only errors declared with `throws` or `TypedPromise` count.
