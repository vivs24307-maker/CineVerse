import crypto from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.js';
import { config } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { bookingLimiter } from '../middleware/rateLimit.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { eventQuote } from '../lib/pricing.js';
import { toId, toInt } from '../lib/validate.js';
import { parseLocal, toLocalDateTime } from '../lib/time.js';

const router = Router();
const PAYMENT_METHODS = ['UPI', 'CARD', 'NETBANKING', 'WALLET'];

function newEventBookingCode() {
  return `EV-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function formatEventRow(row) {
  if (!row) return null;
  return {
    ...row,
    featured: Boolean(row.featured),
    amenities: JSON.parse(row.venue_amenities || '[]'),
  };
}

const EVENT_SELECT = `
  SELECT e.*,
         v.name AS venue_name, v.area AS venue_area, v.address AS venue_address,
         v.category AS venue_category, v.amenities AS venue_amenities, v.rating AS venue_rating,
         v.price_for_two AS venue_price_for_two,
         c.name AS city_name, c.slug AS city_slug
  FROM events e
  JOIN venues v ON v.id = e.venue_id
  JOIN cities c ON c.id = e.city_id
`;

const EVENT_BOOKING_SELECT = `
  SELECT eb.*,
         e.title AS event_title, e.slug AS event_slug, e.type AS event_type,
         e.category AS event_category, e.starts_at, e.poster_url, e.duration_min, e.age_limit, e.artist_or_host,
         et.name AS tier_name, et.price AS tier_price,
         v.name AS venue_name, v.area AS venue_area, v.address AS venue_address, c.name AS city_name
  FROM event_bookings eb
  JOIN events e ON e.id = eb.event_id
  JOIN event_tiers et ON et.id = eb.tier_id
  JOIN venues v ON v.id = e.venue_id
  JOIN cities c ON c.id = e.city_id
`;

/* ----------------------------- Public Discovery ----------------------------- */

router.get('/', async (req, res) => {
  const { type = 'all', city, q, sort = 'popular' } = req.query;
  const where = ["e.status != 'archived'", 'e.starts_at >= @now'];
  const params = { now: toLocalDateTime() };

  let cityId = null;
  if (city) {
    const c = await db.prepare('SELECT id FROM cities WHERE slug = ? OR id = ?').get(String(city), toId(city));
    if (!c) throw notFound('Unknown city');
    cityId = c.id;
    where.push('e.city_id = @cityId');
    params.cityId = cityId;
  }

  if (type && type !== 'all') {
    where.push('e.type = @type');
    params.type = type;
  }

  if (q) {
    where.push('(e.title LIKE @q OR e.artist_or_host LIKE @q OR e.category LIKE @q OR v.name LIKE @q)');
    params.q = `%${String(q).slice(0, 60)}%`;
  }

  const order = {
    popular: 'e.featured DESC, e.starts_at ASC',
    price_asc: 'e.price_min ASC, e.starts_at ASC',
    price_desc: 'e.price_min DESC, e.starts_at ASC',
    date: 'e.starts_at ASC',
  }[sort] || 'e.featured DESC, e.starts_at ASC';

  const rows = await db.prepare(`${EVENT_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order}, e.id`).all(params);

  const countWhere = cityId ? "status != 'archived' AND starts_at >= ? AND city_id = ?" : "status != 'archived' AND starts_at >= ?";
  const countRows = await db
    .prepare(`SELECT type, COUNT(*) AS n FROM events WHERE ${countWhere} GROUP BY type`)
    .all(...(cityId ? [params.now, cityId] : [params.now]));
  const countsByType = Object.fromEntries(countRows.map((r) => [r.type, r.n]));

  res.json({ events: rows.map(formatEventRow), countsByType });
});

/* ----------------------------- Authenticated Bookings ----------------------------- */

router.get('/bookings/mine', requireAuth, async (req, res) => {
  const bookings = await db
    .prepare(`${EVENT_BOOKING_SELECT} WHERE eb.user_id = ? ORDER BY eb.created_at DESC, eb.id DESC`)
    .all(req.user.id);
  res.json({ bookings });
});

async function loadEventAndTier(db, body) {
  const eventId = toInt(body.eventId, 'event id');
  const tierId = toInt(body.tierId, 'tier id');
  const event = await db.prepare(`${EVENT_SELECT} WHERE e.id = ?`).get(eventId);
  if (!event || event.status === 'archived') throw notFound('Event not found');
  if (event.status === 'sold_out') throw conflict('This event is sold out');
  const tier = await db.prepare('SELECT * FROM event_tiers WHERE id = ? AND event_id = ?').get(tierId, eventId);
  if (!tier) throw notFound('Ticket tier not found');
  return { event, tier };
}

router.post('/bookings/preview', requireAuth, async (req, res) => {
  const { tier } = await loadEventAndTier(db, req.body);
  const q = await eventQuote({
    db,
    tier,
    quantity: req.body.quantity,
    couponCode: req.body.coupon || null,
    user: req.user,
  });
  res.json({ quote: q });
});

router.post('/bookings', requireAuth, bookingLimiter, async (req, res) => {
  const method = String(req.body.paymentMethod || '').toUpperCase();
  const slotTime = req.body.slotTime ? String(req.body.slotTime).slice(0, 30) : null;
  const code = newEventBookingCode();

  const { bookingId, q } = await db.transaction(async (tx) => {
    // The same lock is taken when an admin edits the event, so time, price and capacity cannot change halfway
    await tx.lock('event', toInt(req.body.eventId, 'event id'));
    const { event, tier } = await loadEventAndTier(tx, req.body);
    if (parseLocal(event.starts_at) < new Date()) throw badRequest('This event has already started');
    if (!PAYMENT_METHODS.includes(method)) throw badRequest('Please choose a payment method');
    const q = await eventQuote({
      db: tx,
      tier,
      quantity: req.body.quantity,
      couponCode: req.body.coupon || null,
      user: req.user,
    });

    const { changes } = await tx
      .prepare('UPDATE event_tiers SET sold = sold + @quantity WHERE id = @tierId AND sold + @quantity <= capacity')
      .run({ quantity: q.quantity, tierId: tier.id });
    if (!changes) throw conflict('Not enough tickets left in this tier');

    const { id } = await tx.prepare(`
      INSERT INTO event_bookings
        (code, user_id, event_id, tier_id, quantity, slot_time, ticket_amount, convenience_fee, discount, total, coupon_code, payment_method)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
    `).get(
      code, req.user.id, event.id, tier.id, q.quantity, slotTime,
      q.ticketAmount, q.convenienceFee, q.discount, q.total, q.couponCode, method,
    );
    return { bookingId: id, q };
  });

  const booking = await db.prepare(`${EVENT_BOOKING_SELECT} WHERE eb.id = ?`).get(bookingId);
  res.status(201).json({ booking, perks: q.perks });
});

/** One event pass (for the e-ticket page). */
router.get('/bookings/:code', requireAuth, async (req, res) => {
  const booking = await db
    .prepare(`${EVENT_BOOKING_SELECT} WHERE eb.code = ?`)
    .get(String(req.params.code).toUpperCase());
  if (!booking) throw notFound('Event booking not found');
  if (booking.user_id !== req.user.id && req.user.role !== 'admin') throw forbidden();
  res.json({ booking });
});

router.post('/bookings/:code/cancel', requireAuth, async (req, res) => {
  const booking = await db
    .prepare(`${EVENT_BOOKING_SELECT} WHERE eb.code = ?`)
    .get(String(req.params.code).toUpperCase());
  if (!booking) throw notFound('Event booking not found');
  if (booking.user_id !== req.user.id && req.user.role !== 'admin') throw forbidden();
  if (booking.checked_in_at) throw conflict('This ticket has already been checked in');
  if (booking.status === 'CANCELLED') throw badRequest('This booking is already cancelled');

  const hoursLeft = (parseLocal(booking.starts_at) - new Date()) / 36e5;
  if (hoursLeft < config.cancellationCutoffHours) {
    throw badRequest(`Event bookings can only be cancelled up to ${config.cancellationCutoffHours} hours before start`);
  }

  const fee = booking.ticket_amount * config.cancellationFeePercent;
  const refund = Math.max(0, Math.round((booking.total - booking.convenience_fee - fee) * 100) / 100);

  await db.transaction(async (tx) => {
    const result = await tx.prepare("UPDATE event_bookings SET status = 'CANCELLED', refund_amount = ?, cancelled_at = datetime('now') WHERE id = ? AND status = 'CONFIRMED' AND checked_in_at IS NULL")
      .run(refund, booking.id);
    if (!result.changes) throw conflict('This ticket can no longer be cancelled');
    await tx.prepare('UPDATE event_tiers SET sold = CASE WHEN sold > @quantity THEN sold - @quantity ELSE 0 END WHERE id = @tierId')
      .run({ quantity: booking.quantity, tierId: booking.tier_id });
  });

  const updated = await db.prepare(`${EVENT_BOOKING_SELECT} WHERE eb.id = ?`).get(booking.id);
  res.json({ booking: updated, refund });
});

/* ----------------------------- Single Event ----------------------------- */

router.get('/:id', async (req, res) => {
  const row = await db
    .prepare(`${EVENT_SELECT} WHERE e.id = ? OR e.slug = ?`)
    .get(toId(req.params.id), String(req.params.id));
  if (!row || row.status === 'archived') throw notFound('Event not found');

  const tiers = await db
    .prepare('SELECT *, CASE WHEN sold < capacity THEN capacity - sold ELSE 0 END AS remaining FROM event_tiers WHERE event_id = ? ORDER BY price ASC, id')
    .all(row.id);

  res.json({ event: { ...formatEventRow(row), tiers } });
});

export default router;
