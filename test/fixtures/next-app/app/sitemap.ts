import { getUser } from '../lib/users';
export default async function sitemap() { return [{ url: `/users/${(await getUser('1')).id}` }]; }
