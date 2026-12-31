import { motion, useReducedMotion } from 'motion/react';
import { useLocation, useNavigate } from 'react-router-dom';
import { movieLinkState, posterLayoutId } from '../motion/movieNavigation.js';
import { movieTrailer, useHoverPreview } from '../motion/trailerPreview.js';
import PreviewVideo from './PreviewVideo.jsx';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { certClass, compact, fmtDate, titleCard } from '../utils.js';
import SaveButton from './SaveButton.jsx';
import { ArrowRight } from 'lucide-react';

export function Loader({ label = 'Loading…' }) {
  return (
    <div className="loader" role="status">
      <div className="spinner" />
      <span>{label}</span>
    </div>
  );
}

export function Empty({ icon = '🎞️', title, children }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="error-box">
      <span>⚠️ {error.message || String(error)}</span>
      {onRetry && <button className="btn btn-ghost btn-sm" onClick={onRetry}>Retry</button>}
    </div>
  );
}

export function Poster({ src, alt, className = '', fallback: fallbackSrc }) {
  const fallback = fallbackSrc || titleCard(alt);
  const [url, setUrl] = useState(src || fallback);
  useEffect(() => { setUrl(src || fallback); }, [src, fallback]);
  return <img className={className} src={url} alt={alt} loading="lazy" onError={() => setUrl(fallback)} />;
}

export function Cert({ value }) {
  return <span className={`cert ${certClass(value)}`}>{value}</span>;
}

export function RatingBadge({ rating, votes }) {
  if (!rating) return <span className="rating-badge muted">New</span>;
  return (
    <span className="rating-badge">
      <span className="star">★</span> {rating}/10 <span className="muted">· {votes} vote{votes === 1 ? '' : 's'}</span>
    </span>
  );
}

/** Poster card. `rank` turns it into a "Top 10" card with a big number beside it. */
export function MovieCard({ movie, rank, shared = false }) {
  const location = useLocation();
  const navigate = useNavigate();
  const reduced = useReducedMotion();
  const hover = useHoverPreview(shared ? movieTrailer(movie) : null);
  const href = `/movies/${movie.slug}`;
  const votes = movie.votes || 0;
  const soon = movie.status === 'coming_soon';
  const card = (
    <Link to={href} className="movie-card" data-tilt="7"
      onPointerEnter={hover.start} onPointerLeave={hover.stop}
      onClick={(event) => {
        if (!shared || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        navigate(href, { state: movieLinkState(movie, location) });
      }}>
      <motion.div className="movie-card-poster" layoutId={shared && !reduced ? posterLayoutId(location.key, movie.slug) : undefined}>
        <Poster src={movie.poster_url} alt={movie.title} />
        <PreviewVideo source={hover.preview} title={`${movie.title} trailer preview`} className="movie-hover-video" />
        <span className="tilt-glare" aria-hidden="true" />
        <div className="movie-card-hover" aria-hidden="true">
          {movie.description && <p>{movie.description}</p>}
          <span className="hover-cta">
            <span>{soon ? 'See details' : 'Book tickets'}</span>
            <span className="hover-go"><ArrowRight size={16} /></span>
          </span>
        </div>
        <div className="movie-card-tags">
          {movie.featured && <span className="movie-card-tag hot">Headline</span>}
          {movie.has_3d && <span className="movie-card-tag">3D</span>}
        </div>
        <SaveButton kind="movie" id={movie.id} title={movie.title} />
        <div className="movie-card-rating">
          {movie.rating
            ? <><span className="star">★</span> {movie.rating}/10 <span className="muted">{compact(votes)} vote{votes === 1 ? '' : 's'}</span></>
            : <span>{soon ? `Releasing ${movie.release_date ? fmtDate(movie.release_date, { day: 'numeric', month: 'short' }) : 'soon'}` : 'New · be the first to rate'}</span>}
        </div>
      </motion.div>
      <div className="movie-card-body">
        <h3 title={movie.title}>{movie.title}</h3>
        <p className="muted">{movie.certificate} · {movie.genres.slice(0, 2).join(' / ')}</p>
      </div>
    </Link>
  );
  if (!rank) return card;
  return (
    <div className="rank-card">
      <span className="rank-num" aria-hidden="true">{rank}</span>
      {card}
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        {title && (
          <div className="modal-head">
            <h3>{title}</h3>
            {onClose && <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

/** Small hook for "load data, show spinner, show error" pages. */
export function useAsync(fn, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn()
      .then((data) => alive && setState({ data, error: null, loading: false }))
      .catch((error) => alive && setState({ data: null, error, loading: false }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1), setData: (data) => setState((s) => ({ ...s, data })) };
}
