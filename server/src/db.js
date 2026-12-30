import { config } from './config.js';
import { openPostgres } from './database/postgres.js';
import { openSqlite } from './database/sqlite.js';

/**
 * One async database interface with two drivers: PostgreSQL when DATABASE_URL is set, otherwise a local SQLite file.
 *
 *   await db.prepare('SELECT * FROM movies WHERE id = ?').get(id)      first row or undefined
 *   await db.prepare('... WHERE city_id = @city').all({ city })        all rows
 *   await db.prepare('UPDATE ...').run(...)                            { changes }
 *   await db.prepare('INSERT ... RETURNING id').get(...)               new row's id
 *   await db.transaction(async (tx) => { ... })                        use tx, not db, inside
 *   await tx.lock('event', id)                                         wait for others working on the same thing
 *
 * Write SQL that both understand; the few spelling differences are translated in database/postgres.js.
 * Watch out for NULLs when sorting: say NULLS LAST, because the two databases disagree on the default.
 */
export const openDb = (file = config.dbFile) => openSqlite(file);

export const db = config.databaseUrl
  ? await openPostgres(config.databaseUrl)
  : openDb(config.isTest ? ':memory:' : config.dbFile);

export async function getMeta(db, key) {
  return (await db.prepare('SELECT value FROM meta WHERE key = ?').get(key))?.value ?? null;
}

export async function setMeta(db, key, value) {
  await db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

/** Parse JSON columns on a row. */
export function parseJson(row, ...cols) {
  if (!row) return row;
  for (const c of cols) {
    if (typeof row[c] === 'string') {
      try { row[c] = JSON.parse(row[c]); } catch { /* leave as is */ }
    }
  }
  return row;
}
