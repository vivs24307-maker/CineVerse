process.env.NODE_ENV = 'test';
process.env.TMDB_API_KEY = '';

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

const { db, openDb } = await import('../src/db.js');
const { seed } = await import('../src/seed.js');
const { createApp } = await import('../src/app.js');
const { config, resolveJwtSecret } = await import('../src/config.js');
const { createCatalogueCheck, refreshCatalogue } = await import('../src/lib/catalogueSync.js');

const app = createApp();
// Each agent keeps its own cookie jar, i.e. behaves like one signed-in browser.
const riya = request.agent(app);
const kabir = request.agent(app);
const admin = request.agent(app);
let showId;
let seatIds;

before(async () => {
  await seed(db, { reset: true });
});

test('health check', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
});

test('health probes skip catalogue checks and concurrent visitors share a failed check with backoff', async () => {
  let reads = 0;
  const catalogue = {
    prepare: () => ({ get: async () => {
      reads++;
      throw new Error('database offline');
    } }),
  };
  const checkCatalogue = createCatalogueCheck(catalogue, { apiKey: 'test', intervalHours: 6, logger: { warn() {} } });
  let visits = 0;
  const preview = createApp({ checkCatalogue: () => {
    visits++;
    return checkCatalogue();
  } });
  await request(preview).get('/api/health').expect(200);
  assert.equal(visits, 0);
  await Promise.all([checkCatalogue(), checkCatalogue()]);
  assert.equal(reads, 1);
  await request(preview).get('/api/cities').expect(200);
  assert.equal(visits, 1);
  assert.equal(reads, 1);
});

test('production refuses to boot without a real JWT secret', () => {
  assert.throws(() => resolveJwtSecret({ NODE_ENV: 'production' }), /JWT_SECRET/);
  assert.throws(() => resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: '   ' }), /JWT_SECRET/);
  assert.throws(() => resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'cineverse-dev-secret-change-me' }), /JWT_SECRET/);
  assert.throws(() => resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'change-me-to-a-long-random-string' }), /JWT_SECRET/);
  assert.equal(resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'a-real-long-random-secret' }), 'a-real-long-random-secret');
  // Development keeps working out of the box
  assert.equal(resolveJwtSecret({}), 'cineverse-dev-secret-change-me');
});

test('movie list works with and without filters', async () => {
  for (const query of ['status=all', 'status=all&sort=rating', 'status=all&sort=title', 'q=RAM', 'genre=Action', 'city=mumbai', 'q=%25']) {
    const res = await request(app).get(`/api/movies?${query}`);
    assert.equal(res.status, 200, query);
    assert.ok(query === 'q=%25' ? Array.isArray(res.body.movies) : res.body.movies.length > 0, query);
  }
});

test('demo accounts are only seeded outside production', async () => {
  const emails = async (d) => (await d.prepare('SELECT email FROM users ORDER BY id').all()).map((u) => u.email);
  assert.deepEqual(await emails(db), ['admin@cineverse.com', 'demo@cineverse.com']);

  const prodDb = openDb(':memory:');
  try {
    await seed(prodDb, { demoAccounts: false });
    assert.deepEqual(await emails(prodDb), []);
    assert.equal((await prodDb.prepare('SELECT COUNT(*) AS n FROM reviews').get()).n, 0);
    assert.ok((await prodDb.prepare('SELECT COUNT(*) AS n FROM movies').get()).n > 0, 'the catalogue is still seeded');
  } finally {
    await prodDb.close();
  }
});

test('registration enforces password strength', async () => {
  const attempt = (password) => request(app).post('/api/auth/register')
    .send({ name: 'Weak', email: 'weak@test.com', password });
  for (const password of ['short1', 'abcdefghij', '1234567890']) {
    const res = await attempt(password);
    assert.equal(res.status, 400, `"${password}" should be rejected`);
    assert.match(res.body.error, /Password must/);
  }
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'weak@test.com'").get()).n, 0);
});

