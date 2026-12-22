---
'faultline': patch
---

npm installs the package again in a project that has a TypeScript older than 7.1, for example because typescript-eslint needs it. The optional `typescript` peer dependency of 0.3.0 made npm refuse. TypeScript 7.1 or later is still the supported version.
