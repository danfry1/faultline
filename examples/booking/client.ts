import { fetchResult, flattenErrors } from 'faultline';
import { BookingErrors, type Booking, type BookingRequest } from './errors';

const isBooking = (value: unknown): value is Booking =>
  typeof value === 'object' && value !== null && 'receipt' in value;

export const createBooking = (baseUrl: string, booking: BookingRequest) =>
  fetchResult(`${baseUrl}/bookings`, {
    method: 'POST',
    body: JSON.stringify(booking),
    errors: BookingErrors,
    data: isBooking,
  });

/** What the form shows. */
export async function submit(baseUrl: string, booking: BookingRequest) {
  const form: { banner?: string; fields: Record<string, string> } = { fields: {} };
  const result = await createBooking(baseUrl, booking);
  if (result._type === 'ok') return { ...form, banner: `Booked, receipt ${result.value.receipt}` };

  for (const e of flattenErrors(result.error)) {
    switch (e._tag) {
      case 'Booking.InvalidField': form.fields[e.data.field] = e.data.problem; break;
      case 'Booking.SoldOut': form.fields.seats = `Only ${e.data.seatsLeft} left`; break;
      case 'Booking.AlreadyBooked': form.fields.email = e.message; break;
      case 'Booking.Malformed':
      case 'Booking.EventNotFound':
      case 'Booking.CardDeclined': form.banner = e.message; break;
      case 'System.Unexpected': form.banner = 'Something went wrong. Try again.'; break;
    }
  }
  return form;
}
