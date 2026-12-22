'use server';
import { isErr, toProblemDetails } from 'faultline';
import { findUser, getUser } from '../lib/users';

export async function throwing() { return getUser('1'); }
export async function returning() { return findUser('1'); }
export async function described() {
  const result = await findUser('1');
  return isErr(result) ? { problem: toProblemDetails(result.error) } : { user: result.value };
}
export const caught = async () => {
  try { return await getUser('1'); } catch { return null; }
};
