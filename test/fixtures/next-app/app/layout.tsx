import { getUser } from '../lib/users';
export default async function RootLayout({ children }: { children: unknown }) {
  await getUser('1');
  return <html>{children}</html>;
}
