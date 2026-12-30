import { config } from '../config.js';
import { badRequest } from './errors.js';
import { ensureShows } from './shows.js';

const TMDB_BASE = 'https://api.themoviedb.org/3';
const IMG_POSTER = 'https://image.tmdb.org/t/p/w500';
const IMG_BACKDROP = 'https://image.tmdb.org/t/p/w1280';

const LANG_NAMES = {
  hi: 'Hindi',
  en: 'English',
  ta: 'Tamil',
  te: 'Telugu',
  ml: 'Malayalam',
  kn: 'Kannada',
  mr: 'Marathi',
  pa: 'Punjabi',
  bn: 'Bengali',
};

const slugify = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '-');

/** Upsert a normalized list of movie objects into the database and schedule shows for now_showing films. */
export async function upsertMoviesToDb(db, movies, region = 'IN') {
  let inserted = 0;
  let updated = 0;

  const insertSql = `
    INSERT INTO movies (title, slug, genres, languages, duration_min, certificate, release_date, description,
                        director, cast_list, poster_url, backdrop_url, trailer_url, status, tagline, featured, has_3d, tmdb_id, tmdb_region)
    VALUES (@title, @slug, @genres, @languages, @duration_min, @certificate, @release_date, @description,
            @director, @cast_list, @poster_url, @backdrop_url, @trailer_url, @status, @tagline, 0, @has_3d, @tmdb_id, @tmdb_region)
  `;
  const updateSql = `
    UPDATE movies
    SET genres = @genres, languages = @languages, duration_min = @duration_min, release_date = @release_date,
        description = @description, director = @director, cast_list = @cast_list,
        poster_url = COALESCE(@poster_url, poster_url),
        backdrop_url = COALESCE(@backdrop_url, backdrop_url),
        trailer_url = COALESCE(@trailer_url, trailer_url),
        status = @status, tagline = COALESCE(@tagline, tagline), tmdb_id = @tmdb_id, tmdb_region = @tmdb_region
    WHERE id = @id
  `;

  await db.transaction(async (tx) => {
    for (const m of movies) {
      if (!Number.isSafeInteger(m.tmdb_id) || !m.title?.trim()) continue;
      let slug = slugify(m.title) || `movie-${m.tmdb_id}`;
      const sameSlug = await tx.prepare('SELECT id, tmdb_id, release_date FROM movies WHERE slug = ?').get(slug);
      const existing = await tx.prepare('SELECT id FROM movies WHERE tmdb_id = ?').get(m.tmdb_id) || (
        sameSlug && !sameSlug.tmdb_id && (!sameSlug.release_date || !m.release_date
          || sameSlug.release_date.slice(0, 4) === m.release_date.slice(0, 4)) ? sameSlug : null
      );
      if (sameSlug && !existing) slug = `${slug}-tmdb-${m.tmdb_id}`;
      const payload = {
        title: m.title,
        tmdb_id: m.tmdb_id,
        tmdb_region: region,
        slug,
        genres: JSON.stringify(m.genres?.length ? m.genres : ['Drama']),
        languages: JSON.stringify(m.languages?.length ? m.languages : ['Hindi', 'English']),
        duration_min: m.duration_min || 130,
        certificate: m.certificate || 'UA',
        release_date: m.release_date || null,
        description: m.description || 'Now playing in theatres.',
        director: m.director || 'TBA',
        cast_list: JSON.stringify(m.cast || []),
        poster_url: m.poster_url || null,
        backdrop_url: m.backdrop_url || m.poster_url || null,
        trailer_url: m.trailer_url || null,
        status: m.status === 'coming_soon' ? 'coming_soon' : 'now_showing',
        tagline: m.tagline || null,
        has_3d: m.has_3d ? 1 : 0,
      };
      if (existing) {
        await tx.prepare(updateSql).run({ ...payload, id: existing.id });
        updated += 1;
      } else {
        await tx.prepare(insertSql).run(payload);
        inserted += 1;
      }
    }
  });

  const newShows = await ensureShows(db);
  return { inserted, updated, newShows, totalProcessed: inserted + updated };
}

