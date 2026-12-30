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

export async function seed(db, { reset = false, demoAccounts = !config.isProd } = {}) {
  if (reset) await db.truncate(TABLES);

  const alreadySeeded = (await db.prepare('SELECT COUNT(*) AS n FROM cities').get()).n > 0;
  if (alreadySeeded) {
    await syncCatalogue(db);
    return false;
  }

  await db.transaction(async (tx) => {
    const cityIds = {};
    for (const c of data.cities) {
      cityIds[c.slug] = (await tx.prepare('INSERT INTO cities (name, slug, state) VALUES (?, ?, ?) RETURNING id').get(c.name, c.slug, c.state)).id;
    }
    for (const t of data.theatres) await insertTheatre(tx, cityIds[t.city], t);

    const movieIds = [];
    const known = new Map();
    for (const movie of data.movies) {
      const slug = slugify(movie.title);
      if (!known.has(slug)) known.set(slug, await insertMovie(tx, movie));
      movieIds.push(known.get(slug));
    }

    for (const f of data.foodItems) {
      await tx.prepare('INSERT INTO food_items (name, category, price, emoji, veg) VALUES (?, ?, ?, ?, ?)').run(f.name, f.category, f.price, f.emoji, f.veg ?? 1);
    }
    for (const c of data.coupons) {
      await tx.prepare(`INSERT INTO coupons (code, description, type, value, max_discount, min_amount)
                        VALUES (@code, @description, @type, @value, @max_discount, @min_amount)`).run(c);
    }

    // The demo logins have well-known passwords, so they are never created in production.
    if (demoAccounts) {
      const userIds = {};
      for (const u of data.users) {
        userIds[u.email] = (await tx.prepare(`INSERT INTO users (name, email, password_hash, role, plan, city_id)
          VALUES (?, ?, ?, ?, ?, ?) RETURNING id`).get(u.name, u.email, await bcrypt.hash(u.password, 10), u.role, u.plan, cityIds.mumbai)).id;
      }

      // A few starter reviews (by the demo user) so ratings aren't empty on a fresh install
      const demoId = userIds['demo@cineverse.com'];
      const starters = [
        [1, 9, 'Gripping from start to end. Ranveer is in top form!'],
        [12, 9, 'Watch it in IMAX. The sound design is unreal.'],
        [18, 10, 'Still gives me goosebumps every single time.'],
        [10, 9, 'Restart. Such an inspiring story.'],
        [5, 8, 'Funny and scary at the same time.'],
      ];
      for (const [movieNumber, rating, comment] of starters) {
        await tx.prepare('INSERT INTO reviews (movie_id, user_id, rating, comment) VALUES (?, ?, ?, ?)').run(movieIds[movieNumber - 1], demoId, rating, comment);
      }
    }
    await setMeta(tx, 'programme_version', PROGRAMME_VERSION);
    await ensureShows(tx);
    await ensureEventsSeeded(tx);
  });
  return true;
}

async function insertScreen(db, theatreId, s) {
  await db.prepare('INSERT INTO screens (theatre_id, name, format, layout) VALUES (?, ?, ?, ?)').run(theatreId, s.name, s.format, JSON.stringify(s.layout));
}