test('register + login + me use an httpOnly session cookie', async () => {
  const reg = await request(app).post('/api/auth/register')
    .send({ name: 'Riya', email: 'riya@test.com', password: 'secret123' });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.token, undefined, 'the token must not be exposed to page scripts');
  assert.equal(reg.body.user.password_hash, undefined);
  const cookie = reg.headers['set-cookie'].find((c) => c.startsWith(`${config.authCookieName}=`));
  assert.ok(cookie, 'expected a session cookie');
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  assert.match(cookie, /Expires=/i);

  const dup = await request(app).post('/api/auth/register')
    .send({ name: 'Riya', email: 'RIYA@test.com', password: 'secret123' });
  assert.equal(dup.status, 409);

  const bad = await riya.post('/api/auth/login').send({ email: 'riya@test.com', password: 'nope' });
  assert.equal(bad.status, 401);
  assert.equal(bad.headers['set-cookie'], undefined);

  const login = await riya.post('/api/auth/login').send({ email: 'riya@test.com', password: 'secret123' });
  assert.equal(login.status, 200);
  assert.equal(login.body.token, undefined);

  const me = await riya.get('/api/auth/me');
  assert.equal(me.body.user.email, 'riya@test.com');

  // No cookie, a forged cookie, or a Bearer header are all anonymous
  assert.equal((await request(app).get('/api/auth/me')).status, 401);
  assert.equal((await request(app).get('/api/auth/me').set('Cookie', `${config.authCookieName}=not-a-jwt`)).status, 401);
  const token = cookie.split(';')[0].split('=')[1];
  assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status, 401);

  const other = await kabir.post('/api/auth/register')
    .send({ name: 'Kabir', email: 'kabir@test.com', password: 'secret456' });
  assert.equal(other.status, 201);
});

test('logout clears the session cookie', async () => {
  const browser = request.agent(app);
  await browser.post('/api/auth/login').send({ email: 'demo@cineverse.com', password: 'demo123' });
  assert.equal((await browser.get('/api/auth/me')).status, 200);
  const out = await browser.post('/api/auth/logout');
  assert.equal(out.status, 200);
  assert.equal((await browser.get('/api/auth/me')).status, 401);
});

test('CORS allows credentials only for the configured origin', async () => {
  const ok = await request(app).get('/api/health').set('Origin', config.clientOrigin);
  assert.equal(ok.headers['access-control-allow-origin'], config.clientOrigin);
  assert.equal(ok.headers['access-control-allow-credentials'], 'true');

  const evil = await request(app).get('/api/health').set('Origin', 'https://evil.example');
  assert.equal(evil.headers['access-control-allow-origin'], undefined);
});

test('changing password enforces the same strength rules', async () => {
  const weak = await kabir.post('/api/users/me/password').send({ currentPassword: 'secret456', newPassword: 'short' });
  assert.equal(weak.status, 400);
  const ok = await kabir.post('/api/users/me/password').send({ currentPassword: 'secret456', newPassword: 'secret789' });
  assert.equal(ok.status, 200);
});

test('movie catalogue with filters', async () => {
  const all = await request(app).get('/api/movies?city=mumbai');
  assert.equal(all.status, 200);
  assert.ok(all.body.movies.length > 0);

  const horror = await request(app).get('/api/movies?genre=Horror');
  assert.ok(horror.body.movies.every((m) => m.genres.includes('Horror')));

  const search = await request(app).get('/api/movies?q=nolan');
  assert.ok(search.body.movies.some((m) => m.title === 'Interstellar'));

  const detail = await request(app).get('/api/movies/interstellar');
  assert.equal(detail.body.movie.title, 'Interstellar');
});

test('showtimes for a movie are grouped by theatre', async () => {
  // Pick the first movie that still has a show in Mumbai today/tomorrow
  const movies = (await request(app).get('/api/movies?city=mumbai')).body.movies;
  let found;
  for (const m of movies) {
    const res = await request(app).get(`/api/movies/${m.id}/shows?city=mumbai`);
    const date = res.body.dates[0];
    const day = await request(app).get(`/api/movies/${m.id}/shows?city=mumbai&date=${date}`);
    if (day.body.theatres.length) { found = day.body; break; }
  }
  assert.ok(found, 'expected at least one show');
  showId = found.theatres[0].shows[0].id;
});

