import TrailerFeed from '../components/TrailerFeed.jsx';
import CinemaLobby from '../components/CinemaLobby.jsx';
import { readRecentlyViewed } from '../lib/recentlyViewed.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Play, Box, Ticket, ChevronRight, ChevronLeft, Sparkles, Film, Music, Mic, UtensilsCrossed, Trophy, Compass, Copy,
} from 'lucide-react';
import { api, qs } from '../api.js';
import { useCity } from '../context/CityContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Cert, ErrorBox, MovieCard, Poster, useAsync } from '../components/ui.jsx';
import { EVENT_STYLE, fmtDuration, inr } from '../utils.js';
import { SectionSkeleton } from '../components/Skeleton.jsx';
import TrailerModal from '../components/TrailerModal.jsx';
import EventCard from '../components/EventCard.jsx';
import SaveButton from '../components/SaveButton.jsx';
import KineticText from '../motion/KineticText.jsx';
import CountUp from '../motion/CountUp.jsx';
import PixelButton from '../motion/PixelButton.jsx';

/** Horizontal rail with arrow buttons (desktop) and swipe (touch). */
function Rail({ title, sub, link, linkLabel = 'See all', children, className = '' }) {
  const ref = useRef(null);
  const scroll = (dir) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.85, behavior: 'smooth' });
  return (
    <section className={`container rail ${className}`}>
      <div className="rail-head" data-reveal>
        <div>
          <h2>{title}</h2>
          {sub && <p className="rail-sub">{sub}</p>}
        </div>
        <div className="rail-tools">
          {link && <Link to={link} className="rail-link">{linkLabel} <ChevronRight size={16} /></Link>}
          <button className="rail-arrow" onClick={() => scroll(-1)} aria-label={`Scroll ${title} left`}><ChevronLeft size={18} /></button>
          <button className="rail-arrow" onClick={() => scroll(1)} aria-label={`Scroll ${title} right`}><ChevronRight size={18} /></button>
        </div>
      </div>
      <div className="rail-track" ref={ref} data-reveal="stagger">{children}</div>
    </section>
  );
}

function Spotlight({ movies, citySlug }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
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

  useEffect(() => {
    if (movies.length < 2 || paused || trailerOpen) return undefined;
    const t = setInterval(() => setI((x) => (x + 1) % movies.length), 7000);
    return () => clearInterval(t);
  }, [movies.length, paused, trailerOpen]);

  const m = movies[i];
  if (!m) return null;

  return (
    <section className="container spotlight-wrap" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <div className="spotlight" data-tilt="6">
        <div className="spotlight-bg" key={m.id} style={{ backgroundImage: `url("${m.backdrop_url || m.poster_url}")` }} />
        <div className="spotlight-shade" />
        <div className="spotlight-content" key={`c${m.id}`}>
          <span className={`spot-kicker ${m.featured ? 'gold' : ''}`}>
            {m.featured ? <><Sparkles size={14} /> Headline release</> : <>In cinemas now</>}
          </span>
          <KineticText as="h2" text={m.title} delay={0.1} />
          {m.tagline && <p className="spot-tagline">{m.tagline}</p>}
          <div className="spot-meta">
            {m.rating ? <span className="spot-rating">★ {m.rating}</span> : <span className="spot-new">New</span>}
            <Cert value={m.certificate} />
            <span>{fmtDuration(m.duration_min)}</span>
            <span className="dot" />
            <span>{m.genres.slice(0, 3).join(', ')}</span>
            {m.has_3d && <span className="spot-chip">3D</span>}
            <span className="spot-chip">{m.languages.slice(0, 2).join(' · ')}</span>
          </div>
          <p className="spot-desc">{m.description}</p>
          <div className="spot-actions">
            <PixelButton onClick={() => jumpIn(m)} className="btn-lg"><Box size={18} /> Book in 3D</PixelButton>
            <Link to={`/movies/${m.slug}/tickets`} className="btn btn-glass btn-lg" data-magnetic="0.2"><Ticket size={18} /> Showtimes</Link>
            {m.trailer_url && <button className="btn btn-glass btn-lg" data-magnetic="0.2" onClick={() => setTrailerOpen(true)}><Play size={18} /> Trailer</button>}
            <SaveButton kind="movie" id={m.id} title={m.title} variant="glass" />
          </div>
        </div>
        <div className="spotlight-poster" key={`p${m.id}`}>
          <Poster src={m.poster_url} alt={m.title} />
        </div>
        <div className="spotlight-thumbs" role="tablist" aria-label="Featured films">
          {movies.map((x, idx) => (
            <button key={x.id} role="tab" aria-selected={idx === i} className={idx === i ? 'active' : ''} onClick={() => setI(idx)} aria-label={x.title}>
              <Poster src={x.poster_url} alt={x.title} />
              {idx === i && !paused && <span className="thumb-progress" />}
            </button>
          ))}
        </div>
      </div>
      {trailerOpen && <TrailerModal trailerUrl={m.trailer_url} title={m.title} onClose={() => setTrailerOpen(false)} />}
    </section>
  );
}

