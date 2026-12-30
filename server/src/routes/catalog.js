import { Router } from 'express';
import { db } from '../db.js';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import { badRequest, notFound } from '../lib/errors.js';
import { MOVIE_SELECT, formatMovie, formatTheatre } from '../lib/format.js';
import { isValidDate, toLocalDate, toLocalDateTime } from '../lib/time.js';
import { cleanString, toId } from '../lib/validate.js';
import { couponDiscount, findCoupon } from '../lib/pricing.js';
import { TECH, describeFormat, sortFormats, sortTech, techName } from '../lib/formats.js';

const router = Router();

/* ----------------------------- Cities ----------------------------- */

router.get('/cities', async (_req, res) => {
  const cities = await db
    .prepare(`SELECT c.*, COUNT(t.id) AS theatres FROM cities c
              LEFT JOIN theatres t ON t.city_id = c.id GROUP BY c.id ORDER BY c.id`)
    .all();
  res.json({ cities });
});

async function cityBySlug(slug) {
  if (!slug) return null;
  const city = await db.prepare('SELECT * FROM cities WHERE slug = ? OR id = ?').get(String(slug), toId(slug));
  if (!city) throw notFound('Unknown city');
  return city;
}

/* ----------------------------- Movies ----------------------------- */

router.get('/movies', async (req, res) => {
  const { status = 'now_showing', source, genre, language, q, city, sort = 'popular' } = req.query;
  const where = [];
  const params = {};
  if (source === 'live') where.push("m.tmdb_region = 'IN' AND m.tmdb_current = 1");
  if (source === 'demo') where.push('m.tmdb_id IS NULL');

  if (status !== 'all') {
    where.push('m.status = @status');
    params.status = status;
  } else {
    where.push("m.status != 'archived'");
  }
  if (genre) {
    where.push('EXISTS (SELECT 1 FROM json_each(m.genres) WHERE value = @genre)');
    params.genre = genre;
  }
  if (language) {
    where.push('EXISTS (SELECT 1 FROM json_each(m.languages) WHERE value = @language)');
    params.language = language;
  }
  if (q) {
    where.push('(m.title LIKE @q OR m.cast_list LIKE @q OR m.director LIKE @q)');
    params.q = `%${String(q).slice(0, 50)}%`;
  }
  if (city && status === 'now_showing') {
    const c = await cityBySlug(city);
    where.push(`(m.tmdb_region = 'IN' OR EXISTS (SELECT 1 FROM shows s JOIN screens sc ON sc.id = s.screen_id JOIN theatres t ON t.id = sc.theatre_id
                        WHERE s.movie_id = m.id AND t.city_id = @cityId AND s.starts_at >= @now))`);
    params.cityId = c.id;
    params.now = toLocalDateTime();
  }

  const order = {
    popular: "m.featured DESC, COALESCE(m.tmdb_region = 'IN', FALSE) DESC, votes DESC, rating DESC NULLS LAST, m.id ASC",
    rating: 'rating DESC NULLS LAST, votes DESC, m.id',
    newest: 'm.release_date DESC NULLS LAST, m.id',
    title: 'lower(m.title) ASC',
  }[sort] || 'm.id ASC';

  const rows = await db.prepare(`${MOVIE_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order}`).all(params);
  res.json({ movies: rows.map(formatMovie) });
});

router.get('/movies/filters', async (_req, res) => {
  const genres = (await db.prepare("SELECT DISTINCT value FROM movies, json_each(movies.genres) WHERE status != 'archived' ORDER BY value").all()).map((r) => r.value);
  const languages = (await db.prepare("SELECT DISTINCT value FROM movies, json_each(movies.languages) WHERE status != 'archived' ORDER BY value").all()).map((r) => r.value);
  res.json({ genres, languages });
});

async function getMovie(idOrSlug) {
  const row = await db.prepare(`${MOVIE_SELECT} WHERE m.id = ? OR m.slug = ?`).get(toId(idOrSlug), String(idOrSlug));
  if (!row) throw notFound('Movie not found');
  return formatMovie(row);
}

/** Every format a film is playing in right now (optionally only in one city). */
async function movieFormats(movieId, cityId = null) {
  const rows = await db.prepare(`
    SELECT DISTINCT s.format FROM shows s
    JOIN screens sc ON sc.id = s.screen_id JOIN theatres t ON t.id = sc.theatre_id
    WHERE s.movie_id = @movieId AND s.starts_at >= @now AND (CAST(@cityId AS BIGINT) IS NULL OR t.city_id = @cityId)`)
    .all({ movieId, now: toLocalDateTime(), cityId });
  return sortFormats(rows.map((r) => r.format)).map((f) => ({ name: f, about: describeFormat(f) }));
}

