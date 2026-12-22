import { attemptAsync, fromUnknown, gen, toProblemDetails } from 'faultline';
import { BookingErrors, type BookingRequest } from './errors';
import { book, type Payments } from './service';
import type { Store } from './store';

export function serve(store: Store, payments: Payments, log: (entry: unknown) => void) {
  const problem = (thrown: unknown, instance?: string) => {
    const error = fromUnknown(thrown);
    log({ ...error.toJSON(), stack: error.stack });
    const body = toProblemDetails(error, { instance });
    return Response.json(body, { status: body.status, headers: { 'content-type': 'application/problem+json' } });
  };

  return Bun.serve({
    port: 0,
    routes: {
      '/bookings': {
        POST: async (request) => {
          const result = await gen(async function* () {
            const body = yield* await attemptAsync(() => request.json(), {
              mapUnknown: () => BookingErrors.Malformed(),
            });
            return yield* await book(store, payments, body as BookingRequest);
          });
          return result.match({
            ok: (booking) => Response.json(booking, { status: 201 }),
            _: (error) => problem(error, '/bookings'),
          });
        },
      },
    },
    error: (thrown) => problem(thrown),
  });
}
