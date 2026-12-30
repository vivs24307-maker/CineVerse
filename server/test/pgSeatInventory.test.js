// Seat locking against a REAL PostgreSQL database. Skipped unless TEST_DATABASE_URL is set, e.g.
//   TEST_DATABASE_URL=postgres://cineverse:cineverse@localhost:5432/cineverse_test npm test
// Everything runs in its own temporary schema, which is dropped afterwards.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { createPool, withTransaction } from '../src/pg/pool.js';
import { runMigrations } from '../src/pg/migrate.js';
import { createPostgresSeatInventory } from '../src/pg/seatInventory.js';

const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const USERS = 50;

describe('PostgreSQL seat inventory', { skip: url ? false : 'TEST_DATABASE_URL is not set' }, () => {
  const schema = `test_seats_${process.pid}`;
  let admin;
  let pool;
  let seats;
  let showId;
  let otherShow;
  let users;
  let codes = 0;

  const insert = async (sql, params) => (await pool.query(`${sql} RETURNING id`, params)).rows[0].id;
  const order = (userId, seatIds, show = showId) => ({
    code: `CV${++codes}`, showId: show, userId, seatIds, method: 'UPI',
    q: { seats: seatIds.map((id) => ({ id })), food: [], ticketAmount: 400, foodAmount: 0, convenienceFee: 35.4, discount: 0, total: 435.4, couponCode: null },
  });
  const heldRows = async (show = showId) => (await pool.query('SELECT seat_id, user_id FROM seat_holds WHERE show_id = $1 ORDER BY seat_id', [show])).rows;
  const bookedRows = async (show = showId) => (await pool.query('SELECT seat_id, booking_id FROM booked_seats WHERE show_id = $1 ORDER BY seat_id', [show])).rows;
  const is409 = (error) => error.status === 409;
  const outcome = (promise) => promise.then((value) => ({ ok: true, value }), (error) => ({ ok: false, error }));

  before(async () => {
    admin = createPool(url, { max: 1 });
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = createPool(url, { options: `-c search_path=${schema}` });
    // Two servers starting together must not both apply the schema
    const runs = await Promise.all([runMigrations(pool), runMigrations(pool)]);
    assert.deepEqual(runs.map((r) => r.length).sort(), [0, 1]);
    seats = createPostgresSeatInventory(pool);

    const city = await insert("INSERT INTO cities (name, slug) VALUES ('Mumbai', 'mumbai')");
    const theatre = await insert("INSERT INTO theatres (city_id, name, brand) VALUES ($1, 'Test', 'PVR')", [city]);
    const screen = await insert("INSERT INTO screens (theatre_id, name, layout) VALUES ($1, 'Audi 1', '{}')", [theatre]);
    const movie = await insert("INSERT INTO movies (title, slug) VALUES ('Film', 'film')");
    const addShow = (at) => insert("INSERT INTO shows (movie_id, screen_id, starts_at, language) VALUES ($1, $2, $3, 'Hindi')", [movie, screen, at]);
    showId = await addShow('2099-01-01T18:00');
    otherShow = await addShow('2099-01-01T21:00');
    users = [];
    for (let i = 0; i < USERS; i++) users.push(await insert("INSERT INTO users (name, email, password_hash) VALUES ('U', $1, 'x')", [`u${i}@test.com`]));
  });

  beforeEach(async () => {
    if (pool) await pool.query('TRUNCATE seat_holds, booked_seats, bookings RESTART IDENTITY CASCADE');
  });

  after(async () => {
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.end();
  });

  test('50 users grab the same seat at once: exactly one wins, the rest get a 409', async () => {
    const results = await Promise.all(users.map((id) => outcome(seats.holdSeats(showId, id, ['A1'], MINUTE))));
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.ok(results.filter((r) => !r.ok).every((r) => is409(r.error)));
    assert.equal((await heldRows()).length, 1);
  });

  test('overlapping selections are all-or-nothing', async () => {
    const results = await Promise.all(users.map((id, i) => outcome(seats.holdSeats(showId, id, i % 2 ? ['A1', 'A2'] : ['A2', 'A1', 'A3'], MINUTE))));
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(new Set((await heldRows()).map((r) => r.user_id)).size, 1);
  });

  test('one user changing seats from two tabs ends with one complete selection', async () => {
    for (let round = 0; round < 15; round++) {
      await Promise.all([seats.holdSeats(showId, users[0], ['A1', 'A2'], MINUTE), seats.holdSeats(showId, users[0], ['B1', 'B2', 'B3'], MINUTE)]);
      const held = (await heldRows()).map((r) => r.seat_id).join();
      assert.ok(['A1,A2', 'B1,B2,B3'].includes(held), `mixed selection: ${held}`);
    }
  });

  test('a hold racing a slow checkout cannot take the seat, even after the first hold runs out', async () => {
    // The checkout is slowed down so its own hold expires while it is still writing the booking
    await pool.query(`CREATE FUNCTION slow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.6); RETURN NEW; END $$;
      CREATE TRIGGER slow BEFORE INSERT ON bookings FOR EACH ROW EXECUTE FUNCTION slow()`);
    try {
      await seats.holdSeats(showId, users[0], ['A1'], 300);
      const checkout = seats.confirmBooking(order(users[0], ['A1']));
      await sleep(400);
      const rival = await outcome(seats.holdSeats(showId, users[1], ['A1'], MINUTE));
      assert.ok(await checkout);
      assert.ok(!rival.ok && is409(rival.error), 'the rival must not hold a seat that was just sold');
      assert.equal((await bookedRows()).length, 1);
      assert.equal((await heldRows()).length, 0);
    } finally {
      await pool.query('DROP TRIGGER slow ON bookings; DROP FUNCTION slow()');
    }
  });

  test('a hold that expires while checkout waits for the lock is rejected', async () => {
    await seats.holdSeats(showId, users[0], ['A1'], 300);
    const { promise: released, resolve: release } = Promise.withResolvers();
    const blocker = withTransaction(pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(724002, $1::int)', [showId]);
      await released;
    });
    await sleep(50);
    const checkout = outcome(seats.confirmBooking(order(users[0], ['A1']))); // starts while the hold is still valid
    await sleep(500);
    release();
    await blocker;
    const result = await checkout;
    assert.ok(!result.ok && is409(result.error));
    assert.equal((await bookedRows()).length, 0);
  });

  test('double-clicking pay makes one booking', async () => {
    await seats.holdSeats(showId, users[0], ['A1', 'A2'], MINUTE);
    const results = await Promise.all([1, 2, 3].map(() => outcome(seats.confirmBooking(order(users[0], ['A1', 'A2'])))));
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.ok(results.filter((r) => !r.ok).every((r) => is409(r.error)));
    assert.equal((await pool.query('SELECT count(*) AS n FROM bookings')).rows[0].n, 1);
  });

  test('releasing seats while paying never leaves half a booking', async () => {
    for (let round = 0; round < 15; round++) {
      const seat = `C${round + 1}`;
      await seats.holdSeats(showId, users[0], [seat], MINUTE);
      const [paid] = await Promise.all([outcome(seats.confirmBooking(order(users[0], [seat]))), seats.releaseHold(showId, users[0])]);
      if (!paid.ok) assert.ok(is409(paid.error));
      assert.equal((await bookedRows()).filter((r) => r.seat_id === seat).length, paid.ok ? 1 : 0);
      assert.equal((await heldRows()).length, 0);
    }
  });

  test('cancelling frees the seat once, and the next person can book it', async () => {
    await seats.holdSeats(showId, users[0], ['A1'], MINUTE);
    const id = await seats.confirmBooking(order(users[0], ['A1']));
    assert.deepEqual((await seats.availability(showId, users[1])).booked, ['A1']);
    const results = await Promise.all([outcome(seats.cancelBooking(id, 320)), outcome(seats.cancelBooking(id, 320))]);
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.ok(is409(results.find((r) => !r.ok).error));
    await seats.holdSeats(showId, users[1], ['A1'], MINUTE);
    assert.ok(await seats.confirmBooking(order(users[1], ['A1'])));
  });

  test('availability separates sold seats, my seats and other people\'s seats', async () => {
    await seats.holdSeats(showId, users[0], ['A1'], MINUTE);
    await seats.holdSeats(showId, users[1], ['B1'], MINUTE);
    await seats.holdSeats(showId, users[2], ['C1'], 1);
    await sleep(20);
    const view = await seats.availability(showId, users[0]);
    assert.deepEqual(view.booked, []);
    assert.deepEqual(view.heldByOthers, ['B1']); // the expired C1 no longer counts
    assert.equal(view.mine[0].seat_id, 'A1');
    assert.equal(typeof view.mine[0].expires_at, 'number');
  });

  test('the sweep only touches requested shows and only expired holds', async () => {
    await seats.holdSeats(showId, users[1], ['B1'], MINUTE); // first: a new hold also clears expired ones on its show
    await seats.holdSeats(showId, users[0], ['A1'], 1);
    await seats.holdSeats(otherShow, users[0], ['A1'], 1);
    await sleep(20);
    assert.deepEqual(await seats.expireHolds([]), []);
    assert.deepEqual(await seats.expireHolds([showId]), [showId]);
    assert.deepEqual((await heldRows()).map((r) => r.seat_id), ['B1']);
    assert.equal((await heldRows(otherShow)).length, 1);
    assert.deepEqual(await seats.expireHolds(), [otherShow]); // no filter = the catch-up at startup
    assert.deepEqual(await seats.expireHolds(), []);
  });

  test('unexpected database errors are not disguised as seat conflicts', async () => {
    await seats.holdSeats(showId, users[0], ['A1'], MINUTE);
    const first = order(users[0], ['A1']);
    await seats.confirmBooking(first);
    await seats.holdSeats(showId, users[1], ['A2'], MINUTE);
    await assert.rejects(seats.confirmBooking({ ...order(users[1], ['A2']), code: first.code }), (e) => e.code === '23505' && !e.status);
    assert.equal((await heldRows()).length, 1); // rolled back: the hold is still there
  });

  test('emails and coupon codes stay case-insensitive, as in SQLite', async () => {
    await assert.rejects(pool.query("INSERT INTO users (name, email, password_hash) VALUES ('X', 'U0@TEST.com', 'x')"), { code: '23505' });
    const coupon = "INSERT INTO coupons (code, description, type, value) VALUES ($1, 'd', 'FLAT', 10)";
    await pool.query(coupon, ['CINE100']);
    await assert.rejects(pool.query(coupon, ['cine100']), { code: '23505' });
  });
});
