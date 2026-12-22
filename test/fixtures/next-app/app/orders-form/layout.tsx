import { getUser } from '../../lib/users';
export const generateViewport = async () => ({ themeColor: (await getUser('1')).id });
export default function FormLayout({ children }: { children: unknown }) { return <main>{children}</main>; }
