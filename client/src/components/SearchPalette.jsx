import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Film, Sparkles, MapPin, User, CornerDownLeft, X, Clock } from 'lucide-react';
import { api, qs } from '../api.js';
import { useCity } from '../context/CityContext.jsx';
import { Poster } from './ui.jsx';
import { eventArt, fmtDate } from '../utils.js';

const RECENT_KEY = 'cineverse_recent_searches';
const readRecent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; } };
const SUGGESTIONS = ['Ramayana', 'IMAX', 'Comedy', 'Ranbir Kapoor', 'Concert', 'Christopher Nolan'];

/**
 * One search box for everything (films, people, events, cinemas). Opens with Ctrl/⌘+K or "/".
 * Arrow keys move through the results, Enter opens one.
 */
export default function SearchPalette({ open, onClose }) {
  const navigate = useNavigate();
  const { citySlug } = useCity();
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState(readRecent);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setQ(''); setRes(null); setActive(0); setRecent(readRecent());
    setTimeout(() => inputRef.current?.focus(), 30);
  }, [open]);

  // Debounced live search
  useEffect(() => {
    if (!open) return undefined;
    const term = q.trim();
    if (term.length < 2) { setRes(null); return undefined; }
    let alive = true;
    const t = setTimeout(() => {
      api.get(`/search${qs({ q: term, city: citySlug })}`).then((d) => { if (alive) { setRes(d); setActive(0); } }).catch(() => {});
    }, 160);
    return () => { alive = false; clearTimeout(t); };
  }, [q, open, citySlug]);

  const items = res ? [
    ...res.movies.map((m) => ({ key: `m${m.id}`, group: 'Movies', to: `/movies/${m.slug}`, title: m.title, sub: `${m.genres.join(' · ')}${m.status === 'coming_soon' ? ' · Coming soon' : ''}`, img: m.poster_url, kind: 'movie' })),
    ...res.people.map((p) => ({ key: `p${p.name}`, group: 'People', to: `/movies/${p.movies[0].slug}`, title: p.name, sub: p.movies.map((x) => x.title).join(', '), icon: User })),
    ...res.events.map((e) => ({ key: `e${e.id}`, group: 'Events & dining', to: `/events/${e.slug}`, title: e.title, sub: `${fmtDate(e.starts_at)} · ${e.venue_name}`, img: e.poster_url, art: eventArt(e.title, e.type), kind: 'event' })),
    ...res.cinemas.map((c) => ({ key: `c${c.id}`, group: 'Cinemas', to: `/cinemas/${c.id}`, title: c.name, sub: c.address, icon: MapPin })),
  ] : [];

  const go = (item) => {
    const term = q.trim();
    if (term) {
      const next = [term, ...recent.filter((r) => r.toLowerCase() !== term.toLowerCase())].slice(0, 5);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    }
    onClose();
    navigate(item.to);
  };

  const onKey = (e) => {
    if (e.key === 'Escape') onClose();
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') {
      if (items[active]) go(items[active]);
      else if (q.trim()) { onClose(); navigate(`/movies?q=${encodeURIComponent(q.trim())}`); }
    }
  };

  if (!open) return null;
  let lastGroup = null;

  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search CineVerse">
        <div className="palette-input">
          <Search size={20} aria-hidden="true" />
          <input
            ref={inputRef}
            id="palette-search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
            placeholder="Search films, actors, events, cinemas…"
            aria-label="Search"
            autoComplete="off"
          />
          <button className="palette-close" onClick={onClose} aria-label="Close search"><X size={18} /></button>
        </div>

        <div className="palette-body">
          {!res && (
            <div className="palette-idle">
              {recent.length > 0 && (
                <>
                  <p className="palette-label">Recent</p>
                  <div className="palette-chips">
                    {recent.map((r) => <button key={r} onClick={() => setQ(r)}><Clock size={13} /> {r}</button>)}
                  </div>
                </>
              )}
              <p className="palette-label">Try</p>
              <div className="palette-chips">
                {SUGGESTIONS.map((s) => <button key={s} onClick={() => setQ(s)}>{s}</button>)}
              </div>
            </div>
          )}

          {res && items.length === 0 && (
            <div className="palette-empty">No results for “{q}”. Try a film title, an actor or a venue.</div>
          )}

          {items.map((it, i) => {
            const header = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            const Icon = it.icon || (it.kind === 'event' ? Sparkles : Film);
            return (
              <div key={it.key}>
                {header && <p className="palette-label">{header}</p>}
                <button
                  className={`palette-item ${i === active ? 'active' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(it)}
                >
                  {it.img !== undefined
                    ? <span className={`palette-thumb ${it.kind}`}><Poster src={it.img} alt={it.title} fallback={it.art} /></span>
                    : <span className="palette-icon"><Icon size={17} /></span>}
                  <span className="palette-text">
                    <strong>{it.title}</strong>
                    <small>{it.sub}</small>
                  </span>
                  {i === active && <CornerDownLeft size={15} className="palette-enter" />}
                </button>
              </div>
            );
          })}
        </div>
        <div className="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>Enter</kbd> open</span>
          <span><kbd>Esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}
