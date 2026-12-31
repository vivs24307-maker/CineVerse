import { useEffect, useMemo, useRef, useState } from 'react';
import { Heart, Play, X } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import { fade, fadeUp } from '../motion/motion.js';
import { movieLinkState, posterLayoutId } from '../motion/movieNavigation.js';
import { movieTrailer, trailerSource } from '../motion/trailerPreview.js';
import { Poster } from './ui.jsx';
import PreviewVideo from './PreviewVideo.jsx';
import './trailerFeed.css';

const likesKey = 'cineverse_trailer_likes';
function readLikes() {
  try {
    const value = JSON.parse(localStorage.getItem(likesKey) || '[]');
    return new Set(Array.isArray(value) ? value : []);
  } catch { return new Set(); }
}

export default function TrailerFeed({ movies }) {
  const list = useRef(null);
  const closeButton = useRef(null);
  const launch = useRef(null);
  const lastTap = useRef(null);
  const reduced = useReducedMotion();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(null);
  const [paused, setPaused] = useState(null);
  const [manual, setManual] = useState(null);
  const [visible, setVisible] = useState(() => !document.hidden);
  const [likes, setLikes] = useState(readLikes);
  const [burst, setBurst] = useState(null);
  const entries = useMemo(() => movies.map((movie) => ({ movie, source: trailerSource(movieTrailer(movie)) }))
    .filter(({ source }) => source).slice(0, 10), [movies]);

  function close() {
    setOpen(false);
    setPaused(null);
    setManual(null);
    setBurst(null);
    requestAnimationFrame(() => launch.current?.focus());
  }

  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onVisibility = () => setVisible(!document.hidden);
    const onKey = (event) => { if (event.key === 'Escape') close(); };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('keydown', onKey);
    const ratios = new Map();
    const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver((updates) => {
      for (const entry of updates) ratios.set(entry.target, entry.intersectionRatio);
      const best = [...ratios].filter(([, ratio]) => ratio >= .62).sort((a, b) => b[1] - a[1])[0]?.[0];
      setActive(best ? Number(best.dataset.movieId) : null);
    }, { root: list.current, threshold: [0, .62, .85] }) : null;
    list.current?.querySelectorAll('[data-movie-id]').forEach((card) => observer?.observe(card));
    return () => {
      observer?.disconnect();
      document.body.style.overflow = previous;
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, entries]);

  function like(id, force) {
    const next = new Set(likes);
    if (force || !next.has(id)) {
      next.add(id);
      setBurst({ id, key: Date.now() });
    } else next.delete(id);
    setLikes(next);
    try { localStorage.setItem(likesKey, JSON.stringify([...next])); } catch { /* Browser storage may be unavailable. */ }
  }

  function tap(event, id) {
    if (event.target.closest('a, button')) return;
    const now = performance.now();
    const previous = lastTap.current;
    lastTap.current = { id, now, x: event.clientX, y: event.clientY };
    if (previous?.id === id && now - previous.now < 320 && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) < 28) {
      like(id, true);
      lastTap.current = null;
    }
  }

  return (
    <section className="container rail trailer-entry">
      <h2>Trailers</h2>
      {entries.length > 0
        ? <button ref={launch} type="button" className="btn btn-ghost" onClick={() => { setActive(entries[0].movie.id); setOpen(true); }}><Play size={16} /> Watch trailers</button>
        : <p className="muted">Trailers will appear here as they’re added to the catalogue.</p>}
      {open && (
        <motion.div className="trailer-feed" role="dialog" aria-modal="true" aria-label="Movie trailers" initial="hidden" animate="shown" variants={fade} data-lenis-prevent
          onKeyDown={(event) => {
            if (event.key !== 'Tab') return;
            const controls = [...event.currentTarget.querySelectorAll('button, a')].filter((node) => node.tabIndex >= 0);
            if (!controls.length) return;
            if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1).focus(); }
            else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus(); }
          }}>
          <button ref={closeButton} type="button" className="trailer-feed-close btn btn-ghost" onClick={close}><X size={19} /> Close trailers</button>
          <motion.div className="trailer-feed-scroll" ref={list} layoutScroll>
            {entries.map(({ movie, source }) => {
              const playing = visible && active === movie.id && paused !== movie.id && (!reduced || manual === movie.id);
              const href = `/movies/${movie.slug}`;
              const focused = active === movie.id;
              return (
                <article className="trailer-reel" key={movie.id} data-movie-id={movie.id} onPointerUp={(event) => tap(event, movie.id)}>
                  <motion.div className="trailer-reel-poster" layoutId={reduced ? undefined : posterLayoutId(location.key, movie.slug)}>
                    <Poster src={movie.poster_url} alt={movie.title} />
                  </motion.div>
                  <PreviewVideo source={playing ? source : null} title={`${movie.title} trailer`} className="trailer-reel-video" />
                  <div className="trailer-reel-shade" />
                  {burst?.id === movie.id && !reduced && <Heart key={burst.key} className="trailer-heart-burst" fill="currentColor" aria-hidden="true" />}
                  <motion.div className="trailer-reel-actions" initial="hidden" animate="shown" variants={reduced ? fade : fadeUp}>
                    <h3>{movie.title}</h3>
                    <div className="row gap-sm">
                      <Link to={href} className="btn btn-primary" tabIndex={focused ? 0 : -1} onClick={(event) => {
                        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                        event.preventDefault();
                        navigate(href, { state: movieLinkState(movie, location) });
                      }}>Book tickets</Link>
                      <button type="button" className="btn btn-ghost" tabIndex={focused ? 0 : -1} aria-pressed={likes.has(movie.id)} aria-label={`Like ${movie.title}`} onClick={() => like(movie.id)}>
                        <Heart size={18} fill={likes.has(movie.id) ? 'currentColor' : 'none'} />
                      </button>
                      <button type="button" className="btn btn-ghost" tabIndex={focused ? 0 : -1} onClick={() => {
                        setActive(movie.id);
                        setPaused(playing ? movie.id : null);
                        setManual(playing ? null : movie.id);
                      }}>{playing ? 'Pause' : 'Play muted'}</button>
                      {!source.direct && <a href={movieTrailer(movie)} tabIndex={focused ? 0 : -1} target="_blank" rel="noreferrer" className="btn btn-ghost">Watch on YouTube</a>}
                    </div>
                  </motion.div>
                </article>
              );
            })}
          </motion.div>
        </motion.div>
      )}
    </section>
  );
}
