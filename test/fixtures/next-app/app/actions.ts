'use server';
import { attemptAsync, isErr, toClientResult, toProblemDetails } from 'faultline';
import { UserErrors, findUser, getUser } from '../lib/users';

export async function throwing() { return getUser('1'); }
export async function returning() { return findUser('1'); }
export async function described() {
  const result = await findUser('1');
  return isErr(result) ? { problem: toProblemDetails(result.error) } : { user: result.value };
}
export async function sending() { return toClientResult(await findUser('1')); }
export async function keeping() { return toClientResult(await attemptAsync(() => getUser('1'), { errors: UserErrors })); }
export const caught = async () => {
  try { return await getUser('1'); } catch { return null; }
};
