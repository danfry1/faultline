# Comparison

All of these are good at what they set out to do. Most give you a way to *return* errors. Faultline is about the errors themselves: one definition that the service, the database, the HTTP response and the client all use, whether you throw it or return it.

|  | Hand-rolled | neverthrow | better-result | Effect | faultline |
|---|---|---|---|---|---|
| Result type | ✗ | ✓ | ✓ | ✓ | ✓ |
| Typed error definitions | Classes | Any value | ✓ | ✓ | ✓ |
| Types for the errors a function throws | ✗ | ✗ | ✗ | ✗ | ✓ |
| Lint rule for ignored results | ✗ | Community plugin | ✗ | Language service | ✓ |
| Lint rule for incomplete catch blocks | ✗ | ✗ | ✗ | ✗ | ✓ |
| Typed errors across the network | ✗ | ✗ | With schemas | With schemas | ✓ |
| HTTP error responses | ✗ | ✗ | ✗ | ✓ | ✓ |
| Transactions that roll back on a returned error | ✗ | ✗ | ✗ | ✓ | ✓ |
| Retries | ✗ | ✗ | ✓ | ✓ | ✗ |
| Dependency injection, streaming, scheduling | ✗ | ✗ | ✗ | ✓ | ✗ |

Compared with neverthrow 8.2, better-result 3.0 and Effect 4.2.

## Size

The same signup service, with a server and a client part, bundled, minified and gzipped:

| | Server and client | Client only |
|---|---|---|
| neverthrow | 2.6 KB | 2.1 KB |
| better-result | 3.8 KB | 1.5 KB |
| faultline | 6.0 KB | 3.9 KB |
| Effect | 32.1 KB | 26.8 KB |

## In words

**vs. neverthrow.** neverthrow gives you a `Result` type and leaves the errors to you: you design them, map them to responses, and parse them in the client. Faultline covers those too, and you can adopt it without giving up `throw`. neverthrow accepts any value as an error, where faultline requires a defined one, and it is smaller. [Migration guide](./migrating-from-neverthrow.md).

**vs. better-result.** The closest in spirit: tagged errors, generators, and codecs for sending Results between services. It is smaller, and has retries built in. Faultline adds what surrounds the Result: HTTP problem responses, transactions, lint rules, and typed errors for functions that throw.

**vs. Effect.** Effect also carries typed errors from server to client, along with dependency injection, concurrency, retries and streaming. It is far more capable, and it is a way of writing the whole program. Faultline only does errors, in ordinary `async` functions.

**vs. `Error` subclasses.** Classes work, and `instanceof` narrows them. You still write the status, the serialization, the client's copy and the checks yourself. [Migration guide](./migrating-from-try-catch.md).

**vs. `[error, value]` tuples and the [`?=` proposal](https://github.com/nicolo-ribaudo/tc39-proposal-safe-assignment-operator).** They change how you catch an error, not what you know about it: it is still `unknown`. If you like the syntax, [a short helper](#why-not-error-value-tuples) gives you typed tuples.

## When to choose something else

- You only want a `Result` type, and your errors stay inside one program: neverthrow or better-result is smaller.
- You also want dependency injection, streaming or structured concurrency: use Effect.
- Your app has a handful of errors and one `catch`: a few `Error` classes are enough.

## Why not `[error, value]` tuples?

A Result is one value, so you can return it, chain it and `.match()` on it, and after `if (isErr(result))` the compiler knows which side you are on. If you prefer tuples, a short helper gets you there and your errors stay typed:

```ts
function tryResult<T, E extends AppError>(
  result: Result<T, E>,
): [E, undefined] | [undefined, T] {
  return isErr(result) ? [result.error, undefined] : [undefined, result.value];
}

const [err, user] = tryResult(getUser(id));
if (err) {
  err.data.userId; // still typed
  return;
}
user.name; // still typed
```
