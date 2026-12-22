import { getUser } from '../../lib/users';
export async function GET() { return Response.json(await getUser('1')); }
