import { all, defineErrors, err, fromUnknown, isErrorTag, ok, throws, toErrorResponse, toProblemDetails } from 'faultline';

export const Errors = defineErrors('Order', {
  Missing: { status: 404 },
  Closed: { status: 410 },
  Internal: {},
});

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

// Do not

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
