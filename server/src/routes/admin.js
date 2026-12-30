import adminEvents from './adminEvents.js';
import { Router } from 'express';
import { db } from '../db.js';
import { requireAdmin } from '../middleware/auth.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { BOOKING_SELECT } from '../lib/booking.js';
import { MOVIE_SELECT, formatBooking, formatMovie } from '../lib/format.js';
import { slugify } from '../seed.js';
import { cleanString, requireFields, toInt } from '../lib/validate.js';
import { addDays, parseLocal, toLocalDate, toUtcDateTime } from '../lib/time.js';
import { formatLabel, techFactor } from '../lib/formats.js';
import { config } from '../config.js';
import { catalogueSyncStatus, refreshCatalogue } from '../lib/catalogueSync.js';

const router = Router();
router.use(requireAdmin);
router.use(adminEvents);

router.post('/checkin', async (req, res) => {
  const raw = String(req.body?.code ?? '').trim().toUpperCase();
  const code = raw.replace(/^CINEVERSE(?:-EVENT)?:([^:]+):.*$/, '$1');
  const movie = /^CV-?[A-Z0-9]{8}$/.test(code);
  if (!movie && !/^EV-[A-F0-9]{6}$/.test(code)) throw badRequest('Enter a valid booking code or scan a ticket');
  const table = movie ? 'bookings' : 'event_bookings';
  const ticket = await db.transaction(async (tx) => {
    const checked = await tx.prepare(`UPDATE ${table} SET checked_in_at = datetime('now')
      WHERE code = ? AND status = 'CONFIRMED' AND checked_in_at IS NULL
      RETURNING code, status, checked_in_at`).get(code);
    if (checked) return checked;
    const current = await tx.prepare(`SELECT status FROM ${table} WHERE code = ?`).get(code);
    if (!current) throw notFound('Ticket not found');
    if (current.status !== 'CONFIRMED') throw conflict('This ticket was cancelled');
    throw conflict('This ticket has already been checked in');
  });
  res.json({ ticket: { ...ticket, kind: movie ? 'movie' : 'event' } });
});

router.get('/stats', async (_req, res) => {
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const totals = await one(`
    SELECT COUNT(*) AS bookings, COALESCE(SUM(total), 0) AS revenue,
           COALESCE(SUM(json_array_length(seats)), 0) AS tickets
    FROM bookings WHERE status = 'CONFIRMED'`);
  const users = await one("SELECT COUNT(*) AS n, SUM(CASE WHEN plan = 'Premium' THEN 1 ELSE 0 END) AS premium FROM users");
  const cancelled = (await one("SELECT COUNT(*) AS n FROM bookings WHERE status = 'CANCELLED'")).n
    + (await one("SELECT COUNT(*) AS n FROM event_bookings WHERE status = 'CANCELLED'")).n;
  // Events & dining are a separate product line; report them next to the cinema numbers
  const events = await one(`
    SELECT COUNT(*) AS bookings, COALESCE(SUM(total), 0) AS revenue, COALESCE(SUM(quantity), 0) AS passes
    FROM event_bookings WHERE status = 'CONFIRMED'`);
  const byEvent = await db.prepare(`
    SELECT e.title, COUNT(b.id) AS bookings, COALESCE(SUM(b.total), 0) AS revenue
    FROM event_bookings b JOIN events e ON e.id = b.event_id
    WHERE b.status = 'CONFIRMED' GROUP BY e.id ORDER BY revenue DESC, e.id LIMIT 6`).all();

  const byMovie = await db.prepare(`
    SELECT m.title, COUNT(b.id) AS bookings, COALESCE(SUM(b.total), 0) AS revenue
    FROM bookings b JOIN shows s ON s.id = b.show_id JOIN movies m ON m.id = s.movie_id
    WHERE b.status = 'CONFIRMED' GROUP BY m.id ORDER BY revenue DESC, m.id LIMIT 6`).all();

  const byCity = await db.prepare(`
    SELECT c.name AS city, COUNT(b.id) AS bookings, COALESCE(SUM(b.total), 0) AS revenue
    FROM bookings b JOIN shows s ON s.id = b.show_id JOIN screens sc ON sc.id = s.screen_id
    JOIN theatres t ON t.id = sc.theatre_id JOIN cities c ON c.id = t.city_id
    WHERE b.status = 'CONFIRMED' GROUP BY c.id ORDER BY revenue DESC, c.id`).all();

  const daily = await db.prepare(`
    SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS bookings, SUM(total) AS revenue
    FROM bookings WHERE status = 'CONFIRMED' AND created_at >= ?
    GROUP BY substr(created_at, 1, 10) ORDER BY day`).all(toUtcDateTime(addDays(new Date(), -13)).slice(0, 10));

  res.json({
    totals: {
      ...totals, users: users.n, premiumUsers: users.premium ?? 0, cancelled,
      eventBookings: events.bookings, eventRevenue: events.revenue, eventPasses: events.passes,
      allRevenue: Math.round((totals.revenue + events.revenue) * 100) / 100,
    },
    byMovie, byCity, daily, byEvent,
  });
});

