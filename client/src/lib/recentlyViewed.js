import { useEffect } from 'react';

const key = 'cineverse_recently_viewed';
const limit = 8;

export function readRecentlyViewed() {
  try {
    const entries = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(entries) ? entries.filter((item) =>
      ['movie', 'event'].includes(item?.kind) && typeof item.slug === 'string' && typeof item.title === 'string').slice(0, limit) : [];
  } catch {
    return [];
  }
}

export function useRecentlyViewed(kind, item) {
  const { slug, title, poster_url: poster } = item || {};
  useEffect(() => {
    if (!slug || !title) return;
    const entries = readRecentlyViewed().filter((entry) => entry.kind !== kind || entry.slug !== slug);
    try {
      localStorage.setItem(key, JSON.stringify([{ kind, slug, title, poster }, ...entries].slice(0, limit)));
    } catch {
      // Storage may be disabled.
    }
  }, [kind, slug, title, poster]);
}
