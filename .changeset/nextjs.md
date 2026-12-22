---
'faultline': minor
---

`npx faultline` knows the route handlers, pages, layouts and server actions of Next.js, and follows errors to the function they are wrapped in or the nearest `error.tsx`. `check` reports route handlers and actions whose errors do not reach the browser, and actions that return a `Result`.
