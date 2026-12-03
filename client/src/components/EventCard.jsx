import { Link } from 'react-router-dom';
import { ArrowRight, MapPin } from 'lucide-react';
import { Poster } from './ui.jsx';
import SaveButton from './SaveButton.jsx';
import { EVENT_STYLE, eventArt, fmtTime, inr, parseLocal } from '../utils.js';

/** District-style event card: wide picture, a calendar tab with the date, venue and "from" price. */
export default function EventCard({ ev, wide = false }) {
  const d = parseLocal(ev.starts_at);
  const style = EVENT_STYLE[ev.type] || EVENT_STYLE.activity;
  return (
    <Link to={`/events/${ev.slug}`} className={`ev-card ${wide ? 'wide' : ''}`} data-tilt="7">
      <div className="ev-media">
        <Poster src={ev.poster_url} alt={ev.title} fallback={eventArt(ev.title, ev.type)} />
        <div className="ev-date" aria-label={d.toDateString()}>
          <small>{d.toLocaleDateString('en-IN', { month: 'short' }).toUpperCase()}</small>
          <strong>{d.getDate()}</strong>
          <small>{d.toLocaleDateString('en-IN', { weekday: 'short' }).toUpperCase()}</small>
        </div>
        <span className="ev-type" style={{ '--type': style.from }}>{style.label}</span>
        {ev.featured && <span className="ev-hot">🔥 Selling fast</span>}
        <SaveButton kind="event" id={ev.id} title={ev.title} />
        <span className="ev-go" aria-hidden="true"><ArrowRight size={16} /></span>
        <span className="tilt-glare" aria-hidden="true" />
      </div>
      <div className="ev-body">
        <h3 title={ev.title}>{ev.title}</h3>
        <p className="ev-venue"><MapPin size={13} /> <span>{ev.venue_name}{ev.venue_area ? `, ${ev.venue_area}` : ''}</span></p>
        <div className="ev-foot">
          <span className="ev-when">{fmtTime(ev.starts_at)} · {ev.category}</span>
          <strong>{inr(ev.price_min)} <small>onwards</small></strong>
        </div>
      </div>
    </Link>
  );
}
