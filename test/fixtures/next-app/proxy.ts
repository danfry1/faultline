import { getUser } from './lib/users';
export async function proxy(request: Request) { await getUser(request.url); }
export const config = { matcher: '/orders' };
