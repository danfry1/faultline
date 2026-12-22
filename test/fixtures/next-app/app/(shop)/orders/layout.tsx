import { getUser } from '../../../lib/users';
export default async ({ children }: { children: unknown }) => { await getUser('1'); return <main>{children}</main>; };
