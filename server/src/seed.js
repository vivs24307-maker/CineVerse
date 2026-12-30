import bcrypt from 'bcryptjs';
import { pathToFileURL } from 'node:url';
import * as data from './seedData.js';
import * as eventsData from './seedEventsData.js';
import { config } from './config.js';
import { getMeta, setMeta } from './db.js';
import { ensureShows, PROGRAMME_VERSION, clearUnsoldFutureShows } from './lib/shows.js';
import { addDays, parseLocal, toLocalDate, toLocalDateTime } from './lib/time.js';
import { normaliseTech } from './lib/formats.js';

export const slugify = (s) =>
  s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_-]+/g, '-');

const TABLES = ['event_bookings', 'event_tiers', 'events', 'venues', 'booked_seats', 'bookings', 'seat_holds', 'reviews', 'shows', 'screens', 'theatres', 'movies', 'users', 'cities', 'coupons', 'food_items'];

export function seed(db, { reset = false, demoAccounts = !config.isProd } = {}) {
  if (reset) {
    db.transaction(() => {
      for (const t of TABLES) db.prepare(`DELETE FROM ${t}`).run();
      db.prepare("DELETE FROM sqlite_sequence").run();
    })();
  }

  const alreadySeeded = db.prepare('SELECT COUNT(*) AS n FROM cities').get().n > 0;
  if (alreadySeeded) {
    syncCatalogue(db);
    return false;
  }

  db.transaction(() => {
    const cityIds = {};
    const insCity = db.prepare('INSERT INTO cities (name, slug, state) VALUES (?, ?, ?)');
    for (const c of data.cities) cityIds[c.slug] = insCity.run(c.name, c.slug, c.state).lastInsertRowid;

    const insTheatre = db.prepare('INSERT INTO theatres (city_id, name, brand, address, amenities) VALUES (?, ?, ?, ?, ?)');
    const insScreen = db.prepare('INSERT INTO screens (theatre_id, name, format, layout) VALUES (?, ?, ?, ?)');
    for (const t of data.theatres) {
      const tid = insTheatre.run(cityIds[t.city], t.name, t.brand, t.address, JSON.stringify(t.amenities)).lastInsertRowid;
      for (const s of t.screens) insScreen.run(tid, s.name, s.format, JSON.stringify(s.layout));
    }

    const findMovie = db.prepare('SELECT id FROM movies WHERE slug = ?');
    const movieIds = data.movies.map((movie) => {
      const slug = slugify(movie.title);
      if (!findMovie.get(slug)) insertMovie(db, movie);
      return findMovie.get(slug).id;
    });

    const insFood = db.prepare('INSERT INTO food_items (name, category, price, emoji, veg) VALUES (?, ?, ?, ?, ?)');
    for (const f of data.foodItems) insFood.run(f.name, f.category, f.price, f.emoji, f.veg ?? 1);

    const insCoupon = db.prepare(`INSERT INTO coupons (code, description, type, value, max_discount, min_amount)
                                  VALUES (@code, @description, @type, @value, @max_discount, @min_amount)`);
    for (const c of data.coupons) insCoupon.run(c);

    // The demo logins have well-known passwords, so they are never created in production.
    if (demoAccounts) {
      const insUser = db.prepare(`INSERT INTO users (name, email, password_hash, role, plan, city_id)
                                  VALUES (?, ?, ?, ?, ?, ?)`);
      const userIds = {};
      for (const u of data.users) {
        userIds[u.email] = insUser.run(u.name, u.email, bcrypt.hashSync(u.password, 10), u.role, u.plan, cityIds.mumbai).lastInsertRowid;
      }

      // A few starter reviews (by the demo user) so ratings aren't empty on a fresh install
      const demoId = userIds['demo@cineverse.com'];
      const insReview = db.prepare('INSERT INTO reviews (movie_id, user_id, rating, comment) VALUES (?, ?, ?, ?)');
      const starters = [
        [1, 9, 'Gripping from start to end. Ranveer is in top form!'],
        [12, 9, 'Watch it in IMAX. The sound design is unreal.'],
        [18, 10, 'Still gives me goosebumps every single time.'],
        [10, 9, 'Restart. Such an inspiring story.'],
        [5, 8, 'Funny and scary at the same time.'],
      ];
      for (const [movieNumber, rating, comment] of starters) {
        insReview.run(movieIds[movieNumber - 1], demoId, rating, comment);
      }
    }
  })();

  setMeta(db, 'programme_version', PROGRAMME_VERSION);
  ensureShows(db);
  ensureEventsSeeded(db);
  return true;
}

