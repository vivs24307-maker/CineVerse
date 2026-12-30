import pg from 'pg';

// Ids, COUNT(*) and epoch-ms columns are BIGINT, sums and averages NUMERIC. pg returns both as strings; all of ours
// fit in a JS number.
const NUMBERS = new Set([20, 1700]);
const types = {
  getTypeParser: (oid, format) => (NUMBERS.has(oid) && format !== 'binary' ? Number : pg.types.getTypeParser(oid, format)),
};

export function createPool(connectionString, options = {}) {
  if (!connectionString) throw new Error('A PostgreSQL connection string is required');
  const pool = new pg.Pool({
    connectionString, types, max: 10, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 15_000, ...options,
  });
  // A sleeping database (Neon) drops idle connections. Without a listener that would crash the process.
  pool.on('error', (error) => console.error('Idle PostgreSQL connection lost:', error.message));
  return pool;
}

/** Runs fn(client) in a transaction. READ COMMITTED matters: reads made after waiting for a lock see fresh rows. */
export async function withTransaction(pool, fn) {
  const client = await pool.connect();
  let broken;
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError) => { broken = rollbackError; });
    throw error;
  } finally {
    client.release(broken);
  }
}
