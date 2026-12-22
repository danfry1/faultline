import { defineErrors, err, ok, toErrorResponse } from 'faultline';

export const UserErrors = defineErrors('User', {
  Missing: { status: 404 },
  // Clients never see what it says
  Broken: { status: 500 },
});
export async function getUser(id: string) {
  if (id === '0') throw UserErrors.Broken();
  if (id === '1') throw UserErrors.Missing();
  return { id };
}
export const findUser = async (id: string) => (id ? ok({ id }) : err(UserErrors.Missing()));

type Handler = (request: Request) => Promise<Response>;
export const withErrors = (handler: Handler): Handler => async (request) => {
  try { return await handler(request); } catch (error) { return toErrorResponse(error); }
};
export const withLog = (handler: Handler): Handler => async (request) => {
  console.log(request.url);
  return handler(request);
};
