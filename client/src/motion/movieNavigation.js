const catalogues = new Map();
const positions = new Map();

export function recentCatalogue(key, data) {
  if (data) {
    catalogues.delete(key);
    catalogues.set(key, data);
    if (catalogues.size > 12) catalogues.delete(catalogues.keys().next().value);
  }
  return catalogues.get(key);
}

export function movieLinkState(movie, location) {
  positions.set(location.key, window.scrollY);
  if (positions.size > 20) positions.delete(positions.keys().next().value);
  return { motionMovie: movie, posterKey: location.key, motionRoute: true };
}

export const cataloguePosition = (key) => positions.get(key);
export const posterLayoutId = (key, slug) => key ? `movie-poster-${key}-${slug}` : undefined;
