import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { ErrorBox, Loader, useAsync } from '../components/ui.jsx';

export function CheckIn() {
  const [code, setCode] = useState('');
  const [result, setResult] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const video = useRef(null);

  async function checkIn(value) {
    setCode(value);
    setBusy(true);
    setResult(null);
    try {
      const { ticket } = await api.post('/admin/checkin', { code: value });
      setResult({ message: `Valid ticket · ${ticket.code} checked in` });
    } catch (error) {
      setResult({ error, message: error.message });
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!scanning) return;
    let active = true;
    let stream;
    let timer;
    const scan = async () => {
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        video.current.srcObject = stream;
        await video.current.play();
        const read = async () => {
          if (!active) return;
          try {
            const [qr] = await detector.detect(video.current);
            if (!active) return;
            if (qr?.rawValue) {
              setScanning(false);
              void checkIn(qr.rawValue);
              return;
            }
            timer = setTimeout(read, 200);
          } catch {
            if (active) {
              setResult({ error: true, message: 'Unable to read the camera. Enter the ticket code below.' });
              setScanning(false);
            }
          }
        };
        void read();
      } catch {
        if (active) {
          setResult({ error: true, message: 'Camera unavailable. Enter the code or use a handheld scanner.' });
          setScanning(false);
        }
      }
    };
    void scan();
    return () => {
      active = false;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [scanning]);

  return (
    <section className="card">
      <h3>Ticket check-in</h3>
      <form className="form" onSubmit={(e) => { e.preventDefault(); setScanning(false); void checkIn(code); }}>
        <label>Booking code or QR text<input required value={code} onChange={(e) => setCode(e.target.value)} /></label>
        <div className="tabs">
          <button className="btn btn-primary" disabled={busy}>Check in</button>
          {typeof window.BarcodeDetector === 'function' && (
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => setScanning(!scanning)}>
              {scanning ? 'Stop camera' : 'Scan with camera'}
            </button>
          )}
        </div>
      </form>
      {scanning && <video ref={video} muted playsInline className="checkin-video" aria-label="Ticket scanner preview" />}
      {result && <p className={result.error ? 'hold-warning' : 'checkin-success'} role="status">{result.message}</p>}
    </section>
  );
}

const newTier = () => ({ name: '', description: '', price: '', capacity: 100 });
const newEvent = () => ({ title: '', type: 'concert', category: '', venue_id: '', starts_at: '', duration_min: 120, age_limit: 'All ages', artist_or_host: '', description: '', poster_url: '', status: 'upcoming', featured: 0, tiers: [newTier()] });
const newVenue = () => ({ name: '', city_id: '', area: '', address: '', category: 'arena' });

