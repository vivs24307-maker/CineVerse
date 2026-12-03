import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { CalendarPlus, Share2, MapPin, Clock, Users } from 'lucide-react';
import { api } from '../api.js';
import { useToast } from '../context/ToastContext.jsx';
import { ErrorBox, Loader, Poster, useAsync } from '../components/ui.jsx';
import { EVENT_STYLE, eventArt, fmtDate, fmtTime, inr, parseLocal } from '../utils.js';
import { downloadIcs, shareOrCopy } from '../lib/calendar.js';

/** The pass for a concert / show / table booking: QR code, details, add-to-calendar and share. */
export default function EventTicket() {
  const { code } = useParams();
  const { state } = useLocation();
  const toast = useToast();
  const q = useAsync(() => api.get(`/events/bookings/${code}`), [code]);
  const [busy, setBusy] = useState(false);

  if (q.loading) return <Loader />;
  if (q.error) return <div className="container section"><ErrorBox error={q.error} /></div>;
  const b = q.data.booking;
  const cancelled = b.status === 'CANCELLED';
  const style = EVENT_STYLE[b.event_type] || EVENT_STYLE.activity;
  const when = b.slot_time ? `${b.starts_at.slice(0, 10)}T${b.slot_time}` : b.starts_at;
  const canCancel = !cancelled && parseLocal(b.starts_at) - Date.now() > 2 * 36e5;

  const cancel = async () => {
    setBusy(true);
    try {
      const res = await api.post(`/events/bookings/${b.code}/cancel`);
      toast(`Cancelled. ${inr(res.refund)} will be refunded.`, 'success');
      q.setData({ booking: res.booking });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const share = async () => {
    const r = await shareOrCopy({ title: b.event_title, text: `I'm going to ${b.event_title} on ${fmtDate(when)} at ${b.venue_name}!` });
    if (r === 'copied') toast('Link copied', 'success');
  };

  return (
    <div className="container section narrow">
      {state?.justBooked && (
        <div className="success-banner">
          <div className="check">✓</div>
          <div>
            <h2>You're in!</h2>
            <p className="muted">Show this pass at the entrance. It's also saved in <Link className="link" to="/bookings?tab=events">My bookings</Link>.</p>
          </div>
        </div>
      )}

      <div className={`pass ${cancelled ? 'cancelled' : ''}`} style={{ '--a': style.from, '--b': style.to }}>
        <div className="pass-top">
          <div className="pass-art"><Poster src={b.poster_url} alt={b.event_title} fallback={eventArt(b.event_title, b.event_type)} /></div>
          <div className="pass-head">
            <span className="pass-type">{style.label} · {b.event_category}</span>
            <h2>{b.event_title}</h2>
            {b.artist_or_host && <p>{b.artist_or_host}</p>}
          </div>
        </div>
        <div className="pass-grid">
          <div><small>Date</small><strong>{fmtDate(when, { weekday: 'short', day: 'numeric', month: 'short' })}</strong></div>
          <div><small>{b.slot_time ? 'Table at' : 'Starts'}</small><strong>{fmtTime(when)}</strong></div>
          <div><small>Pass</small><strong>{b.tier_name}</strong></div>
          <div><small>{b.event_type === 'dining' ? 'Guests' : 'Admits'}</small><strong>{b.quantity}</strong></div>
        </div>
        <p className="pass-venue"><MapPin size={14} /> {b.venue_name}{b.venue_area ? `, ${b.venue_area}` : ''}, {b.city_name}</p>
        <div className="ticket-tear" />
        <div className="pass-bottom">
          <div className="pass-qr">
            {cancelled ? <div className="cancelled-stamp">CANCELLED</div> : (
              <QRCodeSVG value={`CINEVERSE-EVENT:${b.code}:${b.quantity}`} size={124} bgColor="#ffffff" fgColor="#111111" includeMargin />
            )}
          </div>
          <div className="pass-meta">
            <div><small>Booking ID</small><strong className="mono">{b.code}</strong></div>
            <div><small>Paid via {b.payment_method}</small><strong>{inr(b.total)}</strong></div>
            {b.duration_min && <div className="pass-mini"><Clock size={13} /> {Math.round(b.duration_min / 6) / 10} hrs <Users size={13} /> {b.age_limit}</div>}
            {cancelled && b.refund_amount != null && <div><small>Refunded</small><strong>{inr(b.refund_amount)}</strong></div>}
          </div>
        </div>
      </div>

      <div className="ticket-actions">
        {!cancelled && (
          <button className="btn btn-ghost" onClick={() => downloadIcs({
            uid: b.code, title: b.event_title, startsAt: when, durationMin: b.duration_min || 120,
            location: `${b.venue_name}, ${b.venue_area || ''} ${b.city_name}`.trim(), description: `CineVerse pass ${b.code} · ${b.tier_name} × ${b.quantity}`,
          })}><CalendarPlus size={17} /> Add to calendar</button>
        )}
        <button className="btn btn-ghost" onClick={share}><Share2 size={17} /> Share</button>
        {canCancel && <button className="btn btn-ghost danger-text" disabled={busy} onClick={cancel}>{busy ? 'Cancelling…' : 'Cancel pass'}</button>}
        <Link to="/events" className="btn btn-primary">Explore more</Link>
      </div>
    </div>
  );
}
