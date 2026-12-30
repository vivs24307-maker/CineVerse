import { createPool, withTransaction } from '../pg/pool.js';
import { runMigrations } from '../pg/migrate.js';
import { insideTransaction, runInTransaction } from './context.js';

const LOCKS = { startup: 724_003, event: 724_004, seats: 724_002 };
const UTC_NOW = "to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')";

/** The few things SQLite and PostgreSQL spell differently. Everything else in the code is plain shared SQL. */
function dialect(sql) {
  return sql
    .replaceAll("datetime('now')", UTC_NOW)
    // SQLite's LIKE ignores case and has no escape character
    .replace(/\bLIKE\s+(@\w+|\?|'[^']*')/g, "ILIKE $1 ESCAPE ''")
    .replace(/\bjson_each\(([\w.]+)\)/g, 'json_array_elements_text($1::json) AS value')
    .replace(/\bjson_array_length\(([\w.]+)\)/g, 'json_array_length($1::json)')
    .replace(/\bGROUP_CONCAT\(DISTINCT (\w+)\)/g, "string_agg(DISTINCT $1, ',')");
}

const cache = new Map();

/** Turns ? and @name placeholders into $1, $2... Text inside quotes is left alone. */
export function translate(sql) {
  let query = cache.get(sql);
  if (!query) {
    const names = [];
    let count = 0;
    const text = dialect(sql).replace(/'(?:[^']|'')*'|\?|@(\w+)/g, (match, name) => {
      if (match === '?') return `$${++count}`;
      if (!name) return match;
      if (!names.includes(name)) names.push(name);
      return `$${names.indexOf(name) + 1}`;
    });
    if (count && names.length) throw new Error('Do not mix ? and @name placeholders in one query');
    query = { text, names };
    if (cache.size < 1000) cache.set(sql, query);
  }
  return query;
}

function statement(sql, run) {
  const { text, names } = translate(sql);
  const query = (params) => {
    if (!names.length) {
      // `.all(params)` where this particular query needed none of the named parameters
      const unused = params.length === 1 && params[0]?.constructor === Object;
      return run(text, unused ? [] : params);
    }
    const missing = names.find((name) => !(name in (params[0] ?? {})));
    if (missing) throw new Error(`Missing query parameter @${missing}`);
    return run(text, names.map((name) => params[0][name]));
  };
  return {
    get: async (...params) => (await query(params)).rows[0],
    all: async (...params) => (await query(params)).rows,
    run: async (...params) => ({ changes: (await query(params)).rowCount }),
  };
}

const CONNECTION_ERRORS = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', '57P03', '08006', '08001']);

/** A sleeping free database can take a few seconds to answer the first connection. */
async function whenAwake(fn, attempts = 5) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const retry = CONNECTION_ERRORS.has(error.code) || /timeout|terminated/i.test(error.message);
      if (!retry || attempt === attempts) throw error;
      console.warn(`Database not reachable yet (${error.code || error.message}), retrying...`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
}

/** PostgreSQL behind the async interface described in src/db.js. Applies pending migrations first. */
export async function openPostgres(url) {
  const pool = createPool(url);
  try {
    await whenAwake(() => runMigrations(pool));
  } catch (error) {
    await pool.end();
    throw error;
  }

  const db = {
    dialect: 'postgres',
    pool,
    prepare: (sql) => statement(sql, async (text, params) => { insideTransaction(db); return pool.query(text, params); }),
    async transaction(fn) {
      insideTransaction(db);
      return withTransaction(pool, (client) => {
        const tx = {
          root: db,
          dialect: 'postgres',
          prepare: (sql) => statement(sql, (text, params) => client.query(text, params)),
          transaction: async (inner) => inner(tx),
          /** Waits for other transactions holding the same lock; released automatically at the end. */
          lock: (name, id = 0) => client.query('SELECT pg_advisory_xact_lock($1::int, $2::int)', [LOCKS[name], id]),
        };
        return runInTransaction(db, () => fn(tx));
      });
    },
    async truncate(tables) {
      await pool.query(`TRUNCATE ${tables.join(', ')} RESTART IDENTITY CASCADE`);
    },
    close: () => pool.end(),
  };
  return db;
}