const EXPLORE = [
  { to: '/movies', label: 'Movies', icon: Film, from: '#f84464', to2: '#7c1d4f', key: 'movies' },
  { to: '/events?type=concert', icon: Music, ...EVENT_STYLE.concert, label: 'Concerts', key: 'concert' },
  { to: '/events?type=comedy', icon: Mic, ...EVENT_STYLE.comedy, label: 'Comedy', key: 'comedy' },
  { to: '/events?type=dining', icon: UtensilsCrossed, ...EVENT_STYLE.dining, label: 'Dining', key: 'dining' },
  { to: '/events?type=sports', icon: Trophy, ...EVENT_STYLE.sports, label: 'Sports', key: 'sports' },
  { to: '/events?type=activity', icon: Compass, ...EVENT_STYLE.activity, label: 'Activities', key: 'activity' },
];

const FORMATS = [
  { name: 'IMAX 3D', line: 'Floor-to-ceiling screen', tone: '#2f80ff' },
  { name: '4DX', line: 'Seats that move with the film', tone: '#ff3d6e' },
  { name: 'ScreenX', line: '270° wrap-around picture', tone: '#a855f7' },
  { name: 'P[XL]', line: 'Extra-large premium screen', tone: '#f59e0b' },
  { name: 'ICE', line: 'Immersive light panels', tone: '#22d3ee' },
  { name: 'Dolby Cinema', line: 'Vision + Atmos sound', tone: '#e5e7eb' },
];

function Offers({ coupons }) {
  const toast = useToast();
  const copy = (code) => {
    navigator.clipboard?.writeText(code).then(() => toast(`Code ${code} copied`, 'success')).catch(() => toast(`Use code ${code} at checkout`));
  };
  return (
    <Rail title="Offers for you" sub="Apply at checkout · one coupon per booking" link="/offers" linkLabel="All offers">
      {coupons.map((c) => (
        <div key={c.code} className="coupon">
          <div className="coupon-left">
            <strong>{c.type === 'PERCENT' ? `${c.value}%` : inr(c.value)}</strong>
            <small>OFF</small>
          </div>
          <div className="coupon-right">
            <p>{c.description}</p>
            <button className="coupon-code-btn" onClick={() => copy(c.code)}>{c.code} <Copy size={13} /></button>
          </div>
        </div>
      ))}
    </Rail>
  );
}

