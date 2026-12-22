import { afterAll, describe, expect, test } from 'bun:test';

// Imported by path so the example stays outside this package's type-check; the root one covers it
const load = (file: string) => import(`${import.meta.dir}/../../../examples/booking/${file}.ts`);
const { openStore } = await load('store');
const { serve } = await load('server');
const { submit } = await load('client');
const { CardError } = await load('service');

const store = openStore();
store.addEvent('gig', 5);
const logs: { _tag: string }[] = [];
const server = serve(
  store,
  {
    charge: async (card: string, _amount: number, signal: AbortSignal) => {
      if (card === 'bad') throw new CardError('insufficient funds');
      if (card === 'crash') throw new Error('SECRET');
      if (card === 'slow') await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      return { receipt: 'r1' };
    },
  },
  (entry: { _tag: string }) => logs.push(entry),
);
afterAll(() => server.stop(true));

const RETRY = 'Something went wrong. Try again.';

describe('booking example, over HTTP with a real database', () => {
  test.each([
    ['booked', {}, { banner: 'Booked, receipt r1', fields: {} }, undefined],
    ['already booked', {}, { fields: { email: 'a@b.c already has a booking' } }, 'Booking.AlreadyBooked'],
    // The row is inserted before this is found out, so it must be rolled back
    ['sold out', { email: 'b@b.c', seats: 9 }, { fields: { seats: 'Only 3 left' } }, 'Booking.SoldOut'],
    ['invalid', { email: 'x', seats: 0 }, { fields: { email: 'Enter a valid email', seats: 'Choose at least one seat' } }, 'System.Combined'],
    ['no event', { eventId: 'nope' }, { banner: 'There is no event nope', fields: {} }, 'Booking.EventNotFound'],
    ['declined', { email: 'c@b.c', card: 'bad' }, { banner: 'Your card was declined: insufficient funds', fields: {} }, 'Booking.CardDeclined'],
    ['timeout', { email: 'd@b.c', card: 'slow' }, { banner: RETRY, fields: {} }, 'System.Timeout'],
    ['crash', { email: 'e@b.c', card: 'crash' }, { banner: RETRY, fields: {} }, 'System.Unexpected'],
  ])('%s', async (_name, change, form, logged) => {
    logs.length = 0;
    const request = { eventId: 'gig', email: 'a@b.c', seats: 2, card: 'ok', ...change };
    expect(await submit(server.url.origin, request)).toEqual(form);
    expect(logs.map((entry) => entry._tag)).toEqual(logged ? [logged] : []);
    // Whatever failed, only the first booking is ever kept
    expect([store.count(), store.seatsLeft('gig')]).toEqual([1, 3]);
  });

  test('malformed JSON is the client’s mistake, not a crash', async () => {
    const response = await fetch(`${server.url.origin}/bookings`, { method: 'POST', body: '{' });
    expect(response.status).toBe(400);
  });
});