function insertMovie(db, m) {
  db.prepare(`
    INSERT INTO movies (title, slug, genres, languages, duration_min, certificate, release_date, description,
                        director, cast_list, poster_url, backdrop_url, status, tagline, featured, has_3d)
    VALUES (@title, @slug, @genres, @languages, @duration_min, @certificate, @release_date, @description,
            @director, @cast_list, @poster_url, @backdrop_url, @status, @tagline, @featured, @has_3d)`).run({
    title: m.title,
    slug: slugify(m.title),
    genres: JSON.stringify(m.genres),
    languages: JSON.stringify(m.languages),
    duration_min: m.duration_min,
    certificate: m.certificate,
    release_date: m.release_date,
    description: m.description,
    director: m.director,
    cast_list: JSON.stringify(m.cast),
    poster_url: m.poster_url,
    backdrop_url: m.backdrop_url ?? m.poster_url,
    status: m.status ?? 'now_showing',
    tagline: m.tagline ?? null,
    featured: m.featured ? 1 : 0,
    has_3d: m.has_3d ? 1 : 0,
  });
}

/**
 * Brings a database that was seeded by an older version up to date WITHOUT wiping it:
 * adds new films and screens from seedData, and re-plans future shows when the programme rules change.
 * Users, bookings, reviews and anything edited in the admin dashboard are left alone.
 */
export function syncCatalogue(db) {
  db.transaction(() => {
    const known = new Set(db.prepare('SELECT slug FROM movies').all().map((r) => r.slug));
    for (const m of data.movies) {
      if (!known.has(slugify(m.title))) insertMovie(db, m);
      else if (m.has_3d) db.prepare('UPDATE movies SET has_3d = 1 WHERE slug = ?').run(slugify(m.title));
    }

    // Screens stored before formats existed ('2D' / '3D') become standard screens
    for (const s of db.prepare('SELECT id, format FROM screens').all()) {
      const tech = normaliseTech(s.format);
      if (tech !== s.format) db.prepare('UPDATE screens SET format = ? WHERE id = ?').run(tech, s.id);
    }
    const findCity = db.prepare('SELECT id FROM cities WHERE slug = ?');
    const findTheatre = db.prepare('SELECT id FROM theatres WHERE name = ?');
    const insTheatre = db.prepare('INSERT INTO theatres (city_id, name, brand, address, amenities) VALUES (?, ?, ?, ?, ?)');
    const findScreen = db.prepare('SELECT id FROM screens WHERE theatre_id = ? AND name = ?');
    const insScreen = db.prepare('INSERT INTO screens (theatre_id, name, format, layout) VALUES (?, ?, ?, ?)');
    let addedTheatres = false;
    for (const t of data.theatres) {
      let theatre = findTheatre.get(t.name);
      if (!theatre) {
        const city = findCity.get(t.city);
        if (!city) continue;
        const tid = insTheatre.run(city.id, t.name, t.brand, t.address, JSON.stringify(t.amenities)).lastInsertRowid;
        theatre = { id: tid };
        addedTheatres = true;
      }
      for (const s of t.screens) {
        if (!findScreen.get(theatre.id, s.name)) insScreen.run(theatre.id, s.name, s.format, JSON.stringify(s.layout));
      }
    }
    if (addedTheatres) clearUnsoldFutureShows(db);

    if (getMeta(db, 'programme_version') !== String(PROGRAMME_VERSION)) {
      clearUnsoldFutureShows(db);
      setMeta(db, 'programme_version', PROGRAMME_VERSION);
    }
  })();
  ensureEventsSeeded(db);
}

function localFutureDateTime(daysAhead, timeStr) {
  return `${toLocalDate(addDays(new Date(), daysAhead))}T${timeStr}`;
}

