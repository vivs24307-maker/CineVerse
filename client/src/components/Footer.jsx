import { Link } from 'react-router-dom';
import { useCity } from '../context/CityContext.jsx';

export default function Footer() {
  const { cities, chooseCity } = useCity();
  return (
    <footer className="site-footer">
      <div className="container footer-top">
        <div className="footer-brand">
          <div className="logo"><span className="logo-mark">▶</span><span>Cine<em>Verse</em></span></div>
          <p>Films, concerts, comedy and tables for two — picked, booked and in your pocket in under a minute.</p>
        </div>
        <div className="footer-cols">
          <div>
            <h4>Discover</h4>
            <Link to="/movies">Now showing</Link>
            <Link to="/movies?status=coming_soon">Coming soon</Link>
            <Link to="/events">Events</Link>
            <Link to="/events?type=dining">Dining</Link>
            <Link to="/cinemas">Cinemas</Link>
          </div>
          <div>
            <h4>Your account</h4>
            <Link to="/bookings">My bookings</Link>
            <Link to="/saved">Saved</Link>
            <Link to="/profile">CineVerse Premium</Link>
            <Link to="/offers">Offers</Link>
          </div>
          <div>
            <h4>Cities</h4>
            {cities.map((c) => (
              <button key={c.id} className="footer-city" onClick={() => { chooseCity(c.slug); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>{c.name}</button>
            ))}
          </div>
        </div>
      </div>
      <section className="container footer-bottom" aria-label="Credits">
        <a href="https://www.themoviedb.org" aria-label="The Movie Database">
          <img src="https://www.themoviedb.org/assets/v4/logos/v2/blue_square_2-d537fb228cf3ded904ef09b136fe3fec72548ebc1fea3fbbd1ad9e36364db38b.svg"
            alt="TMDB" width="52" height="38" loading="lazy" />
        </a>
        <span>This product uses the TMDB API but is not endorsed or certified by TMDB.</span>
      </section>
      <div className="container footer-bottom">
        <span>© {new Date().getFullYear()} CineVerse</span>
        <span>Payments are simulated — no real money is charged.</span>
      </div>
    </footer>
  );
}
