import { Database } from 'bun:sqlite';
import { err, ok, transaction } from 'faultline';
import { BookingErrors } from './errors';

interface EventRow { id: string; seats_left: number }

export function openStore(path = ':memory:') {
  const db = new Database(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, seats_left INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY, event_id TEXT NOT NULL, email TEXT NOT NULL, seats INTEGER NOT NULL,
      receipt TEXT, UNIQUE (event_id, email));
  `);

  const hold = (eventId: string, email: string, seats: number) => {
    const event = db.query<EventRow, [string]>('SELECT * FROM events WHERE id = ?').get(eventId);
    if (!event) return err(BookingErrors.EventNotFound({ eventId }));

    const existing = db
      .query<{ id: number }, [string, string]>('SELECT id FROM bookings WHERE event_id = ? AND email = ?')
      .get(eventId, email);
    if (existing) return err(BookingErrors.AlreadyBooked({ email, bookingId: existing.id }));

    const { lastInsertRowid } = db.run(
      'INSERT INTO bookings (event_id, email, seats) VALUES (?, ?, ?)', [eventId, email, seats]);
    // An err returned after a write undoes it
    if (event.seats_left < seats) {
      return err(BookingErrors.SoldOut({ eventId, seatsLeft: event.seats_left }));
    }
    db.run('UPDATE events SET seats_left = seats_left - ? WHERE id = ?', [seats, eventId]);
    return ok(Number(lastInsertRowid));
  };

  return {
    db,
    addEvent: (id: string, seats: number) => void db.run('INSERT INTO events VALUES (?, ?)', [id, seats]),

    /** Holds the seats, or changes nothing. */
    reserve: (eventId: string, email: string, seats: number) =>
      transaction((settle) => db.transaction(() => settle(hold(eventId, email, seats)))()),

    confirm: (id: number, receipt: string) => void db.run('UPDATE bookings SET receipt = ? WHERE id = ?', [receipt, id]),

    release: db.transaction((id: number) => {
      db.run('UPDATE events SET seats_left = seats_left + (SELECT seats FROM bookings WHERE id = ?1) WHERE id = (SELECT event_id FROM bookings WHERE id = ?1)', [id]);
      db.run('DELETE FROM bookings WHERE id = ?', [id]);
    }),

    count: () => db.query<{ n: number }, []>('SELECT count(*) AS n FROM bookings').get()!.n,
    seatsLeft: (id: string) => db.query<EventRow, [string]>('SELECT * FROM events WHERE id = ?').get(id)?.seats_left,
  };
}
export type Store = ReturnType<typeof openStore>;
