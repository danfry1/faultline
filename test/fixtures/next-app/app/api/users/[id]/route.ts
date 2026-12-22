import { toErrorResponse } from 'faultline';
import { getUser } from '../../../../lib/users';

export async function GET() { return Response.json(await getUser('1')); }
export const PUT = async () => {
  try { return Response.json(await getUser('1')); } catch (error) { return toErrorResponse(error); }
};
async function remove() { return Response.json(await getUser('1')); }
export { remove as DELETE };
export const dynamic = 'force-dynamic';
