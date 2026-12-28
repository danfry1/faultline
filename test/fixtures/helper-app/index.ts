import { defineBoundary, defineErrors, err, isErr, ok } from 'faultline';

const UserErrors = defineErrors('User', { Missing: { status: 404 } });
const HttpErrors = defineErrors('Http', { NotFound: { status: 404 } });
const userToHttp = defineBoundary({
  name: 'user-to-http', from: UserErrors, map: { 'User.Missing': () => HttpErrors.NotFound() },
});

const missing = () => UserErrors.Missing();
const find = (id: string) => (id ? ok(id) : err(missing()));

export function thrown() {
  throw missing();
}
export function stored() {
  const error = missing();
  throw error;
}
export function load(id: string) {
  const user = find(id);
  if (isErr(user)) throw user.error;
  return user.value;
}

export function converted(id: string) {
  const user = find(id);
  if (isErr(user)) throw userToHttp(user.error);
  return user.value;
}
export const mapped = (id: string) => find(id).mapErr(userToHttp);
export function tried(id: string) {
  const user = find(id);
  return isErr(user) ? userToHttp.try(user.error) : user;
}
