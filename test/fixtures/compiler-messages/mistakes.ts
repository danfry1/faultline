// Common mistakes. The compiler's message for each has to end in a line with the text above it.
// Checked by packages/faultline/test/compiler-messages.test.ts.
import {
  attempt, defineBoundary, defineError, defineErrors, err, fromClientResult, gen, narrowError, ok, retry, toClientResult,
  toErrorResponse, toResponse, transaction,
} from 'faultline';

const UserErrors = defineErrors('User', {
  NotFound: { status: 404, message: (d: { userId: string }) => d.userId },
  Banned: { status: 403 },
});
const CartErrors = defineErrors('Cart', { Empty: { status: 400 }, Lost: {} });
const getUser = async (id: string) => {
  if (id === '0') return err(UserErrors.NotFound({ userId: id }));
  if (id === '1') return err(UserErrors.Banned());
  return ok({ id });
};
const user = await getUser('1');

//! 'add a handler for': "User.Banned"
user.match({ ok: (u) => u.id, 'User.NotFound': () => 'x' });

//! 'add a handler for': "User.Banned" | "User.NotFound"
user.match({ ok: (u) => u.id });

//! 'not an error of this result, which has': "User.Banned" | "User.NotFound"
user.match({ ok: (u) => u.id, 'User.NotFound': () => 'x', 'User.Baned': () => 'y' });

//! 'write yield* instead of yield'
gen(async function* () { const u: unknown = yield await getUser('1'); return u; });

//! 'write yield* instead of yield'
gen(function* () { const u: unknown = yield user; return u; });

//! Did you mean to write 'status'?
defineErrors('Typo', { Gone: { stauts: 410 } });

//! an error has only these fields: code, status, message, expose
defineError({ tag: 'Typo.Gone', status: 410, mesage: 'Gone' });

//! 'add a status to the definition of': "Cart.Lost"
toErrorResponse(CartErrors.Lost());

//! 'add a status to the definition of': "Cart.Lost"
toResponse(Math.random() > 0.5 ? user : err(CartErrors.Lost()));

//! 'add a status to the definition of': "Cart.Lost"
toErrorResponse(Math.random() > 0.5 ? CartErrors.Empty() : CartErrors.Lost());

//! 'this is a Result: pass its .error'
toErrorResponse(user);

//! 'this is a Result: pass its .error'
narrowError(user, UserErrors);

//! 'this function is async: use attemptAsync'
attempt(async () => 1);

//! 'data has no field with this name'
defineErrors('A', { B: { status: 400, message: (d: { x: string }) => d.x, expose: { y: 'string' } } });

//! 'the check for this field is': "number"
defineErrors('A', { B: { status: 400, message: (d: { x: number }) => String(d.x), expose: { x: 'string' } } });

//! 'the check for this field is': "string[]?"
defineErrors('A', { B: { status: 400, message: (d: { x?: string[] }) => String(d.x), expose: { x: 'string[]' } } });

//! 'add these values to the list': "c"
defineErrors('A', { B: { status: 400, message: (d: { x: 'a' | 'b' | 'c' }) => d.x, expose: { x: ['a', 'b'] } } });

//! 'no name describes this type: use a type guard or a schema'
defineErrors('A', { B: { status: 400, message: (d: { x: Date }) => String(d.x), expose: { x: 'string' } } });

//! "expose needs a 4xx or 5xx status"
defineErrors('A', { B: { message: (d: { x: string }) => d.x, expose: { x: 'string' } } });

//! 'return settle(result)'
transaction(async () => err(CartErrors.Empty()));

//! Property '"User.Banned"' is missing
defineBoundary({ name: 'b', from: UserErrors, map: { 'User.NotFound': () => CartErrors.Empty() } });

//! 'add the definition of': "User.Banned" | "User.NotFound"
fromClientResult(toClientResult(user), CartErrors);

//! 'the function does not fail with this error'
retry(() => getUser('1'), { on: CartErrors.Empty });
