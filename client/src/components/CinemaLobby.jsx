import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, Clapperboard } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Poster } from './ui.jsx';
import './cinemaLobby.css';

function showtimes(movie) {
  return `/movies/${movie.slug}/tickets`;
}

export default function CinemaLobby({ movies }) {
  const host = useRef(null);
  const navigate = useNavigate();
  const [sceneReady, setSceneReady] = useState(false);

  useEffect(() => {
    if (!movies.length) return;
    let active = true;
    let scene;
    const element = host.current;
    setSceneReady(false);
    import('../three/cinemaLobby.js').then(({ mountCinemaLobby }) => {
      if (!active) return;
      scene = mountCinemaLobby(element, movies, {
        select: (movie) => navigate(showtimes(movie)),
        availability: (ready) => { if (active) setSceneReady(ready); },
      });
      setSceneReady(true);
    }).catch(() => { if (active) setSceneReady(false); });

    return () => {
      active = false;
      scene?.dispose();
    };
  }, [movies, navigate]);

  return (
    <section className="cinema-lobby" aria-labelledby="lobby-title">
      <div className="lobby-stage">
        <div className={`lobby-scene${sceneReady ? ' is-ready' : ''}`} ref={host} aria-hidden="true" />
        <div className="lobby-shade" />
        <div className="lobby-intro">
          <span className="lobby-kicker"><Clapperboard size={15} /> CineVerse cinema</span>
          <h1 id="lobby-title">Your night<br />starts here.</h1>
          <p>Step into the lobby, pick a film, and find your seat.</p>
          <div className="lobby-actions">
            <Link className="btn lobby-primary" to="/movies">Browse movies <ArrowRight size={18} /></Link>
            {movies.length > 0 && <a className="btn lobby-secondary" href="#lobby-films">Now showing <ArrowDown size={16} /></a>}
          </div>
        </div>
        {sceneReady && <div className="lobby-hint" aria-hidden="true">Drag to look around · Select a poster</div>}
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
