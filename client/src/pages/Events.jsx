import { Link, useSearchParams } from 'react-router-dom';
import {
  Sparkles,
  Music,
  Mic,
  Trophy,
  Theater,
  UtensilsCrossed,
  Compass,
  Search,
} from 'lucide-react';
import { api, qs } from '../api.js';
import { useCity } from '../context/CityContext.jsx';
import { Empty, ErrorBox, useAsync } from '../components/ui.jsx';
import { SectionSkeleton } from '../components/Skeleton.jsx';
import EventCard from '../components/EventCard.jsx';
import KineticText from '../motion/KineticText.jsx';

export const EVENT_TYPES = [
  { id: 'all', label: 'All', icon: Sparkles },
  { id: 'concert', label: 'Concerts', icon: Music },
  { id: 'comedy', label: 'Comedy', icon: Mic },
  { id: 'sports', label: 'Sports', icon: Trophy },
  { id: 'play', label: 'Plays', icon: Theater },
  { id: 'dining', label: 'Dining', icon: UtensilsCrossed },
  { id: 'activity', label: 'Activities', icon: Compass },
];

export default function Events() {
  const [params, setParams] = useSearchParams();
  const { city, citySlug } = useCity();

  const type = params.get('type') || 'all';
  const q = params.get('q') || '';
  const sort = params.get('sort') || 'popular';

  const eventsQ = useAsync(
    () => api.get(`/events${qs({ city: citySlug, type, q, sort })}`),
    [citySlug, type, q, sort],
  );

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (!value || (key === 'type' && value === 'all') || (key === 'sort' && value === 'popular')) {
      next.delete(key);
    } else {
      next.set(key, value);
    }
    setParams(next);
  };

  const events = eventsQ.data?.events || [];
  const counts = eventsQ.data?.countsByType || {};

  return (
    <div className="container section">
      <div className="page-head">
        <div>
          <span className="eyebrow"><Sparkles size={14} /> Going out</span>
          <KineticText text={`${type === 'all' ? 'Things to do' : EVENT_TYPES.find((t) => t.id === type)?.label || 'Events'} in ${city?.name || 'your city'}`} />
          <p className="muted">Concerts, stand-up, sport, theatre and tables worth booking.</p>
        </div>
        <select
          value={sort}
          onChange={(e) => setParam('sort', e.target.value)}
          aria-label="Sort events"
        >
          <option value="popular">Popular first</option>
          <option value="date">Soonest date</option>
          <option value="price_asc">Price: Low to High</option>
          <option value="price_desc">Price: High to Low</option>
        </select>
      </div>

      <div className="event-toolbar">
        <div className="event-type-tabs" role="tablist" aria-label="Event categories">
          {EVENT_TYPES.map(({ id, label, icon: Icon }) => {
            const count = id === 'all'
              ? Object.values(counts).reduce((a, b) => a + b, 0)
              : (counts[id] || 0);
            return (
              <button
                key={id}
                role="tab"
                aria-selected={type === id}
                className={`chip chip-icon ${type === id ? 'active' : ''}`}
                onClick={() => setParam('type', id)}
              >
                <Icon size={15} />
                <span>{label}</span>
                {count > 0 && <span className="muted small">({count})</span>}
              </button>
            );
          })}
        </div>

        <div className="event-search-box">
          <Search size={16} className="muted" aria-hidden="true" />
          <input
            value={q}
            onChange={(e) => setParam('q', e.target.value)}
            placeholder="Search concerts, comedians, restaurants…"
            aria-label="Search events"
          />
        </div>
      </div>

      {eventsQ.loading ? (
        <SectionSkeleton count={4} />
      ) : eventsQ.error ? (
        <ErrorBox error={eventsQ.error} onRetry={eventsQ.reload} />
      ) : events.length === 0 ? (
        <Empty icon="🎭" title="No events match this filter">
          <button className="btn btn-primary" onClick={() => setParams({})}>
            Show all events in {city?.name || 'city'}
          </button>
        </Empty>
      ) : (
        <div className="ev-grid" data-reveal="stagger" key={`${type}-${sort}`}>
          {events.map((ev) => <EventCard key={ev.id} ev={ev} />)}
        </div>
      )}
    </div>
  );
}
