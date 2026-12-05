import { Router } from 'express';
import { db } from '../db.js';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import { badRequest, notFound } from '../lib/errors.js';
import { MOVIE_SELECT, formatMovie } from '../lib/format.js';
import { toLocalDateTime } from '../lib/time.js';
import { toInt } from '../lib/validate.js';

// Discovery features: one search box for everything, "Top 10 in your city", and saved ("Interested") items.
const router = Router();

function cityFrom(slug) {
  if (!slug) return null;
  return db.prepare('SELECT * FROM cities WHERE slug = ? OR id = ?').get(String(slug), Number(slug) || -1) || null;
}

const EVENT_CARD = `
  SELECT e.id, e.slug, e.title, e.type, e.category, e.starts_at, e.poster_url, e.price_min, e.artist_or_host,
         v.name AS venue_name, v.area AS venue_area, c.name AS city_name
  FROM events e JOIN venues v ON v.id = e.venue_id JOIN cities c ON c.id = e.city_id`;

/** GET /api/search?q=&city= — movies, events, cinemas and people in one go (for the search palette). */
router.get('/search', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 60);
  if (q.length < 2) return res.json({ q, movies: [], events: [], cinemas: [], people: [] });
  const like = `%${q}%`;
  const city = cityFrom(req.query.city);
  const now = toLocalDateTime();

  const movies = db.prepare(`${MOVIE_SELECT}
    WHERE m.status != 'archived' AND (m.title LIKE @like OR m.cast_list LIKE @like OR m.director LIKE @like OR m.genres LIKE @like)
    ORDER BY (m.title LIKE @starts) DESC, m.featured DESC, votes DESC LIMIT 6`)
    .all({ like, starts: `${q}%` }).map(formatMovie);

  const events = db.prepare(`${EVENT_CARD}
    WHERE e.status != 'archived' AND e.starts_at >= @now AND (@city IS NULL OR e.city_id = @city)
      AND (e.title LIKE @like OR e.artist_or_host LIKE @like OR e.category LIKE @like OR v.name LIKE @like)
    ORDER BY e.featured DESC, e.starts_at LIMIT 6`).all({ like, now, city: city?.id ?? null });

  const cinemas = db.prepare(`
    SELECT t.id, t.name, t.brand, t.address, c.name AS city_name FROM theatres t JOIN cities c ON c.id = t.city_id
    WHERE (t.name LIKE @like OR t.address LIKE @like) AND (@city IS NULL OR t.city_id = @city)
    ORDER BY t.name LIMIT 5`).all({ like, city: city?.id ?? null });

  // People: cast and directors whose name matches, with the films they are in
  const people = new Map();
  const lower = q.toLowerCase();
  for (const m of db.prepare(`SELECT id, slug, title, cast_list, director FROM movies WHERE status != 'archived' AND (cast_list LIKE ? OR director LIKE ?)`).all(like, like)) {
    const names = [...JSON.parse(m.cast_list || '[]'), ...(m.director ? [m.director] : [])];
    for (const n of names) {
      if (!n.toLowerCase().includes(lower)) continue;
      if (!people.has(n)) people.set(n, { name: n, movies: [] });
      people.get(n).movies.push({ slug: m.slug, title: m.title });
    }
  }

  res.json({ q, movies, events, cinemas, people: [...people.values()].slice(0, 4) });
});

/**
 * GET /api/trending?city= — "Top 10 in <city>": films ranked by tickets booked in the city over
 * the last two weeks, then by rating. Falls back to the catalogue order so the list is never empty.
 */
