import { useEffect, useState } from 'react';
import Lenis from 'lenis';
import { useReducedMotion } from 'motion/react';
import 'lenis/dist/lenis.css';

export function useCineVerseScroll(pathname) {
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced || /^\/(shows|checkout)(\/|$)/.test(pathname) || !window.matchMedia?.('(pointer: fine)').matches) return;
    const scroll = new Lenis({ autoRaf: true, duration: .45, syncTouch: false,
      easing: (t) => 1 - (1 - t) ** 3,
      prevent: (node) => Boolean(node.closest?.('[data-lenis-prevent], .modal, .rail-track, .cat-strip')),
    });
    return () => scroll.destroy();
  }, [pathname, reduced]);
}

export function useScrollThreshold(threshold = 36) {
  const [active, setActive] = useState(() => window.scrollY > threshold);
  useEffect(() => {
    const update = () => setActive(window.scrollY > threshold);
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, [threshold]);
  return active;
}