router.get('/formats', async (_req, res) => {
  res.json({
    formats: Object.values(TECH).flatMap((t) => [t.flat, t.stereo]).map((f) => ({ name: f, about: describeFormat(f) })),
  });
});

router.get('/movies/:id', async (req, res) => {
  const movie = await getMovie(req.params.id);
  const city = req.query.city ? await cityBySlug(req.query.city) : null;
  res.json({ movie: { ...movie, formats: await movieFormats(movie.id, city?.id ?? null) } });
});

/**
 * The next show worth jumping straight into (used by "Pick seats in 3D" on the home page).
 * Prefers the biggest experience on offer: IMAX 3D first, then other premium formats, then the earliest show.
 */
router.get('/movies/:id/next-show', async (req, res) => {
  const movie = await getMovie(req.params.id);
  const city = await cityBySlug(req.query.city || 'mumbai');
  const show = await db.prepare(`
    SELECT s.id, s.starts_at, s.format, s.language, t.name AS theatre_name
    FROM shows s JOIN screens sc ON sc.id = s.screen_id JOIN theatres t ON t.id = sc.theatre_id
    WHERE s.movie_id = ? AND t.city_id = ? AND s.starts_at >= ?
    ORDER BY (s.format = 'IMAX 3D') DESC, (s.format LIKE 'IMAX%') DESC, (sc.format != 'Standard') DESC, s.starts_at, s.id
    LIMIT 1`).get(movie.id, city.id, toLocalDateTime(new Date(Date.now() + 30 * 60_000)));
  if (!show) throw notFound(`No upcoming shows for this film in ${city.name}`);
  res.json({ show });
});

/** Showtimes for a movie in a city on a date, grouped by theatre. */
router.get('/movies/:id/shows', async (req, res) => {
  const movie = await getMovie(req.params.id);
  const city = await cityBySlug(req.query.city || 'mumbai');
  const date = req.query.date || toLocalDate();
  if (!isValidDate(date)) throw badRequest('Invalid date');

  const now = toLocalDateTime();
  const params = { movieId: movie.id, cityId: city.id, from: `${date}T00:00`, to: `${date}T23:59`, now };
  let sql = `
    SELECT s.id, s.starts_at, s.language, s.format, s.price_factor,
           sc.name AS screen_name, sc.layout, t.id AS theatre_id, t.name AS theatre_name, t.brand, t.address, t.amenities,
           (SELECT COUNT(*) FROM booked_seats b WHERE b.show_id = s.id) AS booked
    FROM shows s
    JOIN screens sc ON sc.id = s.screen_id
    JOIN theatres t ON t.id = sc.theatre_id
    WHERE s.movie_id = @movieId AND t.city_id = @cityId
      AND s.starts_at BETWEEN @from AND @to AND s.starts_at >= @now`;
  if (req.query.language) { sql += ' AND s.language = @language'; params.language = req.query.language; }
  if (req.query.format) { sql += ' AND s.format = @format'; params.format = req.query.format; }
  sql += ' ORDER BY t.name, s.starts_at, s.id';

  const theatres = new Map();
  for (const r of await db.prepare(sql).all(params)) {
    if (!theatres.has(r.theatre_id)) {
      theatres.set(r.theatre_id, {
        id: r.theatre_id, name: r.theatre_name, brand: r.brand, address: r.address,
        amenities: JSON.parse(r.amenities), shows: [],
      });
    }
    const layout = JSON.parse(r.layout);
    const capacity = layout.categories.reduce((n, c) => n + c.rows.length * c.cols, 0);
    const prices = layout.categories.map((c) => Math.round((c.price * r.price_factor) / 10) * 10);
    theatres.get(r.theatre_id).shows.push({
      id: r.id, startsAt: r.starts_at, language: r.language, format: r.format, screen: r.screen_name,
      minPrice: Math.min(...prices), maxPrice: Math.max(...prices),
      occupancy: Number((r.booked / capacity).toFixed(2)),
    });
  }

  // Which dates/languages/formats exist at all (for the date strip and filter chips)
  const meta = await db.prepare(`
    SELECT DISTINCT substr(s.starts_at, 1, 10) AS date, s.language, s.format FROM shows s
    JOIN screens sc ON sc.id = s.screen_id JOIN theatres t ON t.id = sc.theatre_id
    WHERE s.movie_id = ? AND t.city_id = ? AND s.starts_at >= ? ORDER BY date, s.language, s.format`).all(movie.id, city.id, now);

  res.json({
    movie,
    city,
    date,
    dates: [...new Set(meta.map((m) => m.date))],
    languages: [...new Set(meta.map((m) => m.language))],
    formats: sortFormats([...new Set(meta.map((m) => m.format))]),
    theatres: [...theatres.values()],
  });
});