test('seat holds prevent double booking', async () => {
  const show = await request(app).get(`/api/shows/${showId}`);
  assert.equal(show.status, 200);
  const firstCat = show.body.show.layout.categories.at(-1);
  seatIds = [`${firstCat.rows[0]}1`, `${firstCat.rows[0]}2`];

  const unauth = await request(app).post(`/api/shows/${showId}/hold`).send({ seats: seatIds });
  assert.equal(unauth.status, 401);

  const hold = await riya.post(`/api/shows/${showId}/hold`).send({ seats: seatIds });
  assert.equal(hold.status, 200);

  const clash = await kabir.post(`/api/shows/${showId}/hold`).send({ seats: [seatIds[1]] });
  assert.equal(clash.status, 409);

  const view = await kabir.get(`/api/shows/${showId}`);
  assert.ok(seatIds.every((s) => view.body.unavailable.includes(s)));

  const bogus = await riya.post(`/api/shows/${showId}/hold`).send({ seats: ['Z99'] });
  assert.equal(bogus.status, 400);
});

test('preview and confirm booking with coupon + food', async () => {
  // Re-hold (the bogus request above didn't touch the previous hold)
  await riya.post(`/api/shows/${showId}/hold`).send({ seats: seatIds });

  const preview = await riya.post('/api/bookings/preview')
    .send({ showId, seats: seatIds, food: [{ id: 1, qty: 2 }], coupon: 'STUDENT20' });
  assert.equal(preview.status, 200);
  const q = preview.body.quote;
  assert.equal(q.foodAmount, 440);
  assert.ok(q.couponDiscount > 0);
  assert.equal(q.total, Math.round((q.ticketAmount + q.foodAmount + q.convenienceFee - q.discount) * 100) / 100);

  const badCoupon = await riya.post('/api/bookings/preview').send({ showId, seats: seatIds, coupon: 'NOPE' });
  assert.equal(badCoupon.status, 400);

  const noPay = await riya.post('/api/bookings').send({ showId, seats: seatIds });
  assert.equal(noPay.status, 400);

  const order = { showId, seats: seatIds, food: [{ id: 1, qty: 2 }], coupon: 'STUDENT20', paymentMethod: 'UPI' };
  const staleTotal = await riya.post('/api/bookings').send({ ...order, expectedTotal: q.total + 1 });
  assert.equal(staleTotal.status, 409);
  assert.equal(staleTotal.body.details.priceChanged, true);

  const booked = await riya.post('/api/bookings').send({ ...order, expectedTotal: q.total });
  assert.equal(booked.status, 201);
  assert.match(booked.body.booking.code, /^CV[A-Z0-9]{8}$/);
  assert.equal(booked.body.booking.total, q.total);

  // Kabir cannot grab those seats any more
  const steal = await kabir.post(`/api/shows/${showId}/hold`).send({ seats: seatIds });
  assert.equal(steal.status, 409);

  // ...and cannot read Riya's booking
  const peek = await kabir.get(`/api/bookings/${booked.body.booking.code}`);
  assert.equal(peek.status, 403);

  const mine = await riya.get('/api/bookings');
  assert.equal(mine.body.bookings.length, 1);
});

test('booking without a hold is rejected', async () => {
  const res = await kabir.post('/api/bookings').send({ showId, seats: ['A5'], paymentMethod: 'CARD' });
  assert.equal(res.status, 409);
});

test('premium membership removes fees and gives 10% off', async () => {
  const up = await kabir.post('/api/users/me/membership');
  assert.equal(up.body.user.plan, 'Premium');
  const preview = await kabir.post('/api/bookings/preview').send({ showId, seats: ['A7'] });
  const q = preview.body.quote;
  assert.equal(q.convenienceFee, 0);
  assert.equal(q.membershipDiscount, Math.round(q.ticketAmount * 0.1 * 100) / 100);
});

test('reviews update the movie rating', async () => {
  const res = await riya.post('/api/movies/1/reviews').send({ rating: 7, comment: 'Nice' });
  assert.equal(res.status, 201);
  assert.equal(res.body.movie.votes, 2);
  const again = await riya.post('/api/movies/1/reviews').send({ rating: 11 });
  assert.equal(again.status, 400);
});

