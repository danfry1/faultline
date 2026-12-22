// Shared by the server and the client
import { defineErrors, type Infer } from 'faultline';

export const BookingErrors = defineErrors('Booking', {
  Malformed: { status: 400, message: 'The request body is not valid JSON' },
  InvalidField: {
    status: 422,
    message: (d: { field: 'email' | 'seats'; problem: string }) => d.problem,
    expose: { field: ['email', 'seats'], problem: 'string' },
  },
  EventNotFound: {
    status: 404,
    message: (d: { eventId: string }) => `There is no event ${d.eventId}`,
    expose: { eventId: 'string' },
  },
  SoldOut: {
    status: 409,
    message: (d: { eventId: string; seatsLeft: number }) => `Only ${d.seatsLeft} seats left`,
    expose: { seatsLeft: 'number' },
  },
  AlreadyBooked: {
    status: 409,
    message: (d: { email: string; bookingId: number }) => `${d.email} already has a booking`,
    expose: { email: 'string' },
  },
  CardDeclined: {
    status: 402,
    message: (d: { reason: string }) => `Your card was declined: ${d.reason}`,
    expose: { reason: 'string' },
  },
});
export type BookingError = Infer<typeof BookingErrors>;

export interface BookingRequest { eventId: string; email: string; seats: number; card: string }
export interface Booking { id: number; eventId: string; email: string; seats: number; receipt: string }
