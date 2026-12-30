import { config } from '../config.js';
import { getMeta, setMeta } from '../db.js';
import { conflict } from './errors.js';
import { syncTmdbMovies } from './tmdb.js';

const lastSyncKey = 'tmdb_india_last_success_at';
const activeSyncs = new WeakSet();

export async function catalogueSyncStatus(db) {
  return {
    configured: Boolean(config.tmdbApiKey),
    intervalHours: config.tmdbSyncHours,
    running: activeSyncs.has(db),
    lastSuccessfulSync: await getMeta(db, lastSyncKey),
  };
}

export async function refreshCatalogue(db, options = {}) {
  if (activeSyncs.has(db)) throw conflict('A catalogue refresh is already running');
  activeSyncs.add(db);
  try {
    const result = await syncTmdbMovies(db, options);
    if ((options.region || 'IN') === 'IN') await setMeta(db, lastSyncKey, new Date().toISOString());
    return result;
  } finally {
    activeSyncs.delete(db);
  }
}

export function startCatalogueSync(db, {
  apiKey = config.tmdbApiKey, intervalHours = config.tmdbSyncHours, logger = console,
} = {}) {
  if (!apiKey || !intervalHours) return () => {};
  const intervalMs = intervalHours * 3_600_000;
  let nextCheck = 0;
  async function refreshIfDue() {
    // Remember when the next refresh is due instead of asking the database every time (that would keep it awake)
    if (Date.now() < nextCheck || activeSyncs.has(db)) return;
    try {
      const lastSuccess = Date.parse(await getMeta(db, lastSyncKey));
      if (Date.now() - lastSuccess < intervalMs) {
        nextCheck = lastSuccess + intervalMs;
        return;
      }
      const { inserted, updated } = await refreshCatalogue(db, { apiKey, region: 'IN', limit: 20 });
      nextCheck = Date.now() + intervalMs;
      logger.log(`TMDB India catalogue refreshed (${inserted} new, ${updated} updated)`);
    } catch (error) {
      logger.warn(`TMDB catalogue refresh failed: ${error.message}`);
    }
  }
  const timer = setInterval(refreshIfDue, Math.min(intervalMs, 15 * 60_000));
  timer.unref();
  void refreshIfDue();
  return () => clearInterval(timer);
}
