import { useRecentlyViewed } from '../lib/recentlyViewed.js';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Calendar, Clock, MapPin, ShieldCheck, Ticket, Users, CheckCircle2 } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { ErrorBox, Loader, Poster, useAsync } from '../components/ui.jsx';
import { eventArt, fmtDate, fmtDuration, fmtTime, inr } from '../utils.js';
import SaveButton from '../components/SaveButton.jsx';
import PracticeNotice from '../components/PracticeNotice.jsx';

const DINING_SLOTS = ['18:30', '19:30', '20:30', '21:30'];
const PAYMENT_METHODS = [
  { id: 'UPI', label: 'UPI (GPay / PhonePe)' },
  { id: 'CARD', label: 'Credit / Debit Card' },
  { id: 'NETBANKING', label: 'Netbanking' },
  { id: 'WALLET', label: 'Wallet' },
];

export default function EventDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const evQ = useAsync(() => api.get(`/events/${id}`), [id]);
  const [tierId, setTierId] = useState(null);
  const [qty, setQty] = useState(1);
  const [slotTime, setSlotTime] = useState('19:30');
  const [coupon, setCoupon] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('UPI');
  const [quote, setQuote] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const ev = evQ.data?.event;
  useRecentlyViewed('event', evQ.loading ? null : ev);

  useEffect(() => {
    if (ev?.tiers?.length && !tierId) {
      const firstAvail = ev.tiers.find((t) => t.remaining > 0) || ev.tiers[0];
      setTierId(firstAvail.id);
    }
  }, [ev, tierId]);

  useEffect(() => {
    if (!user || !ev || !tierId) {
      setQuote(null);
      return;
    }
    let active = true;
    api.post('/events/bookings/preview', {
      eventId: ev.id,
      tierId,
      quantity: qty,
      coupon: appliedCoupon || null,
    })
      .then((res) => active && setQuote(res.quote))
      .catch((err) => {
        if (active && appliedCoupon) {
          toast(err.message, 'error');
          setAppliedCoupon('');
        }
      });
    return () => { active = false; };
  }, [user, ev, tierId, qty, appliedCoupon, toast]);

  if (evQ.loading) return <Loader label="Loading event details…" />;
  if (evQ.error) return <div className="container section"><ErrorBox error={evQ.error} onRetry={evQ.reload} /></div>;

  const selectedTier = ev.tiers.find((t) => t.id === tierId) || ev.tiers[0];
  const maxQty = Math.max(1, Math.min(10, selectedTier?.remaining || 1));
  const needsSlot = ev.type === 'dining' || ev.type === 'activity';

  const handleBook = async () => {
    if (!user) {
      navigate('/login', { state: { from: `/events/${ev.slug}` } });
      return;
    }
    if (!selectedTier || selectedTier.remaining < qty) {
      toast('Not enough passes remaining in this tier', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post('/events/bookings', {
        eventId: ev.id,
        tierId: selectedTier.id,
        quantity: qty,
        slotTime: needsSlot ? slotTime : null,
        coupon: appliedCoupon || null,
        paymentMethod,
      });
      toast(`Pass confirmed! Code: ${res.booking.code}`, 'success');
      navigate(`/passes/${res.booking.code}`, { state: { justBooked: true } });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <section className="movie-banner">
        <div className="movie-banner-bg" style={{ backgroundImage: `url("${ev.backdrop_url || ev.poster_url || eventArt(ev.title, ev.type)}")` }} />
        <div className="container movie-banner-inner">
          <div className="movie-banner-poster">
            <Poster src={ev.poster_url} alt={ev.title} fallback={eventArt(ev.title, ev.type)} />
          </div>
          <div className="movie-banner-info">
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span className="pill pill-gold" style={{ textTransform: 'uppercase' }}>{ev.type}</span>
              <span className="pill">{ev.category}</span>
            </div>
            <h1>{ev.title}</h1>
            {ev.tagline && <p className="hero-tagline">{ev.tagline}</p>}
            <div className="meta-row">
              <span><Calendar size={14} style={{ verticalAlign: -2 }} /> {fmtDate(ev.starts_at)} · {fmtTime(ev.starts_at)}</span>
              <span><Clock size={14} style={{ verticalAlign: -2 }} /> {fmtDuration(ev.duration_min)}</span>
              <span><Users size={14} style={{ verticalAlign: -2 }} /> {ev.age_limit}</span>
            </div>
            <p className="small">
              <MapPin size={14} style={{ verticalAlign: -2 }} /> <strong>{ev.venue_name}</strong>
              {ev.venue_area ? ` · ${ev.venue_area}` : ''}{ev.city_name ? `, ${ev.city_name}` : ''}
            </p>
            <div className="row gap-sm" style={{ marginTop: 6 }}>
              <SaveButton kind="event" id={ev.id} title={ev.title} variant="glass" label />
            </div>
          </div>
        </div>
      </section>

      <div className="container section event-detail-layout">
        <div>
          <div className="block">
            <h2>About the experience</h2>
            <p className="lead">{ev.description}</p>
            {ev.artist_or_host && (
              <p className="small muted" style={{ marginTop: 10 }}>
                Featuring / Hosted by: <strong style={{ color: 'var(--text)' }}>{ev.artist_or_host}</strong>
              </p>
            )}
          </div>

          <div className="block">
            <h2>Venue & Amenities</h2>
            <p><strong>{ev.venue_name}</strong></p>
            {ev.venue_address && <p className="muted small">{ev.venue_address}</p>}
            <div className="chip-row" style={{ marginTop: 10 }}>
              {(ev.amenities || []).map((a) => (
                <span key={a} className="chip static"><CheckCircle2 size={13} /> {a}</span>
              ))}
            </div>
          </div>
        </div>

        <aside className="card event-booking-panel">
          <h3><Ticket size={18} style={{ verticalAlign: -3, marginRight: 6 }} /> Select Passes</h3>

          <div className="tier-list">
            {ev.tiers.map((t) => {
              const soldOut = t.remaining <= 0;
              return (
                <button
                  key={t.id}
                  type="button"
                  disabled={soldOut}
                  className={`tier-option ${tierId === t.id ? 'active' : ''}`}
                  onClick={() => {
                    setTierId(t.id);
                    setQty((q) => Math.min(q, Math.max(1, t.remaining)));
                  }}
                >
                  <div className="row between">
                    <strong>{t.name}</strong>
                    <strong>{inr(t.price)}</strong>
                  </div>
                  <p className="muted small" style={{ textAlign: 'left', marginTop: 4 }}>{t.description}</p>
                  <span className="small" style={{ color: soldOut ? 'var(--danger)' : 'var(--muted)' }}>
                    {soldOut ? 'Sold out' : `${t.remaining} left`}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="row between" style={{ marginTop: 14 }}>
            <span className="small">Quantity</span>
            <div className="qty-stepper">
              <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Decrease quantity">-</button>
              <span>{qty}</span>
              <button type="button" onClick={() => setQty((q) => Math.min(maxQty, q + 1))} aria-label="Increase quantity">+</button>
            </div>
          </div>

          {needsSlot && (
            <div style={{ marginTop: 14 }}>
              <span className="small muted" style={{ display: 'block', marginBottom: 6 }}>Preferred time slot</span>
              <div className="chip-row">
                {DINING_SLOTS.map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    className={`chip ${slotTime === slot ? 'active' : ''}`}
                    onClick={() => setSlotTime(slot)}
                  >
                    {slot}
                  </button>
                ))}
              </div>
            </div>
          )}

          {user && (
            <>
              <div className="row" style={{ marginTop: 14, gap: 8 }}>
                <input
                  value={coupon}
                  onChange={(e) => setCoupon(e.target.value)}
                  placeholder="Promo code (e.g. FIRST50)"
                  aria-label="Promo code"
                />
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setAppliedCoupon(coupon.trim())}
                >
                  Apply
                </button>
              </div>

              <div style={{ marginTop: 14 }}>
                <span className="small muted" style={{ display: 'block', marginBottom: 6 }}>Payment method</span>
                <div className="payment-methods-mini">
                  {PAYMENT_METHODS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`chip ${paymentMethod === m.id ? 'active' : ''}`}
                      onClick={() => setPaymentMethod(m.id)}
                    >
                      {m.id}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          <PracticeNotice />

          <div className="event-summary-box">
            <div className="row between small">
              <span>{selectedTier?.name} × {qty}</span>
              <span>{inr(quote ? quote.ticketAmount : (selectedTier?.price || 0) * qty)}</span>
            </div>
            {quote && (
              <>
                <div className="row between small muted">
                  <span>Convenience fee</span>
                  <span>{quote.convenienceFee === 0 ? 'FREE' : inr(quote.convenienceFee)}</span>
                </div>
                {quote.discount > 0 && (
                  <div className="row between small" style={{ color: 'var(--success)' }}>
                    <span>Savings</span>
                    <span>-{inr(quote.discount)}</span>
                  </div>
                )}
              </>
            )}
            <div className="row between" style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
              <strong>Total</strong>
              <strong>{inr(quote ? quote.total : (selectedTier?.price || 0) * qty)}</strong>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary btn-lg"
            style={{ width: '100%', marginTop: 12 }}
            disabled={submitting || !selectedTier || selectedTier.remaining < 1}
            onClick={handleBook}
          >
            {!user ? 'Sign in to book' : submitting ? 'Confirming…' : 'Confirm & Get Pass'}
          </button>

          <p className="muted small" style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={14} /> Instant confirmation · Cancel up to 2 hrs before start
          </p>
          <p className="muted small" style={{ marginTop: 4 }}>
            <Link to="/events">← Back to all events</Link>
          </p>
        </aside>
      </div>
    </>
  );
}