/**
 * Events are seeded with dates relative to "now", so after a few days they would all be in the past.
 * Move every past event that nobody booked forward by whole weeks (same weekday and time).
 * Events with bookings are left alone so people's passes keep their real date.
 */
export function rollEventsForward(db) {
  // Compare with the current time, not midnight: an event earlier today has already happened
  const now = new Date();
  const demoSlugs = eventsData.events.map((event) => slugify(event.title));
  const stale = db.prepare(`
    SELECT id, starts_at FROM events e
    WHERE e.starts_at < ? AND e.status = 'upcoming'
      AND e.slug IN (${demoSlugs.map(() => '?').join(', ')})
      AND NOT EXISTS (SELECT 1 FROM event_bookings b WHERE b.event_id = e.id)`).all(toLocalDateTime(now), ...demoSlugs);
  const upd = db.prepare('UPDATE events SET starts_at = ? WHERE id = ?');
  db.transaction(() => {
    for (const ev of stale) {
      let date = parseLocal(ev.starts_at);
      while (date <= now) date = addDays(date, 7);
      upd.run(toLocalDateTime(date), ev.id);
    }
  })();
  return stale.length;
}

/** Seeds events and venues. Re-running only adds the ones a database does not have yet (matched by slug). */
export function ensureEventsSeeded(db) {
  const cities = db.prepare('SELECT id, slug FROM cities').all();
  if (!cities.length) return;
  const cityBySlug = Object.fromEntries(cities.map((c) => [c.slug, c.id]));

  db.transaction(() => {
    const venueIds = {};
    const findVenue = db.prepare('SELECT id FROM venues WHERE name = ? AND city_id = ?');
    const insVenue = db.prepare(`
      INSERT INTO venues (city_id, name, area, address, category, amenities, rating, price_for_two)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const v of eventsData.venues) {
      const cityId = cityBySlug[v.city];
      if (!cityId) continue;
      const existing = findVenue.get(v.name, cityId);
      venueIds[v.name] = existing
        ? existing.id
        : insVenue.run(cityId, v.name, v.area, v.address, v.category, JSON.stringify(v.amenities || []), v.rating ?? 4.5, v.price_for_two ?? null).lastInsertRowid;
    }

    const insEvent = db.prepare(`
      INSERT INTO events (title, slug, type, category, city_id, venue_id, artist_or_host, description, tagline,
                          duration_min, age_limit, poster_url, backdrop_url, starts_at, price_min, featured, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'upcoming')
    `);
    const insTier = db.prepare(`
      INSERT INTO event_tiers (event_id, name, description, price, capacity, sold)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const knownSlugs = new Set(db.prepare('SELECT slug FROM events').all().map((r) => r.slug));
    for (const ev of eventsData.events) {
      if (knownSlugs.has(slugify(ev.title))) continue;
      const cityId = cityBySlug[ev.city];
      const venueId = venueIds[ev.venue];
      if (!cityId || !venueId) continue;
      const priceMin = Math.min(...ev.tiers.map((t) => t.price));
      const startsAt = localFutureDateTime(ev.daysAhead, ev.time);
      const eventId = insEvent.run(
        ev.title, slugify(ev.title), ev.type, ev.category, cityId, venueId,
        ev.artist_or_host, ev.description, ev.tagline, ev.duration_min, ev.age_limit,
        ev.poster_url, ev.backdrop_url, startsAt, priceMin, ev.featured ? 1 : 0,
      ).lastInsertRowid;

      for (const tier of ev.tiers) {
        insTier.run(eventId, tier.name, tier.description, tier.price, tier.capacity, tier.sold || 0);
      }
    }
  })();
}

// `npm run seed` -> wipe and re-seed the database
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { db } = await import('./db.js');
  seed(db, { reset: process.argv.includes('--reset') });
  const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  console.log(`Seeded: ${count('cities')} cities, ${count('theatres')} theatres, ${count('movies')} movies, ${count('shows')} shows`);
  if (config.isProd) console.log('Production mode: demo accounts were not created.');
  else console.log('Logins -> admin@cineverse.com / admin123   |   demo@cineverse.com / demo123');
}
