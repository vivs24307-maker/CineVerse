import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { prefersReducedMotion } from './prefs.js';

// How long the blades take to cover the screen, and to lift away again (keep in sync with motion.css)
const COVER_MS = 480;
const REVEAL_MS = 780;

const SECTION_NAMES = {
  '': 'For you',
  movies: 'Movies',
  events: 'Going out',
  cinemas: 'Cinemas',
  offers: 'Offers',
  saved: 'Saved',
  bookings: 'Bookings',
  passes: 'Your pass',
  profile: 'Profile',
  admin: 'Admin',
  login: 'Sign in',
  register: 'Join',
};
const EVENT_TYPE_NAMES = { concert: 'Concerts', comedy: 'Comedy', dining: 'Dining', sports: 'Sports', play: 'Theatre', activity: 'Activities' };

// The booking flow stays instant: no curtain into or out of seats and checkout
const NO_CURTAIN = new Set(['shows', 'checkout']);

const sectionOf = (pathname) => pathname.split('/')[1] || '';

function labelFor(loc) {
  const section = sectionOf(loc.pathname);
  if (section === 'events' && loc.pathname === '/events') {
    const type = new URLSearchParams(loc.search).get('type');
    if (type && EVENT_TYPE_NAMES[type]) return EVENT_TYPE_NAMES[type];
  }
  return SECTION_NAMES[section] ?? 'CineVerse';
}

/**
 * Moving between sections (Home → Movies → Going out …) plays a short curtain: a pink blade and an
 * ink blade sweep up, the destination's name flashes in huge outlined letters, then both lift away.
 * The new page is swapped in while the screen is covered, so there is never a flash of half-loaded UI.
 *
 * Returns the location the <Routes> should render, plus the curtain element.
 */
export function useCurtainLocation() {
  const location = useLocation();
  const [shown, setShown] = useState(location);
  const [curtain, setCurtain] = useState(null); // { label, phase: 'in' | 'out' }
  const timers = useRef([]);
  const shownRef = useRef(location);

  useEffect(() => {
    const prev = shownRef.current;
    if (location.key === prev.key) return undefined;
    const from = sectionOf(prev.pathname);
    const to = sectionOf(location.pathname);
    // Inside one section (filters, search, details) there is no curtain, except when a category tab in
    // the top bar switches what the section shows (e.g. Concerts → Comedy), which asks for one via state.
    const tabSwitch = location.state?.curtain && location.search !== prev.search;
    const sameSection = from === to && !tabSwitch;
    const skip = location.state?.motionRoute || sameSection || NO_CURTAIN.has(from) || NO_CURTAIN.has(to) || prefersReducedMotion();

    timers.current.forEach(clearTimeout);
    timers.current = [];
    if (skip) {
      shownRef.current = location;
      setShown(location);
      setCurtain(null);
      return undefined;
    }
    const label = labelFor(location);
    setCurtain({ label, phase: 'in' });
    timers.current.push(
      setTimeout(() => {
        shownRef.current = location;
        setShown(location);
        window.scrollTo(0, 0);
        setCurtain({ label, phase: 'out' });
      }, COVER_MS),
      setTimeout(() => setCurtain(null), COVER_MS + REVEAL_MS),
    );
    return undefined;
  }, [location]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const element = curtain ? (
    <div className={`curtain is-${curtain.phase}`} aria-hidden="true">
      <div className="curtain-blade curtain-blade-accent" />
      <div className="curtain-blade curtain-blade-ink">
        <span className={`curtain-label ${curtain.label.length > 9 ? 'is-long' : ''}`}>
          {curtain.label}<span className="curtain-dot">.</span>
        </span>
      </div>
    </div>
  ) : null;

  return { location: shown, curtain: element };
}
