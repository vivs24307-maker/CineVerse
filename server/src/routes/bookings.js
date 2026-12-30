import { seatInventory } from '../lib/seatInventory.js';
import { Router } from 'express';
import { db } from '../db.js';
import { config } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { bookingLimiter } from '../middleware/rateLimit.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { BOOKING_SELECT, loadShow, newBookingCode, normaliseSeats } from '../lib/booking.js';
import { quote } from '../lib/pricing.js';
import { formatBooking } from '../lib/format.js';
import { parseLocal } from '../lib/time.js';
import { toInt } from '../lib/validate.js';
import { notifySeats } from '../lib/events.js';

const router = Router();
router.use(requireAuth);

const PAYMENT_METHODS = ['UPI', 'CARD', 'NETBANKING', 'WALLET'];

async function buildQuote(req) {
  const show = await loadShow(toInt(req.body.showId, 'show id'));
  const seatIds = normaliseSeats(req.body.seats);
  const food = Array.isArray(req.body.food) ? req.body.food : [];
  const q = await quote({ db, show, layout: show.layout, seatIds, food, couponCode: req.body.coupon || null, user: req.user });
  return { show, seatIds, q };
}

/** Price breakdown for the checkout page. Nothing is saved. */
router.post('/preview', async (req, res) => {
  const { q } = await buildQuote(req);
  res.json({ quote: q });
});

/** Confirm a booking. The seats must currently be held by this user. */
router.post('/', bookingLimiter, async (req, res) => {
  const { show, seatIds, q } = await buildQuote(req);
  const method = String(req.body.paymentMethod || '').toUpperCase();
  const { expectedTotal } = req.body;
  if (expectedTotal !== undefined && expectedTotal !== q.total) {
    throw conflict('Your total changed. Review the updated amount before paying.', { priceChanged: true });
  }
  if (!PAYMENT_METHODS.includes(method)) throw badRequest('Please choose a payment method');
  if (parseLocal(show.starts_at) < new Date()) throw badRequest('This show has already started');

  const code = newBookingCode();
  const bookingId = await seatInventory.confirmBooking({ code, showId: show.id, userId: req.user.id, seatIds, q, method });
  notifySeats(show.id);
  const booking = formatBooking(await db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(bookingId));
  res.status(201).json({ booking, perks: q.perks });
});

router.get('/', async (req, res) => {
  const rows = await db.prepare(`${BOOKING_SELECT} WHERE b.user_id = ? ORDER BY s.starts_at DESC, b.id DESC`).all(req.user.id);
  res.json({ bookings: rows.map(formatBooking) });
});

async function getOwnBooking(req) {
  const booking = formatBooking(await db.prepare(`${BOOKING_SELECT} WHERE b.code = ?`).get(String(req.params.code).toUpperCase()));
  if (!booking) throw notFound('Booking not found');
  if (booking.user_id !== req.user.id && req.user.role !== 'admin') throw forbidden();
  return booking;
}

router.get('/:code', async (req, res) => {
  res.json({ booking: await getOwnBooking(req) });
});

router.post('/:code/cancel', async (req, res) => {
  const booking = await getOwnBooking(req);
  if (booking.checked_in_at) throw conflict('This ticket has already been checked in');
  if (booking.status === 'CANCELLED') throw badRequest('This booking is already cancelled');
  const hoursLeft = (parseLocal(booking.starts_at) - new Date()) / 36e5;
  if (hoursLeft < config.cancellationCutoffHours) {
    throw badRequest(`Bookings can only be cancelled up to ${config.cancellationCutoffHours} hours before the show`);
  }
  const fee = booking.ticket_amount * config.cancellationFeePercent;
  const refund = Math.max(0, Math.round((booking.total - booking.convenience_fee - fee) * 100) / 100);

  await seatInventory.cancelBooking(booking.id, refund);
  notifySeats(booking.show_id);

  res.json({ booking: formatBooking(await db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(booking.id)), refund });
});

export default router;
