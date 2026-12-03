import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useToast } from '../context/ToastContext.jsx';
import { Empty, ErrorBox, Loader, Poster, useAsync } from '../components/ui.jsx';
import { eventArt, fmtDate, fmtTime, inr, parseLocal } from '../utils.js';

export default function MyBookings() {
  const [params, setParams] = useSearchParams();
  const initialTab = params.get('tab') === 'events' ? 'events' : 'upcoming';
  const [tab, setTab] = useState(initialTab);
  const toast = useToast();

  const q = useAsync(() => api.get('/bookings'), []);
  const evQ = useAsync(() => api.get('/events/bookings/mine'), []);

  if (q.loading || evQ.loading) return <Loader />;
  if (q.error) return <div className="container section"><ErrorBox error={q.error} onRetry={q.reload} /></div>;
  if (evQ.error) return <div className="container section"><ErrorBox error={evQ.error} onRetry={evQ.reload} /></div>;

  const now = Date.now();
  const upcoming = q.data.bookings.filter((b) => b.status === 'CONFIRMED' && parseLocal(b.starts_at) > now)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const past = q.data.bookings.filter((b) => !upcoming.includes(b));
  const eventBookings = evQ.data?.bookings || [];

  const switchTab = (next) => {
    setTab(next);
    if (next === 'events') setParams({ tab: 'events' });
    else setParams({});
  };

  const cancelEventBooking = async (code) => {
    try {
      const res = await api.post(`/events/bookings/${code}/cancel`);
      toast(`Cancelled! Refund ${inr(res.refund)}`, 'success');
      evQ.reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const list = tab === 'upcoming' ? upcoming : past;

  return (
    <div className="container section narrow">
      <div className="section-head">
        <h2>My bookings</h2>
        <div className="tabs">
          <button className={tab === 'upcoming' ? 'active' : ''} onClick={() => switchTab('upcoming')}>
            Movies ({upcoming.length})
          </button>
          <button className={tab === 'events' ? 'active' : ''} onClick={() => switchTab('events')}>
            Events & Dining ({eventBookings.length})
          </button>
          <button className={tab === 'past' ? 'active' : ''} onClick={() => switchTab('past')}>
            Past & cancelled ({past.length})
          </button>
        </div>
      </div>

      {tab === 'events' ? (
        eventBookings.length === 0 ? (
          <Empty icon="🎭" title="No event or dining passes yet">
            <Link to="/events" className="btn btn-primary">Explore Going Out</Link>
          </Empty>
        ) : (
          <div className="booking-list">
            {eventBookings.map((eb) => (
              <div key={eb.id} className={`card booking-card ${eb.status === 'CANCELLED' ? 'is-cancelled' : ''}`}>
                <Link to={`/passes/${eb.code}`} className="booking-card-img"><Poster src={eb.poster_url} alt={eb.event_title} fallback={eventArt(eb.event_title, eb.event_type)} /></Link>
                <div className="booking-info">
                  <div className="row between">
                    <h3><Link to={`/passes/${eb.code}`}>{eb.event_title}</Link></h3>
                    <span className={`status status-${eb.status.toLowerCase()}`}>{eb.status}</span>
                  </div>
                  <p className="small">
                    {fmtDate(eb.starts_at)} · {eb.slot_time || fmtTime(eb.starts_at)} · {eb.tier_name} × {eb.quantity}
                  </p>
                  <p className="muted small">{eb.venue_name}, {eb.city_name} · Code: <strong>{eb.code}</strong></p>
                  <div className="row between" style={{ marginTop: 6 }}>
                    <strong>{inr(eb.total)}</strong>
                    {eb.status === 'CONFIRMED' && (
                      <button className="btn btn-ghost btn-sm" onClick={() => cancelEventBooking(eb.code)}>
                        Cancel pass
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : list.length === 0 ? (
        <Empty icon="🎟️" title={tab === 'upcoming' ? 'No upcoming shows' : 'Nothing here yet'}>
          <Link to="/movies" className="btn btn-primary">Browse movies</Link>
        </Empty>
      ) : (
        <div className="booking-list">
          {list.map((b) => (
            <Link key={b.id} to={`/bookings/${b.code}`} className={`card booking-card ${b.status === 'CANCELLED' ? 'is-cancelled' : ''}`}>
              <Poster src={b.poster_url} alt={b.movie_title} />
              <div className="booking-info">
                <div className="row between">
                  <h3>{b.movie_title}</h3>
                  <span className={`status status-${b.status.toLowerCase()}`}>{b.status === 'CONFIRMED' && parseLocal(b.starts_at) < now ? 'WATCHED' : b.status}</span>
                </div>
                <p className="small">{fmtDate(b.starts_at)} · {fmtTime(b.starts_at)} · {b.language} {b.format}</p>
                <p className="muted small">{b.theatre_name}</p>
                <div className="row between">
                  <span className="small">🎟️ {b.seats.map((s) => s.id).join(', ')}</span>
                  <strong>{inr(b.total)}</strong>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
