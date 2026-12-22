import { getUser } from '../../../lib/users';
export default async function handler() { return getUser('1'); }
