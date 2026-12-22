import { getUser } from '../../../lib/users';
export default async ({ children }: { children: unknown }) => { await getUser('1'); return <main>{children}</main>; };
export async function generateMetadata() { return { title: (await getUser('1')).id }; }
