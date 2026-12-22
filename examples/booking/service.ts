import { all, attemptAsync, err, gen, ok } from 'faultline';
import { BookingErrors, type Booking, type BookingRequest } from './errors';
import type { Store } from './store';

export interface Payments {
  /** Rejects with a CardError if the bank refuses. */
  charge(card: string, amount: number, signal: AbortSignal): Promise<{ receipt: string }>;
}
export class CardError extends Error {}

const checkEmail = (email: unknown) =>
  typeof email === 'string' && email.includes('@')
    ? ok(email)
    : err(BookingErrors.InvalidField({ field: 'email', problem: 'Enter a valid email' }));
const checkSeats = (seats: unknown) =>
  typeof seats === 'number' && Number.isInteger(seats) && seats > 0
    ? ok(seats)
    : err(BookingErrors.InvalidField({ field: 'seats', problem: 'Choose at least one seat' }));

export const book = (store: Store, payments: Payments, request: BookingRequest) =>
  gen(async function* () {
    const [email, seats] = yield* all([checkEmail(request.email), checkSeats(request.seats)]);
    const id = yield* store.reserve(request.eventId, email, seats);

    const { receipt } = yield* (
      await attemptAsync((signal) => payments.charge(request.card, seats * 1000, signal), {
        signal: AbortSignal.timeout(50),
        mapUnknown: (e) => (e instanceof CardError ? BookingErrors.CardDeclined({ reason: e.message }) : undefined),
      })
    ).tapError(() => store.release(id));

    store.confirm(id, receipt);
    return { id, eventId: request.eventId, email, seats, receipt } satisfies Booking;
  });
