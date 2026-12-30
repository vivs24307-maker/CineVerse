import { startCatalogueSync } from './lib/catalogueSync.js';
import { createApp } from './app.js';
import { config } from './config.js';
import { db } from './db.js';
import { rollEventsForward, seed } from './seed.js';
import { ensureShows } from './lib/shows.js';
import { notifySeats, startSeatEvents, stopSeatEvents, watchedShows } from './lib/events.js';
import { seatInventory } from './lib/seatInventory.js';

await startSeatEvents();

if (seed(db)) console.log('🌱 Fresh database seeded with demo data');
const added = ensureShows(db);
const rolled = rollEventsForward(db);
if (rolled) console.log(`📅 Moved ${rolled} past events to their next date`);
if (added) console.log(`🎬 Scheduled ${added} new shows`);

// Housekeeping: keep the programme 7 days ahead and release expired seat holds.
setInterval(() => { ensureShows(db); rollEventsForward(db); }, 60 * 60 * 1000).unref();
// Expired holds never block a seat (every read and hold ignores them), so the sweep only has to refresh seat maps
// that are open right now. With nobody watching it makes no query, which lets a serverless database go to sleep.
await seatInventory.expireHolds();
setInterval(() => {
  const watched = watchedShows();
  if (!watched.length) return;
  seatInventory.expireHolds(watched).then((shows) => shows.forEach(notifySeats)).catch((error) => console.error('Could not expire seat holds:', error));
}, 30_000).unref();

const stopCatalogueSync = startCatalogueSync(db);
const server = createApp().listen(config.port, () => {
  console.log(`🍿 CineVerse API running on http://localhost:${config.port}`);
});

function shutdown() {
  stopCatalogueSync();
  stopSeatEvents();
  server.close();
  server.closeAllConnections();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
