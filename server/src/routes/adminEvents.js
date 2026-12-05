import { Router } from 'express';
import { db } from '../db.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { parseLocal } from '../lib/time.js';
import { slugify } from '../seed.js';

const router = Router();
const types = ['concert', 'comedy', 'sports', 'play', 'dining', 'activity'];
const statuses = ['upcoming', 'sold_out', 'archived'];

function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw badRequest(`${label} is required`);
  return value.trim();
}

function venue(id) {
  const row = db.prepare('SELECT * FROM venues WHERE id = ?').get(Number(id));
  if (!row) throw notFound('Venue not found');
  return row;
}

router.get('/venues', (_req, res) => {
  res.json({
    cities: db.prepare('SELECT id, name FROM cities ORDER BY name').all(),
    venues: db.prepare('SELECT * FROM venues ORDER BY name').all(),
  });
});

function writeVenue(req, res) {
  const existing = req.params.id ? venue(req.params.id) : null;
  const input = { ...existing, ...req.body };
  const city = Number(input.city_id);
  if (!db.prepare('SELECT 1 FROM cities WHERE id = ?').get(city)) throw badRequest('Choose a city');
  if (existing && city !== existing.city_id && db.prepare('SELECT 1 FROM events WHERE venue_id = ?').get(existing.id)) {
    throw conflict('A venue with events cannot change city');
  }
  const values = [city, text(input.name, 'Venue name'), input.area ?? null, input.address ?? null, input.category || 'arena'];
  const id = existing?.id ?? db.prepare('INSERT INTO venues (city_id, name, area, address, category) VALUES (?, ?, ?, ?, ?)').run(...values).lastInsertRowid;
  if (existing) db.prepare('UPDATE venues SET city_id = ?, name = ?, area = ?, address = ?, category = ? WHERE id = ?').run(...values, id);
  res.status(existing ? 200 : 201).json({ venue: venue(id) });
}

router.post('/venues', writeVenue);
router.patch('/venues/:id', writeVenue);

function tiersFor(id) {
  return db.prepare('SELECT * FROM event_tiers WHERE event_id = ? ORDER BY id').all(id);
}

router.get('/events', (_req, res) => {
  const events = db.prepare('SELECT * FROM events ORDER BY starts_at DESC').all();
  res.json({ events: events.map((event) => ({ ...event, tiers: tiersFor(event.id) })) });
});

const writeEvent = db.transaction((id, body) => {
  const existing = id ? db.prepare('SELECT * FROM events WHERE id = ?').get(id) : null;
  if (id && !existing) throw notFound('Event not found');
  const input = { duration_min: 120, age_limit: 'All ages', status: 'upcoming', ...existing, ...body };
  const location = venue(input.venue_id);
  const title = text(input.title, 'Title');
  const category = text(input.category, 'Category');
  if (!types.includes(input.type) || !statuses.includes(input.status)) throw badRequest('Choose a valid event type and status');
  const starts = text(input.starts_at, 'Start time');
  if (starts.length !== 16 || Number.isNaN(parseLocal(starts).getTime())) throw badRequest('Enter a valid start time (IST)');
  const duration = Number(input.duration_min);
  if (!Number.isInteger(duration) || duration < 1) throw badRequest('Enter a positive duration');
  if (existing && (existing.starts_at !== starts || existing.venue_id !== location.id)
      && db.prepare("SELECT 1 FROM event_bookings WHERE event_id = ? AND status = 'CONFIRMED'").get(id)) {
    throw conflict('An event with confirmed bookings cannot change its time or venue');
  }
  const values = [title, input.type, category, location.city_id, location.id, starts, duration, input.age_limit,
    input.artist_or_host ?? null, input.description ?? null, input.poster_url || null, input.status, input.featured ? 1 : 0];
  const slug = existing?.slug || slugify(title);
  if (!existing && (!slug || db.prepare('SELECT 1 FROM events WHERE slug = ?').get(slug))) throw conflict('Choose a unique event title');
  const eventId = id || db.prepare(`INSERT INTO events
    (title, type, category, city_id, venue_id, starts_at, duration_min, age_limit, artist_or_host, description, poster_url, status, featured, slug)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...values, slug).lastInsertRowid;
  if (existing) db.prepare(`UPDATE events SET title=?, type=?, category=?, city_id=?, venue_id=?, starts_at=?, duration_min=?,
    age_limit=?, artist_or_host=?, description=?, poster_url=?, status=?, featured=? WHERE id=?`).run(...values, eventId);

  if (body.tiers !== undefined || !existing) {
    if (!Array.isArray(body.tiers) || !body.tiers.length) throw badRequest('Add at least one ticket tier');
    const existingTiers = tiersFor(eventId);
    const retained = new Set();
    for (const tier of body.tiers) {
      const name = text(tier?.name, 'Tier name');
      const price = Number(tier.price);
      const capacity = Number(tier.capacity);
      if (tier.price === '' || !Number.isFinite(price) || price < 0 || !Number.isInteger(capacity) || capacity < 0) {
        throw badRequest('Price and capacity must be non-negative');
      }
      if (tier.id == null) {
        db.prepare('INSERT INTO event_tiers (event_id, name, description, price, capacity) VALUES (?, ?, ?, ?, ?)')
          .run(eventId, name, tier.description ?? null, price, capacity);
        continue;
      }
      const previous = existingTiers.find((row) => row.id === Number(tier.id));
      if (!previous || retained.has(previous.id)) throw badRequest('Invalid or duplicate tier');
      if (capacity < previous.sold) throw conflict('Capacity cannot be lower than tickets already sold');
      retained.add(previous.id);
      db.prepare('UPDATE event_tiers SET name=?, description=?, price=?, capacity=? WHERE id=?')
        .run(name, tier.description ?? null, price, capacity, previous.id);
    }
    for (const tier of existingTiers) {
      if (retained.has(tier.id)) continue;
      if (db.prepare('SELECT 1 FROM event_bookings WHERE tier_id = ?').get(tier.id)) throw conflict('A tier with booking history cannot be removed');
      db.prepare('DELETE FROM event_tiers WHERE id = ?').run(tier.id);
    }
    db.prepare('UPDATE events SET price_min = (SELECT MIN(price) FROM event_tiers WHERE event_id = ?) WHERE id = ?').run(eventId, eventId);
  }
  return { ...db.prepare('SELECT * FROM events WHERE id = ?').get(eventId), tiers: tiersFor(eventId) };
});

router.post('/events', (req, res) => res.status(201).json({ event: writeEvent.immediate(null, req.body) }));
router.patch('/events/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw badRequest('Invalid event id');
  res.json({ event: writeEvent.immediate(id, req.body) });
});

export default router;
