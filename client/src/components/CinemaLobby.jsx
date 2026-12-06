import { api, qs } from '../api.js';
import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, Clapperboard } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Poster } from './ui.jsx';
import './cinemaLobby.css';

function showtimes(movie) {
  return `/movies/${movie.slug}/tickets`;
}

export default function CinemaLobby({ movies, citySlug = 'mumbai' }) {
  const host = useRef(null);
  const sceneRef = useRef(null);
  const navigate = useNavigate();
  const [sceneReady, setSceneReady] = useState(false);
  const [auditorium, setAuditorium] = useState(null);
  const [findingShow, setFindingShow] = useState(false);
  const [exploring, setExploring] = useState(false);
  const [highlighted, setHighlighted] = useState(null);

  useEffect(() => {
    if (!movies.length) return;
    let active = true;
    const element = host.current;
    setSceneReady(false);
    setHighlighted(null);
    setExploring(false);
    setAuditorium(null);
    import('../three/cinemaLobby.js').then(({ mountCinemaLobby }) => {
      if (!active) return;
      sceneRef.current = mountCinemaLobby(element, movies, {
        select: (movie) => navigate(showtimes(movie)),
        highlight: (movie) => { if (active) setHighlighted(movie); },
        availability: (ready) => {
          if (!active) return;
          setSceneReady(ready);
          if (!ready) {
            setAuditorium(null);
            sceneRef.current?.leaveAuditorium();
            setExploring(false);
            sceneRef.current?.setExploring(false);
          }
        },
      });
      setSceneReady(true);
    }).catch(() => { if (active) setSceneReady(false); });

    return () => {
      active = false;
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, [movies, navigate]);

  function toggleExplore() {
    const next = !exploring;
    sceneRef.current?.setExploring(next);
    setExploring(next);
  }

  function enterAuditorium() {
    if (!sceneRef.current) return;
    setHighlighted(null);
    setAuditorium('playing');
    sceneRef.current.enterAuditorium(() => setAuditorium('ready'));
  }

  function leaveAuditorium() {
    sceneRef.current?.leaveAuditorium();
    setAuditorium(null);
  }

  const featured = movies.find((movie) => movie.featured) || movies[0];
  async function pickSeats() {
    if (!featured || findingShow) return;
    setFindingShow(true);
    try {
      const { show } = await api.get(`/movies/${featured.id}/next-show${qs({ city: citySlug })}`);
      navigate(`/shows/${show.id}/seats`);
    } catch {
      navigate(showtimes(featured));
    } finally {
      setFindingShow(false);
    }
  }

  return (
    <section className={`cinema-lobby${exploring ? ' is-exploring' : ''}`} aria-labelledby="lobby-title">
      <div className="lobby-stage">
        <div className={`lobby-scene${sceneReady ? ' is-ready' : ''}`} ref={host} aria-hidden="true" />
        <div className="lobby-shade" />
        <div className="lobby-intro">
          <span className="lobby-kicker"><Clapperboard size={15} /> CineVerse cinema</span>
          <h1 id="lobby-title">Your night<br />starts here.</h1>
          <p>Step into the lobby, pick a film, and find your seat.</p>
          <div className="lobby-actions">
            <Link className="btn lobby-primary" to="/movies">Browse movies <ArrowRight size={18} /></Link>
            {sceneReady ? (
              auditorium ? (
                <>
                  {auditorium === 'playing' ? (
                    <button type="button" className="btn lobby-secondary" onClick={() => sceneRef.current?.skipAuditorium()}>
                      Skip intro
                    </button>
                  ) : (
                    <button type="button" className="btn lobby-secondary" onClick={pickSeats} disabled={findingShow}>
                      {findingShow ? 'Finding a show…' : 'Pick seats'} <ArrowRight size={16} />
                    </button>
                  )}
                  <button type="button" className="btn lobby-secondary" onClick={leaveAuditorium} disabled={findingShow}>
                    Back to lobby
                  </button>
                </>
              ) : (
                <>
                  {exploring && <button type="button" className="btn lobby-secondary" onClick={enterAuditorium}>Enter auditorium</button>}
                  <button type="button" className="btn lobby-secondary" onClick={toggleExplore}>
                    {exploring ? 'Back to entrance' : 'Explore lobby'}
                  </button>
                </>
              )
            ) : movies.length > 0 && (
              <a className="btn lobby-secondary" href="#lobby-films">Now showing <ArrowDown size={16} /></a>
            )}
          </div>
        </div>
        {auditorium === 'ready' && featured && <p className="lobby-screen-title" role="status">Pick seats for <strong>{featured.title}</strong></p>}
        {sceneReady && !auditorium && <div className="lobby-hint" aria-hidden="true">{highlighted ? `${highlighted.title} · View showtimes` : 'Move or drag to look around · Select a poster'}</div>}
      </div>
      {movies.length > 0 && (
        <div className="lobby-films" id="lobby-films" aria-label="Now showing">
          {movies.map((movie) => (
            <Link className="lobby-film" key={movie.id} to={showtimes(movie)} aria-label={`${movie.title} showtimes`}>
              <Poster src={movie.poster_url} alt="" />
              <span className="lobby-film-title">{movie.title}</span>
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
