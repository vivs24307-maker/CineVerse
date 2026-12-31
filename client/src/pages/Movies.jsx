import { motion, useReducedMotion } from 'motion/react';
import { SectionSkeleton } from '../components/Skeleton.jsx';
import { recentCatalogue } from '../motion/movieNavigation.js';
import { fade, fadeUp, transition } from '../motion/motion.js';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useCity } from '../context/CityContext.jsx';
import { Empty, ErrorBox, MovieCard, useAsync } from '../components/ui.jsx';

export default function Movies() {
  const reduced = useReducedMotion();
  const [params, setParams] = useSearchParams();
  const { citySlug } = useCity();
  const status = params.get('status') || 'now_showing';
  const demo = status === 'demo';
  const genre = params.get('genre') || '';
  const language = params.get('language') || '';
  const q = params.get('q') || '';
  const sort = params.get('sort') || 'popular';

  const filters = useAsync(() => api.get('/movies/filters'), []);
  const listUrl = `/movies${qs({ status: demo ? 'all' : status, source: demo ? 'demo' : 'live', genre, language, q, sort, city: status === 'now_showing' ? citySlug : '' })}`;
  const list = useAsync(
    () => api.get(listUrl).then((result) => recentCatalogue(listUrl, result)),
    [status, genre, language, q, sort, citySlug],
  );

  const displayed = recentCatalogue(listUrl);

  const set = (key, value) => {
    const next = new URLSearchParams(params);
    if (!value || next.get(key) === value) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };

  return (
    <div className="container section movies-page">
      <aside className="filters-panel">
        <h3>Filters</h3>
        <div className="filter-group">
          <h4>Languages</h4>
          <div className="chips">
            {filters.data?.languages.map((l) => (
              <button key={l} className={`chip ${language === l ? 'active' : ''}`} onClick={() => set('language', l)}>{l}</button>
            ))}
          </div>
        </div>
        <div className="filter-group">
          <h4>Genres</h4>
          <div className="chips">
            {filters.data?.genres.map((g) => (
              <button key={g} className={`chip ${genre === g ? 'active' : ''}`} onClick={() => set('genre', g)}>{g}</button>
            ))}
          </div>
        </div>
        {(genre || language || q) && (
          <button className="btn btn-ghost btn-sm" onClick={() => setParams(status !== 'now_showing' ? { status } : {})}>Clear all filters</button>
        )}
      </aside>

      <section>
        <div className="section-head wrap">
          <h2>
            {q ? <>Results for “{q}”</> : demo ? 'Demo movies' : status === 'coming_soon' ? 'Coming soon' : 'Now showing in India'}
          </h2>
          <div className="row gap-sm">
            <div className="tabs">
              <button className={status === 'now_showing' ? 'active' : ''} onClick={() => set('status', '')}>Now showing</button>
              <button className={status === 'coming_soon' ? 'active' : ''} onClick={() => status !== 'coming_soon' && set('status', 'coming_soon')}>Coming soon</button>
              <button className={demo ? 'active' : ''} onClick={() => !demo && set('status', 'demo')}>Demo movies</button>
            </div>
            <select value={sort} onChange={(e) => set('sort', e.target.value === 'popular' ? '' : e.target.value)} aria-label="Sort">
              <option value="popular">Popular</option>
              <option value="rating">Top rated</option>
              <option value="newest">Newest</option>
              <option value="title">A–Z</option>
            </select>
          </div>
        </div>

        {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !displayed ? <SectionSkeleton count={8} /> : displayed.movies.length === 0 ? (
          <motion.div initial="hidden" animate="shown" variants={reduced ? fade : fadeUp}><Empty title={demo || genre || language || q ? 'No movies match your filters' : 'No live listings yet'}>{demo || genre || language || q ? 'Try removing a filter or searching for something else.' : 'Open Demo movies to try the 3D seat picker.'}</Empty></motion.div>
        ) : (
          <div className="movie-grid" key={`${status}-${genre}-${language}-${q}-${sort}`}>
            {displayed.movies.map((m, index) => (
              <motion.div key={m.id} initial="hidden" whileInView="shown" viewport={{ once: true, amount: .15 }}
                variants={reduced ? fade : { ...fadeUp, shown: { ...fadeUp.shown, transition: { ...transition, delay: (index % 4) * .06 } } }}>
                <MovieCard movie={m} shared />
              </motion.div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
