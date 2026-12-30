process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const { openDb } = await import('../src/db.js');
const { translate } = await import('../src/database/postgres.js');
const { ensureFirstAdmin } = await import('../src/lib/firstAdmin.js');
const { resolveDatabaseUrl } = await import('../src/config.js');
const quiet = { log() {}, warn() {} };

test('SQL is translated to PostgreSQL without touching quoted text', () => {
  assert.deepEqual(translate("SELECT '?@x' WHERE a = ? AND b = ?"), { text: "SELECT '?@x' WHERE a = $1 AND b = $2", names: [] });
  assert.deepEqual(translate('a = @city OR b = @q OR c = @city'), { text: 'a = $1 OR b = $2 OR c = $1', names: ['city', 'q'] });
  assert.equal(translate("t LIKE @q AND f LIKE 'IMAX%'").text, "t ILIKE $1 ESCAPE '' AND f ILIKE 'IMAX%' ESCAPE ''");
  assert.throws(() => translate('a = ? AND b = @c'), /mix/);
});

test('a transaction is atomic and other queries wait for it', async () => {
  const db = openDb(':memory:');
  const count = async () => (await db.prepare('SELECT COUNT(*) AS n FROM meta').get()).n;
  const failing = db.transaction(async (tx) => {
    await tx.prepare("INSERT INTO meta VALUES ('a', '1')").run();
    await new Promise((resolve) => setTimeout(resolve, 20));
    throw new Error('rolled back');
  });
  const outside = db.prepare("INSERT INTO meta VALUES ('b', '1')").run(); // must not be undone by the rollback
  await assert.rejects(failing, /rolled back/);
  await outside;
  assert.equal(await count(), 1);
  // Using db instead of tx would hang forever: it must fail loudly instead
  await assert.rejects(db.transaction(() => db.prepare('SELECT 1').get()), /tx/);
  assert.equal(await count(), 1);
  await db.close();
});

test('the first admin is created once and never takes over an existing account', async () => {
  const db = openDb(':memory:');
  const role = async (email) => (await db.prepare('SELECT role FROM users WHERE email = ?').get(email))?.role;
  assert.equal(await ensureFirstAdmin(db, { email: '', password: '' }, quiet), false);
  await assert.rejects(ensureFirstAdmin(db, { email: 'boss@test.com', password: 'short' }, quiet), /ADMIN_PASSWORD/);
  assert.equal(await ensureFirstAdmin(db, { email: 'boss@test.com', password: 'longenough1' }, quiet), true);
  assert.equal(await role('boss@test.com'), 'admin');
  assert.equal(await ensureFirstAdmin(db, { email: 'boss@test.com', password: 'different123' }, quiet), false);
  await db.prepare("INSERT INTO users (name, email, password_hash) VALUES ('X', 'taken@test.com', 'x')").run();
  assert.equal(await ensureFirstAdmin(db, { email: 'taken@test.com', password: 'longenough1' }, quiet), false);
  assert.equal(await role('taken@test.com'), 'user');
  await db.close();
});

test('production needs an explicit database and tests never use DATABASE_URL', () => {
  assert.throws(() => resolveDatabaseUrl({ NODE_ENV: 'production' }), /DATABASE_URL/);
  assert.equal(resolveDatabaseUrl({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x' }), 'postgres://x');
  assert.equal(resolveDatabaseUrl({ NODE_ENV: 'production', DB_FILE: '/data/a.db' }), '');
  assert.equal(resolveDatabaseUrl({}), '');
  assert.equal(resolveDatabaseUrl({ NODE_ENV: 'test', DATABASE_URL: 'postgres://live' }), '');
});

// A forgotten `await` gives a promise, which is always truthy: easy to write and easy to miss.
test('every query in the server code is awaited', () => {
  const src = path.join(import.meta.dirname, '..', 'src');
  const forgotten = [];
  for (const file of fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js') && !/^(database|pg)\b|seatInventory/.test(f))) {
    const code = fs.readFileSync(path.join(src, file), 'utf8');
    for (const match of code.matchAll(/\b(?:db|tx)\s*\.(?:prepare|transaction)\(/g)) {
      const before = code.slice(0, match.index);
      if (!/(?:await|return|=>)\s*\(?\s*$/.test(before)) forgotten.push(`${file}:${before.split('\n').length}`);
    }
  }
  assert.deepEqual(forgotten, []);
});
