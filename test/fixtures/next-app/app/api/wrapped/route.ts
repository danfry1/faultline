import { getUser, withErrors, withLog } from '../../../lib/users';

export const GET = withErrors(async () => Response.json(await getUser('1')));
export const POST = withErrors(withLog(async () => Response.json(await getUser('1'))));
export const PATCH = withLog(async () => Response.json(await getUser('1')));
const put = async () => Response.json(await getUser('1'));
export const PUT = withErrors(put);