export default function Home() {
  const { citySlug, city } = useCity();
  const { user } = useAuth();
  const { data, loading, error, reload } = useAsync(
    () => Promise.all([
      api.get(`/movies${qs({ source: 'live', city: citySlug, sort: 'popular' })}`),
      api.get('/movies?status=coming_soon&source=live'),
      api.get(`/trending${qs({ city: citySlug })}`),
      api.get('/offers'),
      api.get(`/events${qs({ city: citySlug, sort: 'date' })}`).catch(() => ({ events: [], countsByType: {} })),
      api.get('/movies?source=demo').catch(() => ({ movies: [] })),
    ]),
    [citySlug],
  );

  const lobbyFilms = useMemo(() => (data?.[0].movies.length ? data[0].movies : data?.[5].movies || []).slice(0, 4), [data]);

  if (loading) {
    return (<><CinemaLobby movies={lobbyFilms} citySlug={citySlug} catalogue={data?.[0]} /><SectionSkeleton count={6} /></>);
  }
  if (error) {
    return <><CinemaLobby movies={lobbyFilms} citySlug={citySlug} catalogue={data?.[0]} /><div className="container section"><ErrorBox error={error} onRetry={reload} /></div></>;
  }

  const [{ movies }, { movies: upcoming }, { movies: top }, { coupons }, { events, countsByType }] = data;
  const recent = readRecentlyViewed();
  const cityName = city?.name || 'your city';
  const outings = events.filter((e) => e.type !== 'dining');
  const dining = events.filter((e) => e.type === 'dining');
  const featured = movies.find((m) => m.featured) || movies[0];

  return (
    <div className="home">
      <CinemaLobby movies={lobbyFilms} citySlug={citySlug} catalogue={data?.[0]} />
      <Spotlight movies={movies.slice(0, 6)} citySlug={citySlug} />
      <TrailerFeed movies={movies} />

      <section className="container explore" data-reveal="stagger">
        {EXPLORE.map((x) => {
          const Icon = x.icon;
          const n = x.key === 'movies' ? movies.length : countsByType?.[x.key] || 0;
          return (
            <Link key={x.label} to={x.to} state={{ curtain: true }} className="explore-tile" data-tilt="12" style={{ '--a': x.from, '--b': x.to2 || x.to }}>
              <Icon size={26} />
              <strong>{x.label}</strong>
              <small>{n ? <><CountUp to={n} /> in {cityName}</> : 'Coming up'}</small>
              <span className="tilt-glare" aria-hidden="true" />
            </Link>
          );
        })}
      </section>

      {recent.length > 0 && (
        <Rail title="Recently Viewed">
          {recent.map((item) => (
            <Link key={`${item.kind}:${item.slug}`} to={`/${item.kind}s/${item.slug}`} className="recent-card">
              <Poster src={item.poster} alt="" />
              <strong>{item.title}</strong>
            </Link>
          ))}
        </Rail>
      )}

      {top.length > 0 && (
        <Rail title={`Top 10 in ${cityName} this week`} sub="Ranked by tickets booked and audience ratings" link="/movies" className="rail-top">
          {top.map((m, idx) => <MovieCard key={m.id} movie={m} rank={idx + 1} />)}
        </Rail>
      )}

      {outings.length > 0 && (
        <Rail title={`Going out in ${cityName}`} sub="Concerts, stand-up, sport and more — book in seconds" link="/events">
          {outings.map((ev) => <EventCard key={ev.id} ev={ev} />)}
        </Rail>
      )}

      <Rail title="Now showing" sub={`${movies.length} films in the catalogue`} link="/movies">
        {movies.map((m) => <MovieCard key={m.id} movie={m} />)}
      </Rail>

      {featured && (
        <section className="container rail">
          <div className="rail-head" data-reveal>
            <div>
              <h2>Watch it the big way</h2>
              <p className="rail-sub">Premium formats for {featured.title} in {cityName}</p>
            </div>
          </div>
          <div className="formats-grid" data-reveal="stagger">
            {FORMATS.map((f) => (
              <Link key={f.name} to={`/movies/${featured.slug}/tickets?format=${encodeURIComponent(f.name)}`} className="format-tile" data-tilt="10" style={{ '--tone': f.tone }}>
                <strong>{f.name}</strong>
                <small>{f.line}</small>
                <ChevronRight size={16} className="format-go" />
              </Link>
            ))}
          </div>
        </section>
      )}

      {dining.length > 0 && (
        <Rail title="Book a table" sub="Curated dining, rooftops and tasting menus" link="/events?type=dining">
          {dining.map((ev) => <EventCard key={ev.id} ev={ev} />)}
        </Rail>
      )}

      {upcoming.length > 0 && (
        <Rail title="Coming soon" sub="Tap ♥ to save a film and find it again later" link="/movies?status=coming_soon">
          {upcoming.map((m) => <MovieCard key={m.id} movie={m} />)}
        </Rail>
      )}

      {coupons.length > 0 && <Offers coupons={coupons} />}

      {(!user || user.plan !== 'Premium') && (
        <section className="container rail">
          <div className="premium-card" data-reveal>
            <div>
              <span className="pill pill-gold"><Sparkles size={13} /> CineVerse Premium</span>
              <h2>10% off every ticket. Zero convenience fee. Free popcorn.</h2>
              <p>₹299 a month — it pays for itself in one weekend.</p>
            </div>
            <PixelButton to={user ? '/profile' : '/register'} variant="gold" className="btn-lg">Get Premium</PixelButton>
          </div>
        </section>
      )}
    </div>
  );
}
