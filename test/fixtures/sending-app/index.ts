import { all, defineErrors, err, fromUnknown, isErr, isErrorTag, ok, throws, toErrorResponse, toProblemDetails, toResponse } from 'faultline';
import type { AppError, Result } from 'faultline';

export const Errors = defineErrors('Order', {
  Missing: { status: 404 },
  Closed: { status: 410 },
  Internal: {},
});

const PaymentErrors = defineErrors('Payment', { Declined: { status: 402 }, Forgotten: { status: 400 } });

export const load = throws(Errors, async (id: string) => {
  if (id === '') throw Errors.Missing();
  if (id === '0') throw Errors.Closed();
  throw Errors.Internal();
});
const check = (id: string) => (id ? ok(id) : err(Errors.Missing()));
export const checkBoth = (a: string, b: string) => all([check(a), check(b)]);

// Send it

export async function direct(id: string) {
  try {
    return Response.json(await load(id));
  } catch (thrown) {
    return toErrorResponse(thrown);
  }
}

export async function ownError(id: string) {
  try {
    if (id === '1') throw Errors.Closed();
    return new Response(id);
  } catch (thrown) {
    return Response.json(toProblemDetails(thrown));
  }
}

const respond = (thrown: unknown) => {
  const error = fromUnknown(thrown);
  return toErrorResponse(error);
};
const respondLater = (thrown: unknown) => respond(thrown);
export const throughHelpers = (id: string) => load(id).then(() => new Response(id), (thrown) => respondLater(thrown));

export function combined(a: string, b: string) {
  const result = checkBoth(a, b);
  return result._type === 'ok' ? new Response(a) : toErrorResponse(result.error);
}

export async function exceptClosed(id: string) {
  try {
    return Response.json(await load(id));
  } catch (thrown) {
    if (isErrorTag(thrown, 'Order.Closed')) return new Response('closed');
    return toErrorResponse(thrown);
  }
}

const send = (result: Result<unknown, AppError>) =>
  result.match({ ok: (value) => Response.json(value), _: (error) => toErrorResponse(error) });
export const wholeResult = (id: string) => send(check(id));

const sendGeneric = <T, E extends AppError>(result: Result<T, E>) =>
  isErr(result) ? toErrorResponse(result.error) : Response.json(result.value);
export const genericResult = (id: string) => sendGeneric(check(id));

export const asResponse = (id: string) => toResponse(check(id));

type Handler = (id: string) => Promise<Response>;
const withErrors = (handler: Handler): Handler => async (id) => {
  try {
    return await handler(id);
  } catch (thrown) {
    return toErrorResponse(thrown);
  }
};
export const wrapped = withErrors(async (id) => Response.json(await load(id)));

export interface Payments { charge(id: string): Result<string, ReturnType<typeof PaymentErrors.Declined>> }

// Do not

const logErrors = (handler: Handler): Handler => async (id) =>
  handler(id).catch((thrown) => {
    console.error(thrown);
    return new Response('sorry');
  });
export const onlyLogged = logErrors(async (id) => Response.json(await load(id)));

const describe = (result: Result<unknown, AppError>) => (isErr(result) ? result.error.message : 'fine');
const own = { toResponse: (_result: Result<unknown, AppError>) => 'fine' };
export const ownFunction = (id: string) => own.toResponse(check(id));
export const onlyDescribed = (id: string) => describe(check(id));

const log = (thrown: unknown) => console.error(thrown);
export async function logged(id: string) {
  try {
    await load(id);
  } catch (thrown) {
    log(thrown);
  }
}

export async function sendsAnother(id: string) {
  try {
    return Response.json(await load(id));
  } catch {
    return toErrorResponse(Errors.Missing());
  }
}