export function AdminEvents() {
  const events = useAsync(() => api.get('/admin/events'), []);
  const locations = useAsync(() => api.get('/admin/venues'), []);
  const [event, setEvent] = useState(newEvent);
  const [venue, setVenue] = useState(newVenue);
  const [feedback, setFeedback] = useState(null);
  const [busy, setBusy] = useState(false);
  const updateEvent = (key, value) => setEvent((current) => ({ ...current, [key]: value }));
  const updateVenue = (key, value) => setVenue((current) => ({ ...current, [key]: value }));

  async function save(e, kind, value, reload, onSaved) {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const path = `/admin/${kind}s`;
      const data = await (value.id ? api.patch(`${path}/${value.id}`, value) : api.post(path, value));
      onSaved(data[kind]);
      reload();
      setFeedback({ message: `${kind === 'event' ? 'Event' : 'Venue'} saved.` });
    } catch (error) {
      setFeedback({ error, message: error.message });
    } finally {
      setBusy(false);
    }
  }

  if (!events.data && events.loading || !locations.data && locations.loading) return <Loader />;
  if (events.error || locations.error) return <ErrorBox error={events.error || locations.error} />;
  return (
    <div className="admin-platform">
      {feedback && <p role="status" className={feedback.error ? 'hold-warning' : 'checkin-success'}>{feedback.message}</p>}
      <section className="card">
        <h3>Events</h3>
        <form className="form" onSubmit={(e) => save(e, 'event', event, events.reload, setEvent)}>
          <label>Choose an event<select value={event.id || ''} onChange={(e) => setEvent(events.data.events.find((item) => item.id === Number(e.target.value)) || newEvent())}>
            <option value="">New event</option>
            {events.data.events.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.starts_at.replace('T', ' ')}</option>)}
          </select></label>
          <label>Title<input required value={event.title} onChange={(e) => updateEvent('title', e.target.value)} /></label>
          <label>Type<select value={event.type} onChange={(e) => updateEvent('type', e.target.value)}>
            {['concert', 'comedy', 'sports', 'play', 'dining', 'activity'].map((type) => <option key={type}>{type}</option>)}
          </select></label>
          <label>Category<input required value={event.category} onChange={(e) => updateEvent('category', e.target.value)} /></label>
          <label>Venue<select required value={event.venue_id} onChange={(e) => updateEvent('venue_id', e.target.value)}>
            <option value="">Choose a venue</option>
            {locations.data.venues.map((item) => <option key={item.id} value={item.id}>{item.name} · {locations.data.cities.find((city) => city.id === item.city_id)?.name}</option>)}
          </select></label>
          <label>Start time (IST)<input type="datetime-local" required value={event.starts_at} onChange={(e) => updateEvent('starts_at', e.target.value)} /></label>
          <label>Duration (minutes)<input type="number" required min="1" value={event.duration_min} onChange={(e) => updateEvent('duration_min', e.target.value)} /></label>
          <label>Status<select value={event.status} onChange={(e) => updateEvent('status', e.target.value)}>
            {['upcoming', 'sold_out', 'archived'].map((status) => <option key={status} value={status}>{status.replace('_', ' ')}</option>)}
          </select></label>
          <label>Artist or host<input value={event.artist_or_host || ''} onChange={(e) => updateEvent('artist_or_host', e.target.value)} /></label>
          <label>Description<textarea value={event.description || ''} onChange={(e) => updateEvent('description', e.target.value)} /></label>
          <label>Poster URL<input type="url" value={event.poster_url || ''} onChange={(e) => updateEvent('poster_url', e.target.value)} /></label>
          {event.tiers.map((tier, index) => (
            <fieldset key={tier.id ?? `new-${index}`} className="form">
              <legend>Ticket tier {index + 1}</legend>
              {[['name', 'Name', 'text'], ['description', 'Description', 'text'], ['price', 'Price (₹)', 'number'], ['capacity', 'Capacity', 'number']].map(([key, label, type]) => (
                <label key={key}>{label}<input type={type} required={key !== 'description'} min={key === 'capacity' ? tier.sold || 0 : 0}
                  step={key === 'price' ? '0.01' : undefined} value={tier[key] ?? ''} onChange={(e) => updateEvent('tiers', event.tiers.map((item, i) => i === index ? { ...item, [key]: e.target.value } : item))} /></label>
              ))}
              {event.tiers.length > 1 && !tier.sold && <button type="button" className="btn btn-ghost" onClick={() => updateEvent('tiers', event.tiers.filter((_, i) => i !== index))}>Remove tier</button>}
            </fieldset>
          ))}
          <button type="button" className="btn btn-ghost" onClick={() => updateEvent('tiers', [...event.tiers, newTier()])}>Add tier</button>
          <button className="btn btn-primary" disabled={busy}>Save event</button>
        </form>
      </section>
      <section className="card">
        <h3>Venues</h3>
        <form className="form" onSubmit={(e) => save(e, 'venue', venue, locations.reload, setVenue)}>
          <label>Choose a venue<select value={venue.id || ''} onChange={(e) => setVenue(locations.data.venues.find((item) => item.id === Number(e.target.value)) || newVenue())}>
            <option value="">New venue</option>
            {locations.data.venues.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <label>City<select required value={venue.city_id} onChange={(e) => updateVenue('city_id', e.target.value)}>
            <option value="">Choose a city</option>
            {locations.data.cities.map((city) => <option key={city.id} value={city.id}>{city.name}</option>)}
          </select></label>
          {[['name', 'Venue name'], ['area', 'Area'], ['address', 'Address'], ['category', 'Category']].map(([key, label]) => (
            <label key={key}>{label}<input required={key === 'name'} value={venue[key] ?? ''} onChange={(e) => updateVenue(key, e.target.value)} /></label>
          ))}
          <button className="btn btn-primary" disabled={busy}>Save venue</button>
        </form>
      </section>
    </div>
  );
}
