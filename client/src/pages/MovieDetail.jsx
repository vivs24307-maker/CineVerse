import { movieTrailer } from '../motion/trailerPreview.js';
import { HeroSkeleton } from '../components/Skeleton.jsx';
import { motion, useReducedMotion } from 'motion/react';
import { posterLayoutId } from '../motion/movieNavigation.js';
import { fade, fadeUp, stagger, transition } from '../motion/motion.js';
import { useRecentlyViewed } from '../lib/recentlyViewed.js';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Box, Play, Ticket } from 'lucide-react';
import { api, qs } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useCity } from '../context/CityContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Cert, Empty, ErrorBox, Loader, Poster, RatingBadge, useAsync } from '../components/ui.jsx';
import { fmtDate, fmtDuration } from '../utils.js';
import TrailerModal from '../components/TrailerModal.jsx';
import SaveButton from '../components/SaveButton.jsx';

function ReviewForm({ movieId, mine, onSaved }) {
  const toast = useToast();
  const [rating, setRating] = useState(mine?.rating || 0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState(mine?.comment || '');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!rating) return toast('Tap a star to rate', 'error');
    setBusy(true);
    try {
      await api.post(`/movies/${movieId}/reviews`, { rating, comment });
      toast(mine ? 'Review updated' : 'Thanks for rating!', 'success');
      onSaved();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card review-form" onSubmit={submit}>
      <h4>{mine ? 'Update your rating' : 'Rate this movie'}</h4>
      <div className="star-input" onMouseLeave={() => setHover(0)}>
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button type="button" key={n} className={(hover || rating) >= n ? 'on' : ''}
            onMouseEnter={() => setHover(n)} onClick={() => setRating(n)} aria-label={`${n} out of 10`}>★</button>
        ))}
        <span className="muted">{(hover || rating) ? `${hover || rating}/10` : ''}</span>
      </div>
      <textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What did you think? (optional)" rows={3} maxLength={1000} />
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Submit review'}</button>
    </form>
  );
}

