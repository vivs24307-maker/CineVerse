import { AsyncLocalStorage } from 'node:async_hooks';

// Inside db.transaction(async (tx) => ...) every query must use `tx`. Using `db` there would wait forever on SQLite
// and silently run outside the transaction on PostgreSQL, so both drivers refuse it.
const active = new AsyncLocalStorage();

export const runInTransaction = (db, fn) => active.run(db, fn);

export function insideTransaction(db) {
  if (active.getStore() === db) throw new Error('Use the `tx` argument, not `db`, inside a transaction');
}