async function tmdbGet(path, apiKey, fetchImpl) {
  const sep = path.includes('?') ? '&' : '?';
  const url = `${TMDB_BASE}${path}${sep}api_key=${encodeURIComponent(apiKey)}`;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) throw badRequest(`TMDB returned HTTP ${res.status}. Check your key or retry later.`);
    return await res.json();
  } catch (error) {
    if (error.status) throw error;
    throw badRequest('Could not reach TMDB. Try again later.');
  }
}

/** Fetch live now_playing + upcoming movies (with HD posters, backdrops & YouTube trailers) from TMDB. */
export async function syncTmdbMovies(
  db,
  { apiKey = config.tmdbApiKey, region = 'IN', limit = 10, fetchImpl = fetch } = {},
) {
  const key = String(apiKey || '').trim();
  if (!key) {
    throw badRequest('TMDB_API_KEY is not configured. Add a free TMDB API key in server/.env or paste it in the Admin sync box.');
  }

  const [genreData, nowPlaying, upcoming] = await Promise.all([
    tmdbGet('/genre/movie/list?language=en-US', key, fetchImpl),
    tmdbGet(`/movie/now_playing?region=${encodeURIComponent(region)}&language=en-US&page=1`, key, fetchImpl),
    tmdbGet(`/movie/upcoming?region=${encodeURIComponent(region)}&language=en-US&page=1`, key, fetchImpl),
  ]);

  const genreMap = Object.fromEntries((genreData.genres || []).map((g) => [g.id, g.name]));
  const combined = [
    ...(nowPlaying.results || []).slice(0, limit).map((r) => ({ ...r, _status: 'now_showing' })),
    ...(upcoming.results || []).slice(0, Math.max(2, Math.floor(limit / 2))).map((r) => ({ ...r, _status: 'coming_soon' })),
  ];

  if (!Array.isArray(nowPlaying.results) || !Array.isArray(upcoming.results)) {
    throw badRequest('TMDB returned an unexpected catalogue response');
  }

  // Deduplicate by TMDB id
  const seen = new Set();
  const unique = combined.filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)));

  const normalized = await Promise.all(
    unique.map(async (item) => {
      let detail = null;
      try {
        detail = await tmdbGet(`/movie/${item.id}?append_to_response=videos,credits`, key, fetchImpl);
      } catch {
        detail = null;
      }

      const trailer = (detail?.videos?.results || []).find(
        (v) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser'),
      );
      const director = (detail?.credits?.crew || []).find((c) => c.job === 'Director')?.name || 'TBA';
      const cast = (detail?.credits?.cast || []).slice(0, 5).map((c) => c.name);
      const genres = detail?.genres?.length
        ? detail.genres.map((g) => g.name)
        : (item.genre_ids || []).map((id) => genreMap[id]).filter(Boolean);
      const langName = LANG_NAMES[item.original_language] || 'English';

      return {
        title: item.title,
        tmdb_id: item.id,
        genres,
        languages: langName === 'English' ? ['English', 'Hindi'] : [langName, 'Hindi'],
        duration_min: detail?.runtime || 135,
        certificate: item.adult ? 'A' : 'UA',
        release_date: item.release_date || null,
        description: item.overview || detail?.overview || '',
        director,
        cast,
        poster_url: item.poster_path ? `${IMG_POSTER}${item.poster_path}` : null,
        backdrop_url: item.backdrop_path ? `${IMG_BACKDROP}${item.backdrop_path}` : null,
        trailer_url: trailer?.key ? `https://www.youtube.com/watch?v=${trailer.key}` : null,
        status: item._status,
        tagline: detail?.tagline || null,
        has_3d: genres.includes('Action') || genres.includes('Science Fiction'),
      };
    }),
  );

  return db.transaction(async (tx) => {
    const result = await upsertMoviesToDb(tx, normalized, region);
    await tx.prepare('UPDATE movies SET tmdb_current = 0 WHERE tmdb_region = ? AND tmdb_current = 1').run(region);
    for (const movie of normalized) {
      if (Number.isSafeInteger(movie.tmdb_id) && movie.title?.trim()) {
        await tx.prepare('UPDATE movies SET tmdb_current = 1 WHERE tmdb_id = ? AND tmdb_region = ?').run(movie.tmdb_id, region);
      }
    }
    return result;
  });
}
