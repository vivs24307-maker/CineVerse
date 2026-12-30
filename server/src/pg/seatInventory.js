import { conflict } from '../lib/errors.js';
import { withTransaction } from './pool.js';

const SEAT_LOCK = 724_002; // namespace for the per-show advisory locks
const SEAT_KEYS = new Set(['booked_seats_pkey', 'seat_holds_pkey']);

/**
 * PostgreSQL version of the seat inventory (same methods as createSqliteSeatInventory).
 *
 * Holds and sold seats live in two tables, so a unique key alone cannot stop a hold racing a checkout.
 * Every operation that changes seats therefore takes the same per-show lock first, and only then reads
 * the clock and the seats. A request that waited for the lock sees what the previous one committed, and a
 * hold that ran out during the wait counts as expired. The primary keys remain as a second line of defence.
 */
export function createPostgresSeatInventory(pool) {
  async function withShowLock(showId, fn) {
    try {
      return await withTransaction(pool, async (client) => {
        await client.query("SET LOCAL lock_timeout = '10s'");
        await client.query('SELECT pg_advisory_xact_lock($1::int, $2::int)', [SEAT_LOCK, showId]);
        // The database clock, read in its own statement after the lock was granted
        return fn(client, await databaseNow(client));
      });
    } catch (error) {
      if (error.code === '23505' && SEAT_KEYS.has(error.constraint)) {
        throw conflict('Sorry, one of those seats was just taken. Please pick others.');
      }
      if (error.code === '55P03') throw conflict('This show is very busy right now. Please try again.');
      throw error;
    }
  }

  async function databaseNow(client) {
    const { rows } = await client.query('SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS now');
    return rows[0].now;
  }

  return {
    async availability(showId, userId = null) {
      // One statement = one snapshot: a seat moving from held to booked can never look free in between
      const { rows } = await pool.query(`
        SELECT seat_id, NULL::bigint AS user_id, NULL::bigint AS expires_at, TRUE AS sold FROM booked_seats WHERE show_id = $1
        UNION ALL
        SELECT seat_id, user_id, expires_at, FALSE FROM seat_holds
        WHERE show_id = $1 AND expires_at > extract(epoch FROM clock_timestamp()) * 1000`, [showId]);
      const held = rows.filter((r) => !r.sold).map(({ sold, ...hold }) => hold);
      return {
        booked: rows.filter((r) => r.sold).map((r) => r.seat_id),
        heldByOthers: held.filter((h) => h.user_id !== userId).map((h) => h.seat_id),
        mine: held.filter((h) => h.user_id === userId),
      };
    },

    /** Replaces the user's hold on this show with exactly these seats. */
    async holdSeats(showId, userId, ids, durationMs) {
      return withShowLock(showId, async (client, now) => {
        await client.query('DELETE FROM seat_holds WHERE show_id = $1 AND (user_id = $2 OR expires_at <= $3)', [showId, userId, now]);
        const { rows } = await client.query(`
          SELECT seat_id FROM booked_seats WHERE show_id = $1 AND seat_id = ANY($2::text[])
          UNION SELECT seat_id FROM seat_holds WHERE show_id = $1 AND seat_id = ANY($2::text[])`, [showId, ids]);
        if (rows.length) {
          const taken = ids.filter((id) => rows.some((r) => r.seat_id === id));
          throw conflict(`Sorry, seat(s) ${taken.join(', ')} were just taken. Please pick others.`, { taken });
        }
        const expiresAt = now + durationMs;
        await client.query(`INSERT INTO seat_holds (show_id, seat_id, user_id, expires_at)
          SELECT $1, seat, $3, $4 FROM unnest($2::text[]) AS seat`, [showId, ids, userId, expiresAt]);
        return expiresAt;
      });
    },

    async releaseHold(showId, userId) {
      await withShowLock(showId, (client) => client.query('DELETE FROM seat_holds WHERE show_id = $1 AND user_id = $2', [showId, userId]));
    },

    async confirmBooking({ code, showId, userId, seatIds, q, method }) {
      return withShowLock(showId, async (client, now) => {
        const { rows } = await client.query('SELECT seat_id FROM seat_holds WHERE show_id = $1 AND user_id = $2 AND expires_at > $3', [showId, userId, now]);
        const missing = seatIds.filter((id) => !rows.some((r) => r.seat_id === id));
        if (missing.length) throw conflict('Your seat hold has expired. Please select your seats again.', { missing });

        const booking = await client.query(`
          INSERT INTO bookings (code, user_id, show_id, seats, food, ticket_amount, food_amount, convenience_fee,
                                discount, total, coupon_code, payment_method)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`, [
          code, userId, showId, JSON.stringify(q.seats), JSON.stringify(q.food), q.ticketAmount, q.foodAmount,
          q.convenienceFee, q.discount, q.total, q.couponCode, method,
        ]);
        const { id } = booking.rows[0];
        await client.query('INSERT INTO booked_seats (show_id, seat_id, booking_id) SELECT $1, seat, $3 FROM unnest($2::text[]) AS seat', [showId, seatIds, id]);
        await client.query('DELETE FROM seat_holds WHERE show_id = $1 AND user_id = $2', [showId, userId]);
        return id;
      });
    },

    async cancelBooking(bookingId, refund) {
      const found = await pool.query('SELECT show_id FROM bookings WHERE id = $1', [bookingId]);
      if (!found.rows.length) throw conflict('This ticket can no longer be cancelled');
      await withShowLock(found.rows[0].show_id, async (client) => {
        const result = await client.query(`
          UPDATE bookings SET status = 'CANCELLED', refund_amount = $2,
            cancelled_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
          WHERE id = $1 AND status = 'CONFIRMED' AND checked_in_at IS NULL`, [bookingId, refund]);
        if (!result.rowCount) throw conflict('This ticket can no longer be cancelled');
        await client.query('DELETE FROM booked_seats WHERE booking_id = $1', [bookingId]);
      });
    },

    /** Clears expired holds (optionally only for some shows) and returns the shows whose seats were released. */
    async expireHolds(showIds = null) {
      if (showIds && !showIds.length) return [];
      const { rows } = await pool.query(`
        SELECT DISTINCT show_id FROM seat_holds
        WHERE expires_at <= extract(epoch FROM clock_timestamp()) * 1000 AND ($1::bigint[] IS NULL OR show_id = ANY($1::bigint[]))`, [showIds]);
      const released = [];
      for (const { show_id: showId } of rows) {
        // One show at a time, and expiry is checked again under the lock: the hold may have been renewed meanwhile
        const { rowCount } = await withShowLock(showId, (client, now) =>
          client.query('DELETE FROM seat_holds WHERE show_id = $1 AND expires_at <= $2', [showId, now]));
        if (rowCount) released.push(showId);
      }
      return released;
    },
  };
}
