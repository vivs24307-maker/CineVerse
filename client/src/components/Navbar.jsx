import { motion, useReducedMotion } from 'motion/react';
import { spring } from '../motion/motion.js';
import { useScrollThreshold } from '../motion/smoothScroll.js';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Search, MapPin, Sun, Moon, ChevronDown, Ticket, User, ShieldAlert, LogOut, Heart,
  Sparkles, Film, Music, Mic, UtensilsCrossed, Trophy, Compass, Building2, BadgePercent,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useCity } from '../context/CityContext.jsx';
import { useSaved } from '../context/SavedContext.jsx';
import SearchPalette from './SearchPalette.jsx';

// The District-style strip of categories under the top bar
const CATEGORIES = [
  { to: '/', label: 'For you', icon: Sparkles, exact: true },
  { to: '/movies', label: 'Movies', icon: Film },
  { to: '/events?type=concert', label: 'Concerts', icon: Music },
  { to: '/events?type=comedy', label: 'Comedy', icon: Mic },
  { to: '/events?type=dining', label: 'Dining', icon: UtensilsCrossed },
  { to: '/events?type=sports', label: 'Sports', icon: Trophy },
  { to: '/events?type=activity', label: 'Activities', icon: Compass },
  { to: '/cinemas', label: 'Cinemas', icon: Building2 },
  { to: '/offers', label: 'Offers', icon: BadgePercent },
];

function isActive(cat, location) {
  const [path, query] = cat.to.split('?');
  if (cat.exact) return location.pathname === '/';
  if (query) return location.pathname.startsWith(path) && location.search.includes(query);
  if (path === '/events') return location.pathname.startsWith('/events') && !location.search.includes('type=');
  return location.pathname.startsWith(path);
}

export default function Navbar() {
  const { user, logout } = useAuth();
  const { city, setPickerOpen } = useCity();
  const { count: savedCount } = useSaved();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const scrolled = useScrollThreshold();
  const reduced = useReducedMotion();
  const menuRef = useRef(null);
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'dark');
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('cineverse_theme', next); } catch { /* private mode */ }
    setTheme(next);
  };

  useEffect(() => {
    const close = (e) => menuRef.current && !menuRef.current.contains(e.target) && setMenuOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  // Ctrl/⌘+K or "/" opens search from anywhere
  useEffect(() => {
    const onKey = (e) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
      if ((e.key?.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => { setMenuOpen(false); }, [location.pathname, location.search]);

  return (
    <>
      <header className={`topbar motion-topbar ${scrolled ? 'scrolled' : ''}`}>
        <div className="container topbar-row">
          <Link to="/" className="logo" aria-label="CineVerse home">
            <span className="logo-mark">▶</span><span>Cine<em>Verse</em></span>
          </Link>

          <button className="city-pill" onClick={() => setPickerOpen(true)} aria-label="Choose your city">
            <MapPin size={15} />
            <span>{city?.name || 'Select city'}</span>
            <ChevronDown size={14} />
          </button>

          <button className="search-trigger" onClick={() => setSearchOpen(true)} aria-label="Search">
            <Search size={17} />
            <span className="search-trigger-text">Search for films, events, restaurants…</span>
            <kbd className="search-kbd">{isMac ? '⌘' : 'Ctrl'} K</kbd>
          </button>

          <div className="topbar-actions">
            <button className="round-btn" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} title="Light / dark theme">
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            {user && (
              <Link to="/saved" className="round-btn hide-sm" aria-label={`Saved (${savedCount})`} title="Saved">
                <Heart size={18} />
                {savedCount > 0 && <span className="round-badge">{savedCount}</span>}
              </Link>
            )}
            {user ? (
              <div className="user-menu" ref={menuRef}>
                <button className="avatar-btn" onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen} aria-haspopup="menu">
                  <span className={`avatar ${user.plan === 'Premium' ? 'vip' : ''}`}>{user.name[0]?.toUpperCase()}</span>
                  <ChevronDown size={14} className="hide-sm" />
                </button>
                {menuOpen && (
                  <div className="dropdown" role="menu">
                    <div className="dropdown-head">
                      <strong>{user.name}</strong>
                      <small>{user.email}</small>
                      {user.plan === 'Premium' && <span className="pill pill-gold">★ Premium member</span>}
                    </div>
                    <Link to="/bookings" role="menuitem"><Ticket size={16} /> My bookings</Link>
                    <Link to="/saved" role="menuitem"><Heart size={16} /> Saved {savedCount > 0 && <span className="dropdown-count">{savedCount}</span>}</Link>
                    <Link to="/profile" role="menuitem"><User size={16} /> Profile & membership</Link>
                    {user.role === 'admin' && <Link to="/admin" role="menuitem"><ShieldAlert size={16} /> Admin dashboard</Link>}
                    <button role="menuitem" onClick={() => { logout(); navigate('/'); }}><LogOut size={16} /> Log out</button>
                  </div>
                )}
              </div>
            ) : (
              <Link to="/login" className="btn btn-primary btn-sm signin-btn">Sign in</Link>
            )}
          </div>
        </div>

        <motion.nav layoutScroll className="container cat-strip motion-cat-strip" aria-label="Categories">
          {CATEGORIES.map((c) => {
            const Icon = c.icon;
            return (
              <NavLink key={c.to} to={c.to} state={{ curtain: true }} className={() => `cat-link ${isActive(c, location) ? 'active' : ''}`}>
                <Icon size={16} />
                <span>{c.label}</span>
                {isActive(c, location) && <motion.span aria-hidden="true" className="cat-ink" layoutId={reduced ? undefined : "nav-ink"} transition={spring} />}
              </NavLink>
            );
          })}
        </motion.nav>
      </header>
      <SearchPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
    </>
  );
}
