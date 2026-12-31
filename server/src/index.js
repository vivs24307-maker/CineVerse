import { createCatalogueCheck } from './lib/catalogueSync.js';
import { createApp } from './app.js';
import { config } from './config.js';
import { db } from './db.js';
import { rollEventsForward, seed } from './seed.js';
import { ensureShows } from './lib/shows.js';
import { notifySeats, startSeatEvents, stopSeatEvents, watchedShows } from './lib/events.js';
import { seatInventory } from './lib/seatInventory.js';
import { ensureFirstAdmin } from './lib/firstAdmin.js';

await startSeatEvents();

// Catch up on everything that should have happened while the server was asleep. One transaction behind one lock, so
// the old and the new server of a deploy cannot do it at the same time.
await db.transaction(async (tx) => {
  await tx.lock('startup');
  if (await seed(tx)) console.log('🌱 Fresh database seeded with demo data');
  const added = await ensureShows(tx);
  const rolled = await rollEventsForward(tx);
  await ensureFirstAdmin(tx, { email: config.adminEmail, password: config.adminPassword });
  if (rolled) console.log(`📅 Moved ${rolled} past events to their next date`);
  if (added) console.log(`🎬 Scheduled ${added} new shows`);
});
// Expired holds never block a seat (every read and hold ignores them), so the sweep only has to refresh seat maps
// that are open right now. With nobody watching it makes no query, which lets a serverless database go to sleep.
await seatInventory.expireHolds();

const checkCatalogue = createCatalogueCheck(db);
void checkCatalogue();
const app = createApp({ checkCatalogue });

// Housekeeping: keep the programme 7 days ahead and release expired seat holds.
setInterval(async () => {
  if (Date.now() - (app.locals.lastRequestAt ?? 0) > 60 * 60 * 1000) return; // nobody around: leave the database asleep
  try {
    await ensureShows(db);
    await rollEventsForward(db);
  } catch (error) {
    console.error('Could not update the programme:', error);
  }
}, 60 * 60 * 1000).unref();
setInterval(() => {
  const watched = watchedShows();
  if (!watched.length) return;
  seatInventory.expireHolds(watched).then((shows) => shows.forEach(notifySeats)).catch((error) => console.error('Could not expire seat holds:', error));
}, 30_000).unref();

const server = app.listen(config.port, () => {
  console.log(`🍿 CineVerse API running on http://localhost:${config.port}`);
});

function shutdown() {
  stopSeatEvents();
  server.close();
  server.closeAllConnections();
  void db.close();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
