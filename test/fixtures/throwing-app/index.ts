import { defineErrors, isErrorTag, throws, toErrorResponse } from 'faultline';

const UserErrors = defineErrors('User', {
  NotFound: { status: 404, message: (data: { userId: string }) => `No user ${data.userId}` },
  Unauthorized: { status: 401 },
});

// Errors leave these, and nothing says so
export async function getUser(id: string) {
  if (id === '0') throw UserErrors.Unauthorized();
  if (id === '1') throw UserErrors.NotFound({ userId: id });
  return { id, name: 'Ada' };
}
export async function getName(id: string) {
  return (await getUser(id)).name;
}
export function parseId(id: string) {
  if (!id) throw UserErrors.NotFound({ userId: id });
  return id;
}
// Not a promise, so it need not be awaited
export function sync(id: string) {
  parseId(id);
}
export function withCause(id: string) {
  try { return JSON.parse(id) as unknown; } catch (e) { throw UserErrors.NotFound({ userId: id }).withCause(e); }
}
export async function forwarded(id: string) {
  try { return await getUser(id); } catch (e) { console.log(e); throw e; }
}
export const rethrown = (id: string) => getUser(id).catch((e) => { throw e; });
export function even(n: number): boolean {
  if (n < 0) throw UserErrors.NotFound({ userId: '' });
  return n === 0 || odd(n - 1);
}
export function odd(n: number): boolean {
  return n !== 0 && even(n - 1);
}
export const drifted = throws([UserErrors.Unauthorized], async (id: string) => getUser(id));

// Only `User.Unauthorized` leaves these
export async function handled(id: string) {
  try {
    return await getUser(id);
  } catch (e) {
    if (isErrorTag(e, UserErrors.NotFound)) return null;
    throw e;
  }
}
export const chained = (id: string) => getUser(id).catch((e) => {
  if (!isErrorTag(e, UserErrors.NotFound)) throw e;
  return null;
});

// None leaves these
export async function swallowed(id: string) {
  try { return await getUser(id); } catch { return null; }
}
export async function wrapped(id: string) {
  try { return await getUser(id); } catch (e) { throw new Error('Failed', { cause: e }); }
}
export async function otherVariable(id: string) {
  try { return await getUser(id); } catch (e) { return () => { throw e; }; }
}
export async function handler(id: string) {
  try { return Response.json(await getUser(id)); } catch (thrown) { return toErrorResponse(thrown); }
}
