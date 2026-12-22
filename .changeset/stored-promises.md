---
"eslint-plugin-faultline": minor
"faultline": minor
---

The lint rules and the `faultline` command follow promises that are awaited later than they are started, as in `const user = loadUser(id); …; await user`, and lists of them, as in `Promise.all(ids.map(loadUser))`.