/* ----------------------------- Reviews ----------------------------- */

router.get('/movies/:id/reviews', optionalAuth, async (req, res) => {
  const movie = await getMovie(req.params.id);
  const reviews = await db.prepare(`
    SELECT r.id, r.rating, r.comment, r.created_at, r.user_id, u.name AS user_name,
      EXISTS (
        SELECT 1 FROM bookings b JOIN shows s ON s.id = b.show_id
        WHERE b.user_id = r.user_id AND b.status = 'CONFIRMED' AND s.movie_id = r.movie_id
      ) AS verified
    FROM reviews r JOIN users u ON u.id = r.user_id
    WHERE r.movie_id = ? ORDER BY r.created_at DESC, r.id DESC LIMIT 50`).all(movie.id);
  for (const review of reviews) review.verified = Boolean(review.verified);
  const mine = req.user ? reviews.find((r) => r.user_id === req.user.id) ?? null : null;
  res.json({ reviews, mine });
});

router.post('/movies/:id/reviews', requireAuth, async (req, res) => {
  const movie = await getMovie(req.params.id);
  const rating = Number(req.body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 10) throw badRequest('Rating must be between 1 and 10');
  const comment = cleanString(req.body.comment, 1000);
  await db.prepare(`
    INSERT INTO reviews (movie_id, user_id, rating, comment) VALUES (?, ?, ?, ?)
    ON CONFLICT (movie_id, user_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment,
      created_at = datetime('now')`).run(movie.id, req.user.id, rating, comment);
  res.status(201).json({ movie: await getMovie(movie.id) });
});

/* ----------------------------- Theatres ----------------------------- */

router.get('/theatres', async (req, res) => {
  const city = await cityBySlug(req.query.city || 'mumbai');
  const theatres = (await db.prepare(`
    SELECT t.*, (SELECT GROUP_CONCAT(DISTINCT format) FROM screens WHERE theatre_id = t.id) AS formats
    FROM theatres t WHERE t.city_id = ? ORDER BY t.name`).all(city.id)).map((t) => ({
      ...formatTheatre(t),
      // screen technologies -> the names people know them by
      formats: sortTech([...new Set(t.formats ? t.formats.split(',') : [])]).map(techName),
    }));
  res.json({ city, theatres });
});

router.get('/theatres/:id', async (req, res) => {
  const theatre = await db.prepare('SELECT t.*, c.name AS city_name, c.slug AS city_slug FROM theatres t JOIN cities c ON c.id = t.city_id WHERE t.id = ?').get(toId(req.params.id));
  if (!theatre) throw notFound('Theatre not found');
  const date = req.query.date || toLocalDate();
  if (!isValidDate(date)) throw badRequest('Invalid date');

  const rows = await db.prepare(`
    SELECT s.id, s.starts_at, s.language, s.format, sc.name AS screen, m.id AS movie_id
    FROM shows s JOIN screens sc ON sc.id = s.screen_id JOIN movies m ON m.id = s.movie_id
    WHERE sc.theatre_id = ? AND s.starts_at BETWEEN ? AND ? AND s.starts_at >= ?
    ORDER BY m.title, s.starts_at, s.id`).all(theatre.id, `${date}T00:00`, `${date}T23:59`, toLocalDateTime());

  const movies = new Map();
  for (const r of rows) {
    if (!movies.has(r.movie_id)) movies.set(r.movie_id, { movie: await getMovie(r.movie_id), shows: [] });
    movies.get(r.movie_id).shows.push({ id: r.id, startsAt: r.starts_at, language: r.language, format: r.format, screen: r.screen });
  }
  res.json({ theatre: formatTheatre(theatre), date, movies: [...movies.values()] });
});

/* ----------------------------- Food & offers ----------------------------- */

router.get('/food', async (_req, res) => {
  res.json({ items: await db.prepare('SELECT * FROM food_items ORDER BY category, price, id').all() });
});

router.get('/offers', async (_req, res) => {
  res.json({ coupons: await db.prepare('SELECT code, description, type, value, max_discount, min_amount FROM coupons WHERE active = 1 ORDER BY min_amount, code').all() });
});

router.post('/offers/validate', async (req, res) => {
  const coupon = await findCoupon(db, req.body.code);
  if (!coupon?.active) throw badRequest('Invalid or expired coupon code');
  const amount = Number(req.body.amount) || 0;
  res.json({ code: coupon.code, description: coupon.description, discount: couponDiscount(coupon, amount) });
});

export default router;