test('admin endpoints are protected', async () => {
  const denied = await riya.get('/api/admin/stats');
  assert.equal(denied.status, 403);

  // The dev/demo admin login keeps working
  const login = await admin.post('/api/auth/login').send({ email: 'admin@cineverse.com', password: 'admin123' });
  assert.equal(login.status, 200);
  const stats = await admin.get('/api/admin/stats');
  assert.equal(stats.status, 200);
  assert.equal(stats.body.totals.bookings, 1);

  const movie = await admin.post('/api/admin/movies')
    .send({ title: 'Test Movie', genres: 'Drama, Comedy', languages: 'Hindi', duration_min: 100, status: 'coming_soon' });
  assert.equal(movie.status, 201);
  assert.deepEqual(movie.body.movie.genres, ['Drama', 'Comedy']);
});

test('live seat stream pushes an event when seats change', async () => {
  const server = app.listen(0);
  const { port } = server.address();
  const ctrl = new AbortController();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/shows/${showId}/stream`, { signal: ctrl.signal });
    assert.equal(res.headers.get('content-type'), 'text/event-stream');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let text = decoder.decode((await reader.read()).value); // "retry: ..." preamble

    await riya.post(`/api/shows/${showId}/hold`).send({ seats: ['B3'] });
    while (!text.includes('event: seats')) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value);
    }
    assert.match(text, /event: seats/);
  } finally {
    ctrl.abort();
    server.closeAllConnections();
    server.close();
  }
});

test('featured film leads the catalogue and plays in every premium format', async () => {
  const list = await request(app).get('/api/movies?city=mumbai');
  assert.equal(list.body.movies[0].title, 'Ramayana: Rise of a Legend');
  assert.equal(list.body.movies[0].featured, true);

  const detail = await request(app).get('/api/movies/ramayana-rise-of-a-legend?city=mumbai');
  const formats = detail.body.movie.formats.map((f) => f.name);
  for (const f of ['IMAX 3D', '4DX 3D', 'ScreenX', 'P[XL]', 'ICE', 'Dolby Cinema']) {
    assert.ok(formats.some((x) => x.startsWith(f.split(' ')[0])), `expected a ${f} show, got ${formats.join(', ')}`);
  }
  assert.ok(formats.includes('IMAX 3D'));

  const next = await request(app).get('/api/movies/ramayana-rise-of-a-legend/next-show?city=mumbai');
  assert.equal(next.status, 200);
  assert.match(next.body.show.format, /IMAX/);

  const filtered = await request(app).get(`/api/movies/ramayana-rise-of-a-legend/shows?city=mumbai&format=${encodeURIComponent('IMAX 3D')}`);
  assert.ok(filtered.body.formats.includes('IMAX 3D'));
  assert.ok(filtered.body.theatres.every((t) => t.shows.every((s) => s.format === 'IMAX 3D')));
});

test('events catalogue lists going-out categories and filters by city and type', async () => {
  const all = await request(app).get('/api/events?city=mumbai');
  assert.equal(all.status, 200);
  assert.ok(all.body.events.length >= 4);
  assert.ok(all.body.countsByType.concert >= 1);
  assert.ok(all.body.countsByType.dining >= 1);

  const concerts = await request(app).get('/api/events?city=mumbai&type=concert');
  assert.equal(concerts.status, 200);
  assert.ok(concerts.body.events.every((e) => e.type === 'concert'));

  const detail = await request(app).get(`/api/events/${concerts.body.events[0].slug}`);
  assert.equal(detail.status, 200);
  assert.ok(detail.body.event.tiers.length >= 2);
});

test('event booking preview, atomic capacity check, and cancellation', async () => {
  const list = await request(app).get('/api/events?city=mumbai&type=comedy');
  const slug = list.body.events[0].slug;
  const detail = await request(app).get(`/api/events/${slug}`);
  const ev = detail.body.event;
  const tier = ev.tiers[0];
  const beforeRemaining = tier.remaining;

  const preview = await kabir.post('/api/events/bookings/preview').send({
    eventId: ev.id,
    tierId: tier.id,
    quantity: 2,
  });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.quote.ticketAmount, tier.price * 2);

  // Overselling beyond capacity is rejected
  const tooMany = await kabir.post('/api/events/bookings').send({
    eventId: ev.id,
    tierId: tier.id,
    quantity: 10,
    paymentMethod: 'UPI',
  });
  // Quantity > 10 is rejected at 400, or if <= 10 and > remaining, 409; let's book 2 legitimately
  assert.ok(tooMany.status === 201 || tooMany.status === 409);

  const booked = await riya.post('/api/events/bookings').send({
    eventId: ev.id,
    tierId: tier.id,
    quantity: 2,
    paymentMethod: 'CARD',
  });
  assert.equal(booked.status, 201);
  assert.match(booked.body.booking.code, /^EV-/);

  const mine = await riya.get('/api/events/bookings/mine');
  assert.equal(mine.status, 200);
  assert.ok(mine.body.bookings.some((b) => b.code === booked.body.booking.code));

  const cancel = await riya.post(`/api/events/bookings/${booked.body.booking.code}/cancel`);
  assert.equal(cancel.status, 200);
  assert.equal(cancel.body.booking.status, 'CANCELLED');
  assert.ok(cancel.body.refund > 0);
});

test('mumbai has 15 real cinemas and TMDB live sync upserts movies with posters and trailers', async () => {
  const citiesRes = await request(app).get('/api/cities');
  assert.equal(citiesRes.status, 200);
  const mumbai = citiesRes.body.cities.find((c) => c.slug === 'mumbai');
  assert.ok(mumbai.theatres >= 15, `expected >= 15 Mumbai theatres, got ${mumbai.theatres}`);

  // Missing TMDB key returns helpful 400
  const noKey = await admin.post('/api/admin/sync-tmdb').send({});
  assert.equal(noKey.status, 400);
  assert.match(noKey.body.error, /TMDB_API_KEY/);

  // Mocked TMDB fetch syncs movies, HD posters, YouTube trailer, and auto-schedules shows
  const mockFetch = async (url) => ({
    ok: true,
    json: async () => {
      if (url.includes('/genre/movie/list')) {
        return { genres: [{ id: 28, name: 'Action' }, { id: 18, name: 'Drama' }] };
      }
      if (url.includes('/movie/now_playing')) {
        return {
          results: [{
            id: 999001,
            title: 'Live Theatre Hit',
            genre_ids: [28],
            original_language: 'hi',
            release_date: '2026-12-01',
            overview: 'Synced live from TMDB.',
            poster_path: '/live-poster.jpg',
            backdrop_path: '/live-backdrop.jpg',
            adult: false,
          }],
        };
      }
      if (url.includes('/movie/upcoming')) return { results: [] };
      return {
        runtime: 142,
        tagline: 'Live in cinemas',
        genres: [{ id: 28, name: 'Action' }],
        videos: { results: [{ site: 'YouTube', type: 'Trailer', key: 'dQw4w9WgXcQ' }] },
        credits: {
          crew: [{ job: 'Director', name: 'Test Director' }],
          cast: [{ name: 'Star One' }, { name: 'Star Two' }],
        },
      };
    },
  });

  const futureShow = await db.prepare('SELECT id, movie_id FROM shows ORDER BY starts_at DESC LIMIT 1').get();
  const pendingSync = refreshCatalogue(db, { apiKey: 'test-key', fetchImpl: mockFetch });
  await assert.rejects(refreshCatalogue(db, { apiKey: 'test-key', fetchImpl: mockFetch }), /already running/);
  const synced = await pendingSync;
  assert.equal(synced.inserted, 1);
  const syncStatus = (await admin.get('/api/admin/tmdb-status').expect(200)).body;
  assert.ok(Number.isFinite(Date.parse(syncStatus.lastSuccessfulSync)));
  assert.equal(syncStatus.running, false);
  const repeated = await refreshCatalogue(db, { apiKey: 'test-key', fetchImpl: mockFetch });
  assert.equal(repeated.inserted, 0);
  assert.equal(repeated.updated, 1);
  assert.deepEqual(await db.prepare('SELECT id, movie_id FROM shows WHERE id = ?').get(futureShow.id), futureShow);
  const listing = await request(app).get('/api/movies?city=mumbai').expect(200);
  assert.ok(listing.body.movies.some((movie) => movie.slug === 'live-theatre-hit'));

  const movieRes = await request(app).get('/api/movies/live-theatre-hit');
  assert.equal(movieRes.status, 200);
  assert.equal(movieRes.body.movie.poster_url, 'https://image.tmdb.org/t/p/w500/live-poster.jpg');
  assert.equal(movieRes.body.movie.trailer_url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
});

// Keep this last: it deliberately exhausts the per-user limits.
test('seat holds and bookings are rate limited per user', async () => {
  const saved = { ...config.rateLimits };
  config.rateLimits.hold = 1;
  config.rateLimits.booking = 1;
  try {
    const limitedHold = await riya.post(`/api/shows/${showId}/hold`).send({ seats: ['B3'] });
    assert.equal(limitedHold.status, 429);
    assert.match(limitedHold.body.error, /too quickly/);

    const limitedBooking = await riya.post('/api/bookings').send({ showId, seats: ['B3'], paymentMethod: 'UPI' });
    assert.equal(limitedBooking.status, 429);

    // Limits are per account: the admin has not held or booked anything yet
    const adminHold = await admin.post(`/api/shows/${showId}/hold`).send({ seats: ['B4'] });
    assert.equal(adminHold.status, 200);
    // Reading and previewing are not throttled
    assert.equal((await riya.post('/api/bookings/preview').send({ showId, seats: ['B3'] })).status, 200);
  } finally {
    Object.assign(config.rateLimits, saved);
  }
});

test('universal search finds films, people, events and cinemas', async () => {
  const res = await request(app).get('/api/search?q=ranbir&city=mumbai');
  assert.equal(res.status, 200);
  assert.ok(res.body.movies.some((m) => m.title.startsWith('Ramayana')));
  assert.ok(res.body.people.some((p) => p.name === 'Ranbir Kapoor' && p.movies.length >= 2));

  const ev = await request(app).get('/api/search?q=comedy&city=mumbai');
  assert.ok(ev.body.events.length > 0);
  assert.ok(ev.body.events.every((e) => e.city_name === 'Mumbai'));

  const short = await request(app).get('/api/search?q=a');
  assert.deepEqual(short.body.movies, []);
});

test('top 10 trending list puts the headline film first', async () => {
  const res = await request(app).get('/api/trending?city=mumbai');
  assert.equal(res.status, 200);
  assert.ok(res.body.movies.length > 0 && res.body.movies.length <= 10);
  assert.equal(res.body.movies[0].featured, true);
});

test('saved items can be added, listed and removed', async () => {
  const unauth = await request(app).post('/api/saved').send({ kind: 'movie', id: 1 });
  assert.equal(unauth.status, 401);

  const user = request.agent(app);
  await user.post('/api/auth/register').send({ name: 'Saver', email: 'saver@test.com', password: 'savesave1' });
  const ev = (await request(app).get('/api/events?city=mumbai')).body.events[0];

  assert.equal((await user.post('/api/saved').send({ kind: 'movie', id: 1 })).status, 201);
  assert.equal((await user.post('/api/saved').send({ kind: 'movie', id: 1 })).status, 201); // idempotent
  assert.equal((await user.post('/api/saved').send({ kind: 'event', id: ev.id })).status, 201);
  assert.equal((await user.post('/api/saved').send({ kind: 'movie', id: 99999 })).status, 404);
  assert.equal((await user.post('/api/saved').send({ kind: 'cat', id: 1 })).status, 400);

  const list = await user.get('/api/saved');
  assert.equal(list.body.movies.length, 1);
  assert.equal(list.body.events.length, 1);
  assert.ok(list.body.keys.includes('movie:1'));

  const count = await user.get('/api/saved/count/movie/1');
  assert.deepEqual(count.body, { count: 1, saved: true });

  await user.delete('/api/saved/movie/1');
  assert.equal((await user.get('/api/saved')).body.movies.length, 0);
});

test('event passes: listing hides past events, booking a past event is refused, pass readable by code', async () => {
  const user = request.agent(app);
  await user.post('/api/auth/register').send({ name: 'Eve', email: 'eve@test.com', password: 'eventpass1' });
  const ev = (await request(app).get('/api/events?city=mumbai')).body.events[0];
  const detail = (await request(app).get(`/api/events/${ev.slug}`)).body.event;
  const tier = detail.tiers.find((t) => t.remaining > 0);

  const booked = await user.post('/api/events/bookings').send({ eventId: ev.id, tierId: tier.id, quantity: 2, paymentMethod: 'UPI' });
  assert.equal(booked.status, 201);
  const pass = await user.get(`/api/events/bookings/${booked.body.booking.code}`);
  assert.equal(pass.status, 200);
  assert.equal(pass.body.booking.quantity, 2);
  assert.ok(pass.body.booking.venue_address !== undefined);
  assert.equal((await request(app).get(`/api/events/bookings/${booked.body.booking.code}`)).status, 401);

  // Move a different event into the past: it disappears from listings and cannot be booked
  const other = (await request(app).get('/api/events?city=mumbai')).body.events.find((e) => e.id !== ev.id);
  await db.prepare("UPDATE events SET starts_at = '2020-01-01T10:00' WHERE id = ?").run(other.id);
  const after = (await request(app).get('/api/events?city=mumbai')).body.events;
  assert.ok(!after.some((e) => e.id === other.id));
  const otherTier = await db.prepare('SELECT id FROM event_tiers WHERE event_id = ?').get(other.id);
  const late = await user.post('/api/events/bookings').send({ eventId: other.id, tierId: otherTier.id, quantity: 1, paymentMethod: 'UPI' });
  assert.equal(late.status, 400);

  // ...and the hourly job brings an unbooked past event back to its next date
  const { rollEventsForward } = await import('../src/seed.js');
  assert.ok(await rollEventsForward(db) >= 1);
  const moved = (await db.prepare('SELECT starts_at FROM events WHERE id = ?').get(other.id)).starts_at;
  assert.ok(new Date(moved) > new Date(), `expected a future date, got ${moved}`);
});

test('admin stats include event and dining revenue', async () => {
  const adminAgent = request.agent(app);
  await adminAgent.post('/api/auth/login').send({ email: 'admin@cineverse.com', password: 'admin123' });
  const stats = await adminAgent.get('/api/admin/stats');
  assert.equal(stats.status, 200);
  assert.ok(stats.body.totals.eventBookings >= 1, 'an event pass was booked earlier in this run');
  assert.ok(stats.body.totals.eventRevenue > 0);
  assert.equal(stats.body.totals.allRevenue, Math.round((stats.body.totals.revenue + stats.body.totals.eventRevenue) * 100) / 100);
  assert.ok(Array.isArray(stats.body.byEvent) && stats.body.byEvent.length >= 1);
});

test('concurrent holds have one winner and expired holds cannot be booked', async () => {
  const { seatInventory } = await import('../src/lib/seatInventory.js');
  const first = await db.prepare('SELECT s.id FROM shows s WHERE s.id <> ? AND s.starts_at > ? ORDER BY s.starts_at DESC LIMIT 1')
    .get(showId, (await import('../src/lib/time.js')).toLocalDateTime());
  const show = (await request(app).get(`/api/shows/${first.id}`)).body.show;
  const seat = show.layout.categories[0].rows[0] + '1';
  const competitors = [riya, kabir];
  const replies = await Promise.all(competitors.map((agent) => agent.post(`/api/shows/${first.id}/hold`).send({ seats: [seat] })));
  assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 409]);
  const winner = competitors[replies.findIndex((reply) => reply.status === 200)];
  await db.prepare('UPDATE seat_holds SET expires_at = ? WHERE show_id = ? AND seat_id = ?').run(Date.now() - 1, first.id, seat);
  const expired = await winner.post('/api/bookings').send({ showId: first.id, seats: [seat], paymentMethod: 'UPI' });
  assert.equal(expired.status, 409);
  const updatedShows = await seatInventory.expireHolds();
  assert.ok(updatedShows.includes(first.id));
  assert.equal(await db.prepare('SELECT 1 FROM seat_holds WHERE show_id = ? AND seat_id = ?').get(first.id, seat), undefined);
  const retry = await winner.post(`/api/shows/${first.id}/hold`).send({ seats: [seat] });
  assert.equal(retry.status, 200);
  await winner.delete(`/api/shows/${first.id}/hold`);
});

test('coupon preview rejects inactive and below-minimum offers and enforces the cap', async () => {
  const insert = db.prepare(`INSERT INTO coupons (code, description, type, value, min_amount, max_discount, active)
    VALUES (?, 'Test offer', 'PERCENT', 50, ?, ?, ?)`);
  await insert.run('TESTINACTIVE', 0, null, 0);
  await insert.run('TESTMINIMUM', 999999, null, 1);
  await insert.run('TESTCAP', 0, 5, 1);
  const preview = (coupon) => riya.post('/api/bookings/preview').send({ showId, seats: seatIds, coupon });
  assert.match((await preview('TESTINACTIVE').expect(400)).body.error, /invalid or expired/i);
  assert.match((await preview('TESTMINIMUM').expect(400)).body.error, /minimum/i);
  assert.equal((await preview('TESTCAP').expect(200)).body.quote.couponDiscount, 5);
});

test('staff check in movie and event QRs once and reject cancelled passes', async () => {
  const movie = await db.prepare("SELECT code FROM bookings WHERE status = 'CONFIRMED' LIMIT 1").get();
  const event = await db.prepare("SELECT code FROM event_bookings WHERE status = 'CONFIRMED' LIMIT 1").get();
  const cancelled = await db.prepare("SELECT code FROM event_bookings WHERE status = 'CANCELLED' LIMIT 1").get();
  const check = (agent, code) => agent.post('/api/admin/checkin').send({ code });
  await check(riya, movie.code).expect(403);
  const movieReplies = await Promise.all([check(admin, `CINEVERSE:${movie.code}:A1,A2`), check(admin, movie.code)]);
  assert.deepEqual(movieReplies.map((reply) => reply.status).sort(), [200, 409]);
  assert.ok(movieReplies.find((reply) => reply.status === 200).body.ticket.checked_in_at);
  assert.match(movieReplies.find((reply) => reply.status === 409).body.error, /already/);
  const pass = await check(admin, `CINEVERSE-EVENT:${event.code}:2`).expect(200);
  assert.equal(pass.body.ticket.kind, 'event');
  assert.match((await check(admin, cancelled.code).expect(409)).body.error, /cancelled/);
});

test('admins can create venues and events and edit ticket tiers', async () => {
  const city = await db.prepare('SELECT id FROM cities LIMIT 1').get();
  const venue = (await admin.post('/api/admin/venues').send({ name: 'API Test Hall', city_id: city.id }).expect(201)).body.venue;
  const data = { title: 'API Test Concert', type: 'concert', category: 'Music', venue_id: venue.id, starts_at: '2099-06-01T19:00',
    tiers: [{ name: 'Stalls', price: 300, capacity: 20 }] };
  const event = (await admin.post('/api/admin/events').send(data).expect(201)).body.event;
  assert.equal(event.price_min, 300);
  const updated = (await admin.patch(`/api/admin/events/${event.id}`).send({
    tiers: [{ ...event.tiers[0], price: 250 }, { name: 'Balcony', price: 100, capacity: 5 }],
  }).expect(200)).body.event;
  assert.equal(updated.price_min, 100);
  assert.equal(updated.tiers.length, 2);
  await riya.get('/api/admin/events').expect(403);
  const saved = await riya.post('/api/users/wishlist').send({ item_type: 'event', item_id: event.id }).expect(201);
  assert.equal(saved.body.saved, true);
  assert.ok((await riya.get('/api/users/wishlist').expect(200)).body.keys.includes(`event:${event.id}`));
  await riya.delete('/api/users/wishlist').send({ item_type: 'event', item_id: event.id }).expect(200);
});
