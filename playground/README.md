# faultline playground

A sign-up form and its server in four small files. Read them in this order:

1. `src/errors.ts` defines what can go wrong, once.
2. `src/service.ts` returns those errors.
3. `src/server.ts` turns them into safe HTTP responses.
4. `src/form.ts` gets them back in the browser, still typed.

`npm start` runs four sign-ups and prints what each side sees. Then try this:

- Use `error.data.existingUserId` in the `Signup.EmailTaken` case of `form.ts`. It does not compile, because the server never sends it.
- Add an error to `errors.ts`. `form.ts` does not compile until it has a message for it.

`npm run typecheck` shows both.
