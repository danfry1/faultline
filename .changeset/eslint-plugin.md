---
'eslint-plugin-faultline': patch
---

npm installs the plugin again next to an older `typescript`, with TypeScript 7 as `@typescript/native`, which is the documented setup for typescript-eslint. The optional `typescript` peer dependency of 0.3.0 made npm refuse.