async function insertTheatre(db, cityId, t) {
  const { id } = await db.prepare('INSERT INTO theatres (city_id, name, brand, address, amenities) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .get(cityId, t.name, t.brand, t.address, JSON.stringify(t.amenities));
  for (const s of t.screens) await insertScreen(db, id, s);
}

async function insertMovie(db, m) {
  const { id } = await db.prepare(`
    INSERT INTO movies (title, slug, genres, languages, duration_min, certificate, release_date, description,
                        director, cast_list, poster_url, backdrop_url, status, tagline, featured, has_3d)
    VALUES (@title, @slug, @genres, @languages, @duration_min, @certificate, @release_date, @description,
            @director, @cast_list, @poster_url, @backdrop_url, @status, @tagline, @featured, @has_3d) RETURNING id`).get({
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
  return id;
}

/**
 * Brings a database that was seeded by an older version up to date WITHOUT wiping it:
 * adds new films and screens from seedData, and re-plans future shows when the programme rules change.
 * Users, bookings, reviews and anything edited in the admin dashboard are left alone.
 */
export async function syncCatalogue(db) {
  await db.transaction(async (tx) => {
    // Read everything first and only write what is missing: this runs on every start
    const known = new Map((await tx.prepare('SELECT slug, has_3d FROM movies').all()).map((m) => [m.slug, m]));
    for (const m of data.movies) {
      const slug = slugify(m.title);
      if (!known.has(slug)) {
        await insertMovie(tx, m);
        known.set(slug, { has_3d: m.has_3d ? 1 : 0 });
      } else if (m.has_3d && !known.get(slug).has_3d) {
        await tx.prepare('UPDATE movies SET has_3d = 1 WHERE slug = ?').run(slug);
      }
    }

    // Screens stored before formats existed ('2D' / '3D') become standard screens
    const screens = await tx.prepare('SELECT id, theatre_id, name, format FROM screens').all();
    for (const s of screens) {
      const tech = normaliseTech(s.format);
      if (tech !== s.format) await tx.prepare('UPDATE screens SET format = ? WHERE id = ?').run(tech, s.id);
    }
    const cities = new Map((await tx.prepare('SELECT id, slug FROM cities').all()).map((c) => [c.slug, c.id]));
    const theatres = new Map((await tx.prepare('SELECT id, name FROM theatres').all()).map((t) => [t.name, t.id]));
    let addedTheatres = false;
    for (const t of data.theatres) {
      if (!theatres.has(t.name)) {
        if (!cities.has(t.city)) continue;
        await insertTheatre(tx, cities.get(t.city), t);
        addedTheatres = true;
        continue;
      }
      const theatreId = theatres.get(t.name);
      for (const s of t.screens) {
        if (!screens.some((row) => row.theatre_id === theatreId && row.name === s.name)) await insertScreen(tx, theatreId, s);
      }
    }
    const newRules = await getMeta(tx, 'programme_version') !== String(PROGRAMME_VERSION);
    if (addedTheatres || newRules) await clearUnsoldFutureShows(tx);
    if (newRules) await setMeta(tx, 'programme_version', PROGRAMME_VERSION);
    await ensureEventsSeeded(tx);
  });
}

function localFutureDateTime(daysAhead, timeStr) {
  return `${toLocalDate(addDays(new Date(), daysAhead))}T${timeStr}`;
}

/**
 * Events are seeded with dates relative to "now", so after a few days they would all be in the past.
 * Move every past event that nobody booked forward by whole weeks (same weekday and time).
 * Events with bookings are left alone so people's passes keep their real date.
 */
export async function rollEventsForward(db) {
  // Compare with the current time, not midnight: an event earlier today has already happened
  const now = new Date();
  const demoSlugs = eventsData.events.map((event) => slugify(event.title));
  const stale = await db.prepare(`
    SELECT id, starts_at FROM events e
    WHERE e.starts_at < ? AND e.status = 'upcoming'
      AND e.slug IN (${demoSlugs.map(() => '?').join(', ')})
      AND NOT EXISTS (SELECT 1 FROM event_bookings b WHERE b.event_id = e.id)`).all(toLocalDateTime(now), ...demoSlugs);
  if (!stale.length) return 0;
  await db.transaction(async (tx) => {
    for (const ev of stale) {
      let date = parseLocal(ev.starts_at);
      while (date <= now) date = addDays(date, 7);
      await tx.prepare('UPDATE events SET starts_at = ? WHERE id = ?').run(toLocalDateTime(date), ev.id);
    }
  });
  return stale.length;
}

/** Seeds events and venues. Re-running only adds the ones a database does not have yet (matched by slug). */
export async function ensureEventsSeeded(db) {
  const cities = await db.prepare('SELECT id, slug FROM cities').all();
  if (!cities.length) return;
  const cityBySlug = Object.fromEntries(cities.map((c) => [c.slug, c.id]));

  await db.transaction(async (tx) => {
    const venueIds = {};
    const venues = await tx.prepare('SELECT id, name, city_id FROM venues').all();
    for (const v of eventsData.venues) {
      const cityId = cityBySlug[v.city];
      if (!cityId) continue;
      const existing = venues.find((row) => row.name === v.name && row.city_id === cityId);
      venueIds[v.name] = existing ? existing.id : (await tx.prepare(`
        INSERT INTO venues (city_id, name, area, address, category, amenities, rating, price_for_two)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
        .get(cityId, v.name, v.area, v.address, v.category, JSON.stringify(v.amenities || []), v.rating ?? 4.5, v.price_for_two ?? null)).id;
    }

    const knownSlugs = new Set((await tx.prepare('SELECT slug FROM events').all()).map((r) => r.slug));
    for (const ev of eventsData.events) {
      if (knownSlugs.has(slugify(ev.title))) continue;
      const cityId = cityBySlug[ev.city];
      const venueId = venueIds[ev.venue];
      if (!cityId || !venueId) continue;
      const priceMin = Math.min(...ev.tiers.map((t) => t.price));
      const startsAt = localFutureDateTime(ev.daysAhead, ev.time);
      const { id: eventId } = await tx.prepare(`
        INSERT INTO events (title, slug, type, category, city_id, venue_id, artist_or_host, description, tagline,
                            duration_min, age_limit, poster_url, backdrop_url, starts_at, price_min, featured, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'upcoming') RETURNING id`).get(
        ev.title, slugify(ev.title), ev.type, ev.category, cityId, venueId,
        ev.artist_or_host, ev.description, ev.tagline, ev.duration_min, ev.age_limit,
        ev.poster_url, ev.backdrop_url, startsAt, priceMin, ev.featured ? 1 : 0,
      );
      for (const tier of ev.tiers) {
        await tx.prepare('INSERT INTO event_tiers (event_id, name, description, price, capacity, sold) VALUES (?, ?, ?, ?, ?, ?)')
          .run(eventId, tier.name, tier.description, tier.price, tier.capacity, tier.sold || 0);
      }
    }
  });
}

// `npm run seed` -> wipe and re-seed the database
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const reset = process.argv.includes('--reset');
  // With DATABASE_URL set this could be the live site, so wiping it needs an explicit second flag
  if (reset && config.databaseUrl && !process.argv.includes('--wipe-postgres')) {
    console.error('DATABASE_URL is set: this would delete every account and booking in that PostgreSQL database.');
    console.error('If you really mean it: npm run seed --prefix server -- --wipe-postgres');
    process.exit(1);
  }
  const { db } = await import('./db.js');
  await seed(db, { reset });
  const count = async (t) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()).n;
  console.log(`Seeded: ${await count('cities')} cities, ${await count('theatres')} theatres, ${await count('movies')} movies, ${await count('shows')} shows`);
  if (config.isProd) console.log('Production mode: demo accounts were not created.');
  else console.log('Logins -> admin@cineverse.com / admin123   |   demo@cineverse.com / demo123');
  await db.close();
}
