import { defineErrors } from 'faultline';

export const UserErrors = defineErrors('User', {
  NotFound: { status: 404, message: (data: { id: string }) => `No user ${data.id}` },
  Banned: { status: 403 },
});

export async function getUser(id: string) {
  if (id === '0') throw UserErrors.Banned();
  if (id === '1') throw UserErrors.NotFound({ id });
  return { id };
}
