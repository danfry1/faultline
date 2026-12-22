import { all, defineErrors, err, ok } from 'faultline';

export const UserErrors = defineErrors('User', {
  Banned: { status: 403 },
  Missing: { status: 404 },
  Broken: { status: 500 },
});
export const FormErrors = defineErrors('Form', { Invalid: { status: 422 } });

export async function load(id: string) {
  if (id === '0') throw UserErrors.Banned();
  if (id === '1') throw UserErrors.Broken();
  if (id === '2') throw UserErrors.Missing();
  return { id };
}
export const check = (id: string) => (id ? ok(id) : err(FormErrors.Invalid()));
export const checkBoth = (a: string, b: string) => all([check(a), check(b)]);
