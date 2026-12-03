import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './prefs.js';

/** Counts up from 0 to `to` the first time it scrolls into view. `format` renders the number. */
export default function CountUp({ to = 0, duration = 1400, format = (n) => n.toLocaleString('en-IN'), className }) {
  const ref = useRef(null);
  const [value, setValue] = useState(() => (prefersReducedMotion() ? to : 0));

  useEffect(() => {
    if (prefersReducedMotion() || !('IntersectionObserver' in window)) { setValue(to); return undefined; }
    let raf = 0;
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      const start = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - start) / duration);
        const eased = 1 - (1 - t) ** 4;
        setValue(Math.round(to * eased * 100) / 100);
        if (t < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }, { threshold: 0.3 });
    if (ref.current) io.observe(ref.current);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [to, duration]);

  const shown = Number.isInteger(to) ? Math.round(value) : value;
  return <span ref={ref} className={className}>{format(shown)}</span>;
}
