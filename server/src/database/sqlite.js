import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { insideTransaction, runInTransaction } from './context.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone         TEXT,
  password_hash TEXT NOT NULL,
  plan          TEXT NOT NULL DEFAULT 'Basic' CHECK (plan IN ('Basic','Premium')),
  plan_expires  TEXT,
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  city_id       INTEGER REFERENCES cities(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cities (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  name  TEXT NOT NULL UNIQUE,
  slug  TEXT NOT NULL UNIQUE,
  state TEXT
);

CREATE TABLE IF NOT EXISTS theatres (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  city_id   INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,
  brand     TEXT NOT NULL,
  address   TEXT,
  amenities TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS screens (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  theatre_id INTEGER NOT NULL REFERENCES theatres(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  format     TEXT NOT NULL DEFAULT '2D',
  layout     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS movies (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT NOT NULL,
  slug         TEXT NOT NULL UNIQUE,
  genres       TEXT NOT NULL DEFAULT '[]',
  languages    TEXT NOT NULL DEFAULT '[]',
  duration_min INTEGER NOT NULL DEFAULT 120,
  certificate  TEXT NOT NULL DEFAULT 'UA',
  release_date TEXT,
  description  TEXT,
  director     TEXT,
  cast_list    TEXT NOT NULL DEFAULT '[]',
  poster_url   TEXT,
  backdrop_url TEXT,
  trailer_url  TEXT,
  status       TEXT NOT NULL DEFAULT 'now_showing' CHECK (status IN ('now_showing','coming_soon','archived')),
  tagline      TEXT,
  featured     INTEGER NOT NULL DEFAULT 0,   -- the headline film: first on the home page, most shows
  has_3d       INTEGER NOT NULL DEFAULT 0,   -- also released in 3D
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- "Interested" / saved items: films and events a user wants to keep an eye on
CREATE TABLE IF NOT EXISTS saved_items (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('movie','event')),
  item_id    INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, kind, item_id)
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS shows (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  movie_id   INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  screen_id  INTEGER NOT NULL REFERENCES screens(id) ON DELETE CASCADE,
  starts_at  TEXT NOT NULL,           -- local time, 'YYYY-MM-DDTHH:MM'
  language   TEXT NOT NULL,
  format     TEXT NOT NULL DEFAULT '2D',
  price_factor REAL NOT NULL DEFAULT 1.0,
  UNIQUE (screen_id, starts_at)
);
CREATE INDEX IF NOT EXISTS idx_shows_movie ON shows(movie_id, starts_at);

CREATE TABLE IF NOT EXISTS seat_holds (
  show_id    INTEGER NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
  seat_id    TEXT NOT NULL,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,        -- epoch ms
  PRIMARY KEY (show_id, seat_id)
);

CREATE TABLE IF NOT EXISTS bookings (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  code            TEXT NOT NULL UNIQUE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  show_id         INTEGER NOT NULL REFERENCES shows(id),
  seats           TEXT NOT NULL,      -- JSON [{id, category, price}]
  food            TEXT NOT NULL DEFAULT '[]',
  ticket_amount   REAL NOT NULL,
  food_amount     REAL NOT NULL DEFAULT 0,
  convenience_fee REAL NOT NULL DEFAULT 0,
  discount        REAL NOT NULL DEFAULT 0,
  total           REAL NOT NULL,
  coupon_code     TEXT,
  payment_method  TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED','CANCELLED')),
  refund_amount   REAL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  cancelled_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id, created_at);

-- One row per sold seat; the primary key is what makes double booking impossible.
CREATE TABLE IF NOT EXISTS booked_seats (
  show_id    INTEGER NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
  seat_id    TEXT NOT NULL,
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  PRIMARY KEY (show_id, seat_id)
);

CREATE TABLE IF NOT EXISTS reviews (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  movie_id   INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 10),
  comment    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (movie_id, user_id)
);

CREATE TABLE IF NOT EXISTS coupons (
  code         TEXT PRIMARY KEY COLLATE NOCASE,
  description  TEXT NOT NULL,
  type         TEXT NOT NULL CHECK (type IN ('PERCENT','FLAT')),
  value        REAL NOT NULL,
  max_discount REAL,
  min_amount   REAL NOT NULL DEFAULT 0,
  active       INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS food_items (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  name     TEXT NOT NULL,
  category TEXT NOT NULL,
  price    REAL NOT NULL,
  emoji    TEXT,
  veg      INTEGER NOT NULL DEFAULT 1
);

-- Phase 3: District-style generic venues, events, ticket tiers, and event bookings
CREATE TABLE IF NOT EXISTS venues (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  city_id       INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  area          TEXT,
  address       TEXT,
  category      TEXT NOT NULL DEFAULT 'arena',
  amenities     TEXT NOT NULL DEFAULT '[]',
  rating        REAL NOT NULL DEFAULT 4.5,
  price_for_two INTEGER
);

CREATE TABLE IF NOT EXISTS events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  title          TEXT NOT NULL,
  slug           TEXT NOT NULL UNIQUE,
  type           TEXT NOT NULL CHECK (type IN ('concert','comedy','sports','play','dining','activity')),
  category       TEXT NOT NULL,
  city_id        INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  venue_id       INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  artist_or_host TEXT,
  description    TEXT,
  tagline        TEXT,
  duration_min   INTEGER NOT NULL DEFAULT 120,
  age_limit      TEXT NOT NULL DEFAULT 'All ages',
  poster_url     TEXT,
  backdrop_url   TEXT,
  starts_at      TEXT NOT NULL,
  price_min      REAL NOT NULL DEFAULT 0,
  featured       INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming','sold_out','archived')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_events_city_type ON events(city_id, type, starts_at);

CREATE TABLE IF NOT EXISTS event_tiers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id    INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT,
  price       REAL NOT NULL,
  capacity    INTEGER NOT NULL DEFAULT 100,
  sold        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS event_bookings (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  code            TEXT NOT NULL UNIQUE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id        INTEGER NOT NULL REFERENCES events(id),
  tier_id         INTEGER NOT NULL REFERENCES event_tiers(id),
  quantity        INTEGER NOT NULL CHECK (quantity > 0),
  slot_time       TEXT,
  ticket_amount   REAL NOT NULL,
  convenience_fee REAL NOT NULL DEFAULT 0,
  discount        REAL NOT NULL DEFAULT 0,
  total           REAL NOT NULL,
  coupon_code     TEXT,
  payment_method  TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED','CANCELLED')),
  refund_amount   REAL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  cancelled_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_event_bookings_user ON event_bookings(user_id, created_at);
`;

/** Databases created by an earlier version get the newer columns added in place. */
function migrate(db) {
  const columns = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  for (const table of ['bookings', 'event_bookings']) {
    if (!columns(table).includes('checked_in_at')) db.exec(`ALTER TABLE ${table} ADD COLUMN checked_in_at TEXT`);
  }
  const movieCols = columns('movies');
  if (!movieCols.includes('tmdb_id')) db.exec('ALTER TABLE movies ADD COLUMN tmdb_id INTEGER');
  if (!movieCols.includes('tmdb_region')) db.exec('ALTER TABLE movies ADD COLUMN tmdb_region TEXT');
  if (!movieCols.includes('tmdb_current')) db.exec('ALTER TABLE movies ADD COLUMN tmdb_current INTEGER NOT NULL DEFAULT 1');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_movies_tmdb ON movies(tmdb_id)');
  if (!movieCols.includes('tagline')) db.exec('ALTER TABLE movies ADD COLUMN tagline TEXT');
  if (!movieCols.includes('featured')) db.exec('ALTER TABLE movies ADD COLUMN featured INTEGER NOT NULL DEFAULT 0');
  if (!movieCols.includes('has_3d')) db.exec('ALTER TABLE movies ADD COLUMN has_3d INTEGER NOT NULL DEFAULT 0');
}

/**
 * SQLite behind the async interface described in src/db.js.
 * There is one connection, so everything goes through a queue: while a transaction is awaiting something,
 * other requests wait instead of accidentally joining it.
 */
export function openSqlite(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new Database(file);
  raw.pragma('journal_mode = WAL');
  raw.pragma('foreign_keys = ON');
  raw.exec(SCHEMA);
  migrate(raw);

  let queue = Promise.resolve();
  const enqueue = (fn) => {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
  };

  const statement = (sql, run) => ({
    get: async (...params) => run(() => raw.prepare(sql).get(...params)),
    all: async (...params) => run(() => raw.prepare(sql).all(...params)),
    run: async (...params) => run(() => ({ changes: raw.prepare(sql).run(...params).changes })),
  });

  const db = {
    dialect: 'sqlite',
    prepare: (sql) => statement(sql, (fn) => { insideTransaction(db); return enqueue(fn); }),
    async transaction(fn) {
      insideTransaction(db);
      return enqueue(async () => {
        raw.exec('BEGIN IMMEDIATE');
        try {
          const result = await runInTransaction(db, () => fn(tx));
          raw.exec('COMMIT');
          return result;
        } catch (error) {
          if (raw.inTransaction) raw.exec('ROLLBACK');
          throw error;
        }
      });
    },
    /** Runs a synchronous function on the raw connection, never in the middle of someone's transaction. */
    async exclusive(fn) {
      insideTransaction(db);
      return enqueue(() => fn(raw));
    },
    async truncate(tables) {
      await db.exclusive((r) => r.transaction(() => {
        for (const table of tables) r.prepare(`DELETE FROM ${table}`).run();
        r.prepare('DELETE FROM sqlite_sequence').run();
      })());
    },
    async close() {
      await enqueue(() => raw.close());
    },
  };
  const tx = {
    root: db,
    dialect: 'sqlite',
    prepare: (sql) => statement(sql, (fn) => fn()),
    transaction: async (fn) => fn(tx),
    lock: async () => {}, // the whole database is locked already
  };
  return db;
}
