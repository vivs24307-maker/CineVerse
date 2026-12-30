// Runs the complete API suite (api.test.js) a second time, on PostgreSQL, in a throwaway schema.
import { after, test } from 'node:test';
import { createPool } from '../src/pg/pool.js';

const url = process.env.TEST_DATABASE_URL;

if (!url) {
  test('API on PostgreSQL', { skip: 'TEST_DATABASE_URL is not set' }, () => {});
} else {
  const schema = `test_api_${process.pid}`;
  const admin = createPool(url, { max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const scoped = new URL(url);
  scoped.searchParams.set('options', `-c search_path=${schema}`);
  process.env.NODE_ENV = 'test';
  process.env.TEST_APP_DATABASE_URL = scoped.href;
  await import('./api.test.js');
  const { db } = await import('../src/db.js');
  if (db.dialect !== 'postgres') throw new Error('These tests must run on PostgreSQL');
  after(async () => {
    await db.close();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
}
