import { config } from '../config.js';
import { getMeta, setMeta } from '../db.js';
import { conflict } from './errors.js';
import { syncTmdbMovies } from './tmdb.js';

const lastSyncKey = 'tmdb_india_last_success_at';
const activeSyncs = new WeakSet();

export function catalogueSyncStatus(db) {
  return {
    configured: Boolean(config.tmdbApiKey),
    intervalHours: config.tmdbSyncHours,
    running: activeSyncs.has(db),
    lastSuccessfulSync: getMeta(db, lastSyncKey),
  };
}

export async function refreshCatalogue(db, options = {}) {
  if (activeSyncs.has(db)) throw conflict('A catalogue refresh is already running');
  activeSyncs.add(db);
  try {
    const result = await syncTmdbMovies(db, options);
    if ((options.region || 'IN') === 'IN') setMeta(db, lastSyncKey, new Date().toISOString());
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
  async function refreshIfDue() {
    const lastSuccess = Date.parse(getMeta(db, lastSyncKey));
    if (Date.now() - lastSuccess < intervalMs || activeSyncs.has(db)) return;
    try {
      const { inserted, updated } = await refreshCatalogue(db, { apiKey, region: 'IN', limit: 20 });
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
