import { Router } from 'express';
import { db } from '../db.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { parseLocal } from '../lib/time.js';
import { toId } from '../lib/validate.js';
import { slugify } from '../seed.js';

const router = Router();
const types = ['concert', 'comedy', 'sports', 'play', 'dining', 'activity'];
const statuses = ['upcoming', 'sold_out', 'archived'];

function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw badRequest(`${label} is required`);
  return value.trim();
}

async function venue(db, id) {
  const row = await db.prepare('SELECT * FROM venues WHERE id = ?').get(toId(id));
  if (!row) throw notFound('Venue not found');
  return row;
}

router.get('/venues', async (_req, res) => {
  res.json({
    cities: await db.prepare('SELECT id, name FROM cities ORDER BY name').all(),
    venues: await db.prepare('SELECT * FROM venues ORDER BY name').all(),
  });
});

async function writeVenue(req, res) {
  const existing = req.params.id ? await venue(db, req.params.id) : null;
  const input = { ...existing, ...req.body };
  const city = toId(input.city_id);
  if (!await db.prepare('SELECT 1 FROM cities WHERE id = ?').get(city)) throw badRequest('Choose a city');
  if (existing && city !== existing.city_id && await db.prepare('SELECT 1 FROM events WHERE venue_id = ?').get(existing.id)) {
    throw conflict('A venue with events cannot change city');
  }
  const values = [city, text(input.name, 'Venue name'), input.area ?? null, input.address ?? null, input.category || 'arena'];
  const id = existing?.id ?? (await db.prepare('INSERT INTO venues (city_id, name, area, address, category) VALUES (?, ?, ?, ?, ?) RETURNING id').get(...values)).id;
  if (existing) await db.prepare('UPDATE venues SET city_id = ?, name = ?, area = ?, address = ?, category = ? WHERE id = ?').run(...values, id);
  res.status(existing ? 200 : 201).json({ venue: await venue(db, id) });
}

router.post('/venues', writeVenue);
router.patch('/venues/:id', writeVenue);

function tiersFor(db, id) {
  return db.prepare('SELECT * FROM event_tiers WHERE event_id = ? ORDER BY id').all(id);
}

router.get('/events', async (_req, res) => {
  const events = await db.prepare('SELECT * FROM events ORDER BY starts_at DESC, id').all();
  const tiers = await db.prepare('SELECT * FROM event_tiers ORDER BY id').all();
  res.json({ events: events.map((event) => ({ ...event, tiers: tiers.filter((tier) => tier.event_id === event.id) })) });
});

const writeEvent = (id, body) => db.transaction(async (tx) => {
  if (id) await tx.lock('event', id); // bookings take the same lock
  const existing = id ? await tx.prepare('SELECT * FROM events WHERE id = ?').get(id) : null;
  if (id && !existing) throw notFound('Event not found');
  const input = { duration_min: 120, age_limit: 'All ages', status: 'upcoming', ...existing, ...body };
  const location = await venue(tx, input.venue_id);
  const title = text(input.title, 'Title');
  const category = text(input.category, 'Category');
  if (!types.includes(input.type) || !statuses.includes(input.status)) throw badRequest('Choose a valid event type and status');
  const starts = text(input.starts_at, 'Start time');
  if (starts.length !== 16 || Number.isNaN(parseLocal(starts).getTime())) throw badRequest('Enter a valid start time (IST)');
  const duration = Number(input.duration_min);
  if (!Number.isInteger(duration) || duration < 1) throw badRequest('Enter a positive duration');
  if (existing && (existing.starts_at !== starts || existing.venue_id !== location.id)
      && await tx.prepare("SELECT 1 FROM event_bookings WHERE event_id = ? AND status = 'CONFIRMED'").get(id)) {
    throw conflict('An event with confirmed bookings cannot change its time or venue');
  }
  const values = [title, input.type, category, location.city_id, location.id, starts, duration, input.age_limit,
    input.artist_or_host ?? null, input.description ?? null, input.poster_url || null, input.status, input.featured ? 1 : 0];
  const slug = existing?.slug || slugify(title);
  if (!existing && (!slug || await tx.prepare('SELECT 1 FROM events WHERE slug = ?').get(slug))) throw conflict('Choose a unique event title');
  const eventId = id || (await tx.prepare(`INSERT INTO events
    (title, type, category, city_id, venue_id, starts_at, duration_min, age_limit, artist_or_host, description, poster_url, status, featured, slug)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).get(...values, slug)).id;
  if (existing) await tx.prepare(`UPDATE events SET title=?, type=?, category=?, city_id=?, venue_id=?, starts_at=?, duration_min=?,
    age_limit=?, artist_or_host=?, description=?, poster_url=?, status=?, featured=? WHERE id=?`).run(...values, eventId);

  if (body.tiers !== undefined || !existing) {
    if (!Array.isArray(body.tiers) || !body.tiers.length) throw badRequest('Add at least one ticket tier');
    const existingTiers = await tiersFor(tx, eventId);
    const retained = new Set();
    for (const tier of body.tiers) {
      const name = text(tier?.name, 'Tier name');
      const price = Number(tier.price);
      const capacity = Number(tier.capacity);
      if (tier.price === '' || !Number.isFinite(price) || price < 0 || !Number.isInteger(capacity) || capacity < 0) {
        throw badRequest('Price and capacity must be non-negative');
      }
      if (tier.id == null) {
        await tx.prepare('INSERT INTO event_tiers (event_id, name, description, price, capacity) VALUES (?, ?, ?, ?, ?)')
          .run(eventId, name, tier.description ?? null, price, capacity);
        continue;
      }
      const previous = existingTiers.find((row) => row.id === Number(tier.id));
      if (!previous || retained.has(previous.id)) throw badRequest('Invalid or duplicate tier');
      if (capacity < previous.sold) throw conflict('Capacity cannot be lower than tickets already sold');
      retained.add(previous.id);
      await tx.prepare('UPDATE event_tiers SET name=?, description=?, price=?, capacity=? WHERE id=?')
        .run(name, tier.description ?? null, price, capacity, previous.id);
    }
    for (const tier of existingTiers) {
      if (retained.has(tier.id)) continue;
      if (await tx.prepare('SELECT 1 FROM event_bookings WHERE tier_id = ?').get(tier.id)) throw conflict('A tier with booking history cannot be removed');
      await tx.prepare('DELETE FROM event_tiers WHERE id = ?').run(tier.id);
    }
    await tx.prepare('UPDATE events SET price_min = (SELECT MIN(price) FROM event_tiers WHERE event_id = ?) WHERE id = ?').run(eventId, eventId);
  }
  return { ...await tx.prepare('SELECT * FROM events WHERE id = ?').get(eventId), tiers: await tiersFor(tx, eventId) };
});

router.post('/events', async (req, res) => res.status(201).json({ event: await writeEvent(null, req.body) }));
router.patch('/events/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw badRequest('Invalid event id');
  res.json({ event: await writeEvent(id, req.body) });
});

export default router;
