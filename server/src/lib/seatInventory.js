import { db } from '../db.js';
import { conflict } from './errors.js';
import { createPostgresSeatInventory } from '../pg/seatInventory.js';

/** Seats nobody else can take right now: sold seats + other people's live holds. */
function unavailableSeats(db, showId, userId = null) {
  const booked = db.prepare('SELECT seat_id FROM booked_seats WHERE show_id = ?').all(showId).map((r) => r.seat_id);
  const held = db
    .prepare('SELECT seat_id, user_id, expires_at FROM seat_holds WHERE show_id = ? AND expires_at > ?')
    .all(showId, Date.now());
  return {
    booked,
    heldByOthers: held.filter((h) => h.user_id !== userId).map((h) => h.seat_id),
    mine: held.filter((h) => h.user_id === userId),
  };
}

// The HTTP layer awaits whole inventory operations. Each adapter owns its transaction
// and can acquire database locks without exposing a SQLite statement to the caller.
export function createSqliteSeatInventory(database) {
  const holdSeats = (db, input) => db.transaction(({ showId, userId, ids, now, expiresAt }) => {
    db.prepare('DELETE FROM seat_holds WHERE show_id = ? AND (user_id = ? OR expires_at <= ?)').run(showId, userId, now);
    const { booked, heldByOthers } = unavailableSeats(db, showId, userId);
    const taken = ids.filter((id) => booked.includes(id) || heldByOthers.includes(id));
    if (taken.length) throw conflict(`Sorry, seat(s) ${taken.join(', ')} were just taken. Please pick others.`, { taken });
    const ins = db.prepare('INSERT INTO seat_holds (show_id, seat_id, user_id, expires_at) VALUES (?, ?, ?, ?)');
    for (const id of ids) ins.run(showId, id, userId, expiresAt);
  }).immediate(input);

  const confirm = (db, input) => db.transaction(({ code, showId, userId, seatIds, q, method }) => {
    const holds = db
      .prepare('SELECT seat_id FROM seat_holds WHERE show_id = ? AND user_id = ? AND expires_at > ?')
      .all(showId, userId, Date.now())
      .map((h) => h.seat_id);
    const missing = seatIds.filter((id) => !holds.includes(id));
    if (missing.length) {
      throw conflict('Your seat hold has expired. Please select your seats again.', { missing });
    }

    const info = db.prepare(`
      INSERT INTO bookings (code, user_id, show_id, seats, food, ticket_amount, food_amount, convenience_fee,
                            discount, total, coupon_code, payment_method)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      code, userId, showId, JSON.stringify(q.seats), JSON.stringify(q.food), q.ticketAmount, q.foodAmount,
      q.convenienceFee, q.discount, q.total, q.couponCode, method,
    );

    const ins = db.prepare('INSERT INTO booked_seats (show_id, seat_id, booking_id) VALUES (?, ?, ?)');
    try {
      for (const id of seatIds) ins.run(showId, id, info.lastInsertRowid);
    } catch (e) {
      if (String(e.code).startsWith('SQLITE_CONSTRAINT')) throw conflict('One of your seats was already sold');
      throw e;
    }
    db.prepare('DELETE FROM seat_holds WHERE show_id = ? AND user_id = ?').run(showId, userId);
    return info.lastInsertRowid;
  }).immediate(input);

  const cancel = (db, bookingId, refund) => db.transaction(() => {
    const result = db.prepare("UPDATE bookings SET status = 'CANCELLED', refund_amount = ?, cancelled_at = datetime('now') WHERE id = ? AND status = 'CONFIRMED' AND checked_in_at IS NULL").run(refund, bookingId);
    if (!result.changes) throw conflict('This ticket can no longer be cancelled');
    db.prepare('DELETE FROM booked_seats WHERE booking_id = ?').run(bookingId);
  }).immediate();

  return {
    async availability(showId, userId) {
      return database.exclusive((db) => unavailableSeats(db, showId, userId));
    },
    async holdSeats(showId, userId, ids, durationMs) {
      return database.exclusive((db) => {
        const now = Date.now();
        const expiresAt = now + durationMs;
        holdSeats(db, { showId, userId, ids, now, expiresAt });
        return expiresAt;
      });
    },
    async releaseHold(showId, userId) {
      await database.exclusive((db) => db.prepare('DELETE FROM seat_holds WHERE show_id = ? AND user_id = ?').run(showId, userId));
    },
    async confirmBooking(input) {
      return database.exclusive((db) => confirm(db, input));
    },
    async cancelBooking(bookingId, refund) {
      await database.exclusive((db) => cancel(db, bookingId, refund));
    },
    /** Clears expired holds (optionally only for some shows) and returns the shows whose seats were released. */
    async expireHolds(showIds = null) {
      const rows = await database.exclusive((db) => db.prepare(`
        DELETE FROM seat_holds WHERE expires_at <= ?
          AND (? IS NULL OR show_id IN (SELECT value FROM json_each(?))) RETURNING show_id`)
        .all(Date.now(), showIds && 1, JSON.stringify(showIds ?? [])));
      return [...new Set(rows.map((row) => row.show_id))];
    },
  };
}

export const seatInventory = db.dialect === 'postgres' ? createPostgresSeatInventory(db.pool) : createSqliteSeatInventory(db);