router.get('/bookings', async (req, res) => {
  const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit)) || 50, 1), 200);
  const rows = await db.prepare(`${BOOKING_SELECT} ORDER BY b.created_at DESC, b.id DESC LIMIT ?`).all(limit);
  res.json({ bookings: rows.map(formatBooking) });
});

/* ----------------------------- Movies ----------------------------- */

const asList = (v) => (Array.isArray(v) ? v : String(v || '').split(','))
  .map((s) => String(s).trim()).filter(Boolean).slice(0, 20);

function movieParams(body) {
  const duration = toInt(body.duration_min ?? body.durationMin ?? 120, 'duration');
  if (duration > 900) throw badRequest('Duration must be at most 900 minutes');
  return {
    title: cleanString(body.title, 120),
    genres: JSON.stringify(asList(body.genres)),
    languages: JSON.stringify(asList(body.languages)),
    duration_min: duration,
    certificate: ['U', 'UA', 'A', 'S'].includes(body.certificate) ? body.certificate : 'UA',
    release_date: cleanString(body.release_date, 10),
    description: cleanString(body.description, 2000),
    director: cleanString(body.director, 120),
    cast_list: JSON.stringify(asList(body.cast)),
    poster_url: cleanString(body.poster_url, 500),
    backdrop_url: cleanString(body.backdrop_url || body.poster_url, 500),
    trailer_url: cleanString(body.trailer_url, 500),
    status: ['now_showing', 'coming_soon', 'archived'].includes(body.status) ? body.status : 'now_showing',
    tagline: cleanString(body.tagline, 160),
    featured: body.featured === true || body.featured === 1 || body.featured === 'true' ? 1 : 0,
    has_3d: body.has_3d === true || body.has_3d === 1 || body.has_3d === 'true' ? 1 : 0,
  };
}

router.get('/movies', async (_req, res) => {
  res.json({ movies: (await db.prepare(`${MOVIE_SELECT} ORDER BY m.id DESC`).all()).map(formatMovie) });
});

router.post('/movies', async (req, res) => {
  requireFields(req.body, ['title', 'genres', 'languages']);
  const p = movieParams(req.body);
  p.slug = slugify(p.title);
  if (await db.prepare('SELECT 1 FROM movies WHERE slug = ?').get(p.slug)) throw conflict('A movie with this title already exists');
  const info = await db.prepare(`
    INSERT INTO movies (title, slug, genres, languages, duration_min, certificate, release_date, description, director,
                        cast_list, poster_url, backdrop_url, trailer_url, status, tagline, featured, has_3d)
    VALUES (@title, @slug, @genres, @languages, @duration_min, @certificate, @release_date, @description, @director,
            @cast_list, @poster_url, @backdrop_url, @trailer_url, @status, @tagline, @featured, @has_3d) RETURNING id`).get(p);
  res.status(201).json({ movie: formatMovie(await db.prepare(`${MOVIE_SELECT} WHERE m.id = ?`).get(info.id)) });
});

router.put('/movies/:id', async (req, res) => {
  const id = toInt(req.params.id, 'movie id');
  const existing = await db.prepare('SELECT * FROM movies WHERE id = ?').get(id);
  if (!existing) throw notFound('Movie not found');
  const merged = {
    ...existing,
    genres: JSON.parse(existing.genres),
    languages: JSON.parse(existing.languages),
    cast: JSON.parse(existing.cast_list),
    ...req.body,
  };
  // A new poster replaces the backdrop too, unless one was given explicitly
  if (req.body.poster_url !== undefined && req.body.backdrop_url === undefined) merged.backdrop_url = req.body.poster_url;
  const p = movieParams(merged);
  await db.prepare(`
    UPDATE movies SET title=@title, genres=@genres, languages=@languages, duration_min=@duration_min,
      certificate=@certificate, release_date=@release_date, description=@description, director=@director,
      cast_list=@cast_list, poster_url=@poster_url, backdrop_url=@backdrop_url, trailer_url=@trailer_url, status=@status,
      tagline=@tagline, featured=@featured, has_3d=@has_3d
    WHERE id=@id`).run({ ...p, id });
  res.json({ movie: formatMovie(await db.prepare(`${MOVIE_SELECT} WHERE m.id = ?`).get(id)) });
});

/* ----------------------------- Shows ----------------------------- */

router.get('/screens', async (_req, res) => {
  const screens = await db.prepare(`
    SELECT sc.id, sc.name, sc.format, t.name AS theatre_name, c.name AS city_name
    FROM screens sc JOIN theatres t ON t.id = sc.theatre_id JOIN cities c ON c.id = t.city_id
    ORDER BY c.id, t.name, sc.name`).all();
  res.json({ screens });
});