export default function MovieDetail() {
  const { id } = useParams();
  const location = useLocation();
  const reduced = useReducedMotion();
  const initialMovie = location.state?.motionMovie?.slug === id ? location.state.motionMovie : null;
  const { user } = useAuth();
  const { citySlug } = useCity();
  const [trailerOpen, setTrailerOpen] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();
  const jumpIn = async (movie) => {
    try {
      const { show } = await api.get(`/movies/${movie.id}/next-show${qs({ city: citySlug })}`);
      navigate(`/shows/${show.id}/seats`);
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  const movieQ = useAsync(() => api.get(`/movies/${id}?city=${citySlug}`), [id, citySlug]);
  const reviewsQ = useAsync(() => api.get(`/movies/${id}/reviews`), [id, user?.id]);

  useRecentlyViewed('movie', movieQ.loading ? null : movieQ.data?.movie);

  if (movieQ.loading && !initialMovie) return <HeroSkeleton />;
  if (movieQ.error) return <div className="container section"><ErrorBox error={movieQ.error} /></div>;
  const m = movieQ.data?.movie ?? initialMovie;
  const entrance = reduced ? fade : fadeUp;
  const trailer = movieTrailer(m);

  return (
    <>
      <section className="movie-banner">
        <motion.div className="movie-banner-bg" initial="hidden" animate="shown" variants={fade} style={{ backgroundImage: `url("${m.backdrop_url || m.poster_url}")` }} />
        <div className="container movie-banner-inner">
          <motion.div className="movie-banner-poster" layoutId={reduced ? undefined : posterLayoutId(location.state?.posterKey, m.slug)}><Poster src={m.poster_url} alt={m.title} /></motion.div>
          <motion.div className="movie-banner-info" initial="hidden" animate="shown" variants={{ shown: { transition: { staggerChildren: stagger } } }}>
            {location.state?.posterKey && <motion.button type="button" variants={entrance} className="btn btn-ghost btn-sm" onClick={() => navigate(-1)}>← Back</motion.button>}
            <motion.h1 variants={entrance}>{m.title}</motion.h1>
            {m.tagline && <p className="hero-tagline">{m.tagline}</p>}
            <motion.div variants={entrance} className="rating-box">
              <RatingBadge rating={m.rating} votes={m.votes} />
              {user && <a href="#reviews" className="btn btn-ghost btn-sm">Rate now</a>}
            </motion.div>
            <motion.div variants={entrance} className="chips">
              {m.languages.map((l) => <span key={l} className="chip static">{l}</span>)}
            </motion.div>
            {m.formats?.length > 0 && (
              <div className="format-row">
                <small className="muted">Playing in</small>
                {m.formats.map((f) => (
                  <Link key={f.name} to={`/movies/${m.slug}/tickets?format=${encodeURIComponent(f.name)}`} className="format-chip" title={f.about}>{f.name}</Link>
                ))}
              </div>
            )}
            <motion.p variants={entrance} className="meta-row">
              <span>{fmtDuration(m.duration_min)}</span>·<span>{m.genres.join(', ')}</span>·<Cert value={m.certificate} />
              {m.release_date && <>·<span>{fmtDate(m.release_date, { day: 'numeric', month: 'short', year: 'numeric' })}</span></>}
            </motion.p>
            <motion.div variants={entrance} className="hero-actions" style={{ marginTop: '1.25rem' }}>
              {m.status === 'now_showing' ? (
                <>
                  <Link to={`/movies/${m.slug}/tickets`} className="btn btn-primary btn-lg">
                    <Ticket size={18} /> Book tickets
                  </Link>
                  <button className="btn btn-ghost btn-lg" onPointerEnter={() => void import('./SeatExperience.jsx').catch(() => {})} onFocus={() => void import('./SeatExperience.jsx').catch(() => {})} onClick={() => jumpIn(m)}>
                    <Box size={18} /> Pick seats in 3D
                  </button>
                </>
              ) : (
                <span className="pill">Releasing soon</span>
              )}
              {trailer && (
                <button className="btn btn-ghost btn-lg" onClick={() => setTrailerOpen(true)}>
                  <Play size={18} /> Watch Trailer
                </button>
              )}
              <SaveButton kind="movie" id={m.id} title={m.title} variant="glass" label />
            </motion.div>
          </motion.div>
        </div>
      </section>

      {trailerOpen && (
        <TrailerModal
          trailerUrl={trailer}
          title={m.title}
          onClose={() => setTrailerOpen(false)}
        />
      )}

      <div className="container section detail-grid">
        <div>
          <section className="block">
            <h2>About the movie</h2>
            <p className="lead">{m.description || 'No description yet.'}</p>
          </section>

          {m.cast?.length > 0 && (
            <section className="block">
              <h2>Cast & crew</h2>
              <div className="people">
                {m.cast.map((c) => (
                  <div key={c} className="person">
                    <div className="person-avatar">{c.split(' ').map((w) => w[0]).slice(0, 2).join('')}</div>
                    <span>{c}</span>
                  </div>
                ))}
                {m.director && (
                  <div className="person">
                    <div className="person-avatar director">🎬</div>
                    <span>{m.director}<br /><small className="muted">Director</small></span>
                  </div>
                )}
              </div>
            </section>
          )}

          <section className="block" id="reviews">
            <h2>Reviews</h2>
            {user ? (
              !reviewsQ.loading && (
                <ReviewForm movieId={m.id} mine={reviewsQ.data?.mine} key={reviewsQ.data?.mine?.id || 'new'}
                  onSaved={() => { reviewsQ.reload(); movieQ.reload(); }} />
              )
            ) : (
              <p className="muted"><Link to="/login" state={{ from: `/movies/${m.slug}` }} className="link">Log in</Link> to rate this movie.</p>
            )}
            {reviewsQ.loading ? <Loader /> : reviewsQ.data?.reviews.length ? (
              <div className="reviews">
                {reviewsQ.data.reviews.map((r) => (
                  <div className="card review" key={r.id}>
                    <div className="row between">
                      <strong>{r.user_name}</strong>{r.verified && <span className="pill">Verified Booking</span>}
                      <span className="rating-badge"><span className="star">★</span> {r.rating}/10</span>
                    </div>
                    {r.comment && <p>{r.comment}</p>}
                    <small className="muted">{new Date(r.created_at + 'Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</small>
                  </div>
                ))}
              </div>
            ) : <Empty icon="💬" title="No reviews yet">Be the first to share your thoughts.</Empty>}
          </section>
        </div>
      </div>
    </>
  );
}
