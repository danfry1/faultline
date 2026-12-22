# Tools, workers and libraries

Nothing in faultline needs a web server. An error without a `status` works everywhere except in an HTTP response, and `defineErrors` does not ask for one:

```ts
import { defineErrors } from 'faultline';

const NotesErrors = defineErrors('Notes', {
  NoFile: { message: (data: { path: string }) => `There is no file at ${data.path}. Run \`notes init\` first.` },
  Usage: { message: (data: { problem: string }) => `${data.problem}\nUsage: notes <init|list|add>` },
});
```

## Command-line tools

Return errors from your commands, and turn them into a message and an exit code in one place, at the end:

```ts
const result = await runCommand(process.argv.slice(2));

if (isErr(result)) {
  console.error(result.error.message);
  process.exitCode = result.match({ ok: () => 0, 'Notes.Usage': () => 2, _: () => 1 });
} else {
  console.log(result.value);
}
```

The message is for the person at the keyboard, so write it for them. To see everything, print the error itself: `console.error(result.error)` shows its data, its context, its stack and what caused it.

## Queues and jobs

A job fails in two ways. Some failures go away, so [try again](./results.md#try-again). Others never will, so put the job aside with the reason:

```ts
import { attemptAsync, isErr, retry, serializeError } from 'faultline';

async function work(job: { id: string; address: string }) {
  const result = await retry(() => attemptAsync(() => sendMail(job.address), { errors: MailErrors }), {
    on: MailErrors.Busy,
    delay: (error) => error.data.retryAfter * 1_000, // typed: only Busy gets here
  });
  if (isErr(result)) {
    const error = result.error.withContext({ operation: 'work', meta: { job: job.id } });
    await deadLetters.add(job.id, JSON.stringify(serializeError(error)));
  }
}
```

`deserializeError` reads it back later, [with its type](./logging.md#send-errors-between-services). If your queue does the retrying, throw the errors that are worth another try and store the others.

## Libraries

Export the definitions next to the functions that use them:

```ts
const ColorErrors = defineErrors('Color', {
  Invalid: { message: (data: { input: string }) => `${data.input} is not a color` },
});

const loadPalette = throws([ColorErrors.Invalid], async (path: string) => readPalette(path));
```

Users of the library then get the errors in the types, and recognize one with `isErrorTag(e, ColorErrors.Invalid)`. They do not have to use faultline: what you throw is an ordinary `Error` with a `name`, a `code` and a `cause`.

- **Put faultline in `dependencies`.** The types of your functions refer to it. It does not matter if an app ends up with two copies, as each recognizes the errors of the other.
- **Pick a namespace of your own**, such as the name of the package. Tags are how errors are told apart, so two libraries that both define `File.Missing` cannot be.
- **Treat tags, codes and the names in `data` as part of your API.** Renaming one breaks code that handles it. [`npx faultline diff`](./command-line.md#review-what-a-branch-changes) lists what a branch changes.

## See where errors end

`npx faultline` shows the files that run your code outside of any function, such as the last lines of a tool or the callback of a queue:

```
Notes notes.ts
  NoFile
    created     load (notes.ts:12)
    reaches     runCommand
    ends in     main.ts
```
