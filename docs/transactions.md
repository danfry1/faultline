# Database transactions

A database rolls back when its callback **throws**. Returning an `err` is not a throw, so on its own it *commits* whatever was written before it. `transaction` closes that gap:

```ts
import { gen, transaction } from 'faultline';

const placeOrder = (cart: Cart) =>
  transaction((settle) =>
    db.transaction((tx) =>
      settle(
        gen(async function* () {
          const order = yield* await createOrder(tx, cart);
          yield* await takeStock(tx, cart); // an error here undoes createOrder
          return order;
        }),
      ),
    ),
  );
// Promise<Result<Order, Order.Invalid | Stock.OutOfStock>>
```

Call your database library as usual, sync or async, and return `settle(result)` from its callback. If you forget `settle`, it does not compile. Exceptions, including a failed commit, propagate as usual.

## With a library that uses `BEGIN` and `COMMIT`

`transaction` needs a function that commits when its callback returns, and rolls back when it throws. Most libraries have one, such as `db.transaction` in Drizzle or `$transaction` in Prisma. If yours does not, write it once:

```ts
async function inTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  await sql('BEGIN');
  try {
    const value = await work(tx);
    await sql('COMMIT');
    return value;
  } catch (thrown) {
    await sql('ROLLBACK');
    throw thrown;
  }
}
```

## What still needs care

- **Work outside the database is not undone.** If you charge a card and a later step fails, refund it. Better, do it after the commit.
- **Retries are yours.** If a commit fails because of a serialization conflict, the database library's exception propagates and you can retry the whole call.