router.post('/shows', async (req, res) => {
  requireFields(req.body, ['movieId', 'screenId', 'startsAt', 'language']);
  const movie = await db.prepare('SELECT * FROM movies WHERE id = ?').get(toInt(req.body.movieId, 'movie'));
  const screen = await db.prepare('SELECT * FROM screens WHERE id = ?').get(toInt(req.body.screenId, 'screen'));
  if (!movie || !screen) throw notFound('Movie or screen not found');
  const startsAt = String(req.body.startsAt).slice(0, 16);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startsAt) || Number.isNaN(parseLocal(startsAt).getTime())) {
    throw badRequest('startsAt must look like 2026-01-31T18:30');
  }
  if (parseLocal(startsAt) < new Date()) throw badRequest('Show time must be in the future');

  // Make sure the new show doesn't overlap another one on the same screen (+20 min cleaning buffer)
  const start = parseLocal(startsAt).getTime();
  const end = start + (movie.duration_min + 20) * 60_000;
  const sameDay = await db.prepare(`
    SELECT s.starts_at, m.duration_min FROM shows s JOIN movies m ON m.id = s.movie_id
    WHERE s.screen_id = ? AND substr(s.starts_at, 1, 10) BETWEEN ? AND ?`)
    .all(screen.id, toLocalDate(addDays(parseLocal(startsAt), -1)), toLocalDate(addDays(parseLocal(startsAt), 1)));
  const clash = sameDay.find((s) => {
    const sStart = parseLocal(s.starts_at).getTime();
    const sEnd = sStart + (s.duration_min + 20) * 60_000;
    return start < sEnd && sStart < end;
  });
  if (clash) throw conflict(`This screen is busy then (show at ${clash.starts_at.replace('T', ' ')})`);

  const is3d = req.body.is3d === true || req.body.is3d === 'true';
  const base = Number(req.body.priceFactor) > 0 ? Number(req.body.priceFactor) : 1;
  const factor = Number((base * techFactor(screen.format, is3d)).toFixed(2));
  const info = await db.prepare(`INSERT INTO shows (movie_id, screen_id, starts_at, language, format, price_factor)
                           VALUES (?, ?, ?, ?, ?, ?) RETURNING id`)
    .get(movie.id, screen.id, startsAt, cleanString(req.body.language, 30), formatLabel(screen.format, is3d), factor);
  res.status(201).json({ show: await db.prepare('SELECT * FROM shows WHERE id = ?').get(info.id) });
});

router.delete('/shows/:id', async (req, res) => {
  const id = toInt(req.params.id, 'show id');
  await db.transaction(async (tx) => {
    await tx.lock('seats', id); // nobody can hold or buy a seat while we check
    // Cancelled bookings count too: people still see them in their history
    if (await tx.prepare('SELECT 1 FROM bookings WHERE show_id = ?').get(id)) throw conflict('Cannot delete a show that already has bookings');
    const info = await tx.prepare('DELETE FROM shows WHERE id = ?').run(id);
    if (!info.changes) throw notFound('Show not found');
  });
  res.json({ ok: true });
});

/* ----------------------------- Coupons ----------------------------- */

router.get('/coupons', async (_req, res) => {
  res.json({ coupons: await db.prepare('SELECT * FROM coupons ORDER BY code').all() });
});

router.post('/coupons', async (req, res) => {
  requireFields(req.body, ['code', 'description', 'type', 'value']);
  const type = String(req.body.type).toUpperCase();
  if (!['PERCENT', 'FLAT'].includes(type)) throw badRequest('type must be PERCENT or FLAT');
  const value = Number(req.body.value);
  if (!(value > 0) || (type === 'PERCENT' && value > 100)) throw badRequest('Invalid value');
  const code = cleanString(req.body.code, 20).toUpperCase();
  if (!/^[A-Z0-9]{3,20}$/.test(code)) throw badRequest('Code must be 3-20 letters/numbers');
  if (await db.prepare('SELECT 1 FROM coupons WHERE lower(code) = lower(?)').get(code)) throw conflict('Coupon already exists');
  await db.prepare(`INSERT INTO coupons (code, description, type, value, max_discount, min_amount) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(code, cleanString(req.body.description, 200), type, value,
      req.body.max_discount ? Number(req.body.max_discount) : null, Number(req.body.min_amount) || 0);
  res.status(201).json({ coupon: await db.prepare('SELECT * FROM coupons WHERE lower(code) = lower(?)').get(code) });
});

router.patch('/coupons/:code', async (req, res) => {
  const info = await db.prepare('UPDATE coupons SET active = ? WHERE lower(code) = lower(?)').run(req.body.active ? 1 : 0, req.params.code);
  if (!info.changes) throw notFound('Coupon not found');
  res.json({ coupon: await db.prepare('SELECT * FROM coupons WHERE lower(code) = lower(?)').get(req.params.code) });
});

/* ----------------------------- Live TMDB Sync ----------------------------- */

router.get('/tmdb-status', async (_req, res) => {
  res.json(await catalogueSyncStatus(db));
});

router.post('/sync-tmdb', async (req, res) => {
  const apiKey = cleanString(req.body?.apiKey || config.tmdbApiKey, 120);
  const region = cleanString(req.body?.region || 'IN', 5).toUpperCase() || 'IN';
  const limit = Math.min(20, Math.max(1, Number(req.body?.limit) || 10));
  const result = await refreshCatalogue(db, { apiKey, region, limit });
  res.json({ ok: true, ...result });
});

export default router;