router.get('/trending', (req, res) => {
  const city = cityFrom(req.query.city || 'mumbai');
  if (!city) throw notFound('Unknown city');
  const rows = db.prepare(`
    ${MOVIE_SELECT}
    LEFT JOIN (
      SELECT s.movie_id, SUM(json_array_length(b.seats)) AS tickets
      FROM bookings b JOIN shows s ON s.id = b.show_id JOIN screens sc ON sc.id = s.screen_id JOIN theatres t ON t.id = sc.theatre_id
      WHERE b.status = 'CONFIRMED' AND t.city_id = @city AND b.created_at >= datetime('now', '-14 days')
      GROUP BY s.movie_id
    ) sold ON sold.movie_id = m.id
    WHERE m.status = 'now_showing' AND EXISTS (
      SELECT 1 FROM shows s JOIN screens sc ON sc.id = s.screen_id JOIN theatres t ON t.id = sc.theatre_id
      WHERE s.movie_id = m.id AND t.city_id = @city AND s.starts_at >= @now)
    ORDER BY m.featured DESC, COALESCE(sold.tickets, 0) DESC, rating DESC NULLS LAST, votes DESC
    LIMIT 10`).all({ city: city.id, now: toLocalDateTime() });
  res.json({ city, movies: rows.map(formatMovie) });
});

/* ----------------------------- Saved / Interested ----------------------------- */

function parseKind(kind) {
  if (kind !== 'movie' && kind !== 'event') throw badRequest('kind must be "movie" or "event"');
  return kind;
}

router.get(['/saved', '/users/wishlist'], requireAuth, (req, res) => {
  const ids = db.prepare('SELECT kind, item_id FROM saved_items WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  const movieIds = ids.filter((r) => r.kind === 'movie').map((r) => r.item_id);
  const eventIds = ids.filter((r) => r.kind === 'event').map((r) => r.item_id);
  const inList = (list) => (list.length ? list.map(() => '?').join(',') : 'NULL');
  const movies = db.prepare(`${MOVIE_SELECT} WHERE m.id IN (${inList(movieIds)})`).all(...movieIds).map(formatMovie);
  const events = db.prepare(`${EVENT_CARD} WHERE e.id IN (${inList(eventIds)})`).all(...eventIds);
  // keep the "most recently saved first" order
  const order = (list, kind) => list.sort((a, b) => ids.findIndex((r) => r.kind === kind && r.item_id === a.id) - ids.findIndex((r) => r.kind === kind && r.item_id === b.id));
  res.json({ movies: order(movies, 'movie'), events: order(events, 'event'), keys: ids.map((r) => `${r.kind}:${r.item_id}`) });
});

router.post(['/saved', '/users/wishlist'], requireAuth, (req, res) => {
  const kind = parseKind(req.body?.kind ?? req.body?.item_type);
  const id = toInt(req.body?.id ?? req.body?.item_id, 'id');
  const table = kind === 'movie' ? 'movies' : 'events';
  if (!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id)) throw notFound(`That ${kind} does not exist`);
  db.prepare('INSERT OR IGNORE INTO saved_items (user_id, kind, item_id) VALUES (?, ?, ?)').run(req.user.id, kind, id);
  res.status(201).json({ saved: true });
});

router.delete(['/saved/:kind/:id', '/users/wishlist/:kind/:id', '/users/wishlist'], requireAuth, (req, res) => {
  const kind = parseKind(req.params.kind ?? req.body?.kind ?? req.body?.item_type);
  db.prepare('DELETE FROM saved_items WHERE user_id = ? AND kind = ? AND item_id = ?').run(req.user.id, kind, toInt(req.params.id ?? req.body?.id ?? req.body?.item_id, 'id'));
  res.json({ saved: false });
});

/** How many people saved a film or event (shown as "1.2K interested"). */
router.get('/saved/count/:kind/:id', optionalAuth, (req, res) => {
  const kind = parseKind(req.params.kind);
  const id = toInt(req.params.id, 'id');
  const n = db.prepare('SELECT COUNT(*) AS n FROM saved_items WHERE kind = ? AND item_id = ?').get(kind, id).n;
  const mine = req.user ? Boolean(db.prepare('SELECT 1 FROM saved_items WHERE user_id = ? AND kind = ? AND item_id = ?').get(req.user.id, kind, id)) : false;
  res.json({ count: n, saved: mine });
});

export default router;
