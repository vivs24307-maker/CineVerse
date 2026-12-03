import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Heart } from 'lucide-react';
import { api } from '../api.js';
import { useSaved } from '../context/SavedContext.jsx';
import { Empty, ErrorBox, Loader, MovieCard, useAsync } from '../components/ui.jsx';
import EventCard from '../components/EventCard.jsx';
import KineticText from '../motion/KineticText.jsx';

/** Everything the user marked "Interested". Un-saving a card hides it right away. */
export default function Saved() {
  const { isSaved } = useSaved();
  const q = useAsync(() => api.get('/saved'), []);
  const [tab, setTab] = useState('all');

  if (q.loading) return <Loader />;
  if (q.error) return <div className="container section"><ErrorBox error={q.error} onRetry={q.reload} /></div>;
  const movies = q.data.movies.filter((m) => isSaved('movie', m.id));
  const events = q.data.events.filter((e) => isSaved('event', e.id));
  const total = movies.length + events.length;

  return (
    <div className="container section page-saved">
      <div className="page-head">
        <div>
          <span className="eyebrow"><Heart size={14} /> Saved</span>
          <KineticText text="Things you're interested in" />
          <p className="muted">{total ? `${total} saved · we'll keep them here for you` : 'Tap the heart on any film or event to keep it here.'}</p>
        </div>
        {total > 0 && (
          <div className="seg">
            {[['all', 'All'], ['movies', `Films (${movies.length})`], ['events', `Events (${events.length})`]].map(([id, label]) => (
              <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>
            ))}
          </div>
        )}
      </div>

      {total === 0 ? (
        <Empty icon="♡" title="Nothing saved yet">
          <div className="row gap-sm">
            <Link to="/movies" className="btn btn-primary">Browse films</Link>
            <Link to="/events" className="btn btn-ghost">Explore events</Link>
          </div>
        </Empty>
      ) : (
        <>
          {tab !== 'events' && movies.length > 0 && (
            <section className="saved-group">
              <h2>Films</h2>
              <div className="movie-grid">{movies.map((m) => <MovieCard key={m.id} movie={m} />)}</div>
            </section>
          )}
          {tab !== 'movies' && events.length > 0 && (
            <section className="saved-group">
              <h2>Events & dining</h2>
              <div className="ev-grid">{events.map((e) => <EventCard key={e.id} ev={e} />)}</div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
