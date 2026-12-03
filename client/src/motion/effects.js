import { useEffect } from 'react';
import { canHover, prefersReducedMotion } from './prefs.js';

/*
 * Site-wide interaction effects, attached once at the app root with event delegation, so every
 * page and every teammate's component gets them without being rewritten:
 *
 *  - [data-tilt]        cards tilt toward the cursor in 3D and lift, with a light glare that follows it
 *  - [data-magnetic]    buttons lean toward the cursor and spring back
 *  - .tabs/.seg/.cat-strip/.event-type-tabs   a pill/underline glides to the active tab instead of jumping
 *  - [data-reveal]      sections rise into view as you scroll (children stagger with [data-reveal="stagger"])
 *  - body.modal-open    the header blurs and dims while any pop-up is open
 */
const GLIDER_HOSTS = '.tabs, .seg, .cat-strip, .event-type-tabs';
const ACTIVE_CHILD = ':scope > .active, :scope > [aria-selected="true"]';
const MODALS = '.modal-backdrop, .palette-backdrop, .modal-overlay';

function placeGlider(host) {
  let glider = host.querySelector(':scope > .glider');
  if (!glider) {
    glider = document.createElement('span');
    glider.className = 'glider';
    glider.setAttribute('aria-hidden', 'true');
    host.prepend(glider);
    host.classList.add('has-glider');
  }
  const active = host.querySelector(ACTIVE_CHILD);
  if (!active) { glider.style.opacity = '0'; return; }
  const first = glider.dataset.placed !== '1';
  if (first) glider.style.transition = 'none';
  glider.style.opacity = '1';
  glider.style.width = `${active.offsetWidth}px`;
  glider.style.height = `${active.offsetHeight}px`;
  glider.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
  if (first) {
    glider.dataset.placed = '1';
    requestAnimationFrame(() => { glider.style.transition = ''; });
  }
}

export function useSiteEffects() {
  useEffect(() => {
    const reduce = prefersReducedMotion();
    const cleanups = [];

    /* ---------- tilt + magnetic (mouse only) ---------- */
    if (canHover() && !reduce) {
      let tiltEl = null;
      let magEl = null;
      const onMove = (e) => {
        const t = e.target.closest?.('[data-tilt]');
        if (tiltEl && tiltEl !== t) resetTilt(tiltEl);
        tiltEl = t;
        if (t) {
          const r = t.getBoundingClientRect();
          const px = (e.clientX - r.left) / r.width;
          const py = (e.clientY - r.top) / r.height;
          const max = Number(t.dataset.tilt) || 9;
          t.style.setProperty('--rx', `${((0.5 - py) * max).toFixed(2)}deg`);
          t.style.setProperty('--ry', `${((px - 0.5) * max).toFixed(2)}deg`);
          t.style.setProperty('--gx', `${(px * 100).toFixed(1)}%`);
          t.style.setProperty('--gy', `${(py * 100).toFixed(1)}%`);
          t.classList.add('is-tilting');
        }
        const m = e.target.closest?.('[data-magnetic]');
        if (magEl && magEl !== m) magEl.style.transform = '';
        magEl = m;
        if (m) {
          const r = m.getBoundingClientRect();
          const k = Number(m.dataset.magnetic) || 0.28;
          const dx = (e.clientX - (r.left + r.width / 2)) * k;
          const dy = (e.clientY - (r.top + r.height / 2)) * k;
          m.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
        }
      };
      const resetTilt = (el) => {
        el.classList.remove('is-tilting');
        el.style.setProperty('--rx', '0deg');
        el.style.setProperty('--ry', '0deg');
      };
      const onLeaveDoc = () => {
        if (tiltEl) resetTilt(tiltEl);
        if (magEl) magEl.style.transform = '';
        tiltEl = null; magEl = null;
      };
      document.addEventListener('pointermove', onMove, { passive: true });
      document.documentElement.addEventListener('mouseleave', onLeaveDoc);
      cleanups.push(() => {
        document.removeEventListener('pointermove', onMove);
        document.documentElement.removeEventListener('mouseleave', onLeaveDoc);
      });
    }

    /* ---------- scroll reveal ---------- */
    let io = null;
    const observeReveals = () => {
      document.querySelectorAll('[data-reveal]:not(.revealed):not([data-reveal-watched])').forEach((el) => {
        if (reduce || !io) { el.classList.add('revealed'); return; }
        el.setAttribute('data-reveal-watched', '');
        if (el.dataset.reveal === 'stagger') {
          [...el.children].forEach((c, i) => c.style.setProperty('--i', String(Math.min(i, 8))));
        }
        io.observe(el);
      });
    };
    if (!reduce && 'IntersectionObserver' in window) {
      document.documentElement.classList.add('reveal-ready');
      io = new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting) { en.target.classList.add('revealed'); io.unobserve(en.target); }
        });
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
      cleanups.push(() => { io.disconnect(); document.documentElement.classList.remove('reveal-ready'); });
    }

    /* ---------- gliders + modal blur + new reveals: react to DOM changes ---------- */
    let frame = 0;
    const sync = () => {
      frame = 0;
      document.querySelectorAll(GLIDER_HOSTS).forEach(placeGlider);
      document.body.classList.toggle('modal-open', Boolean(document.querySelector(MODALS)));
      observeReveals();
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(sync); };
    const mo = new MutationObserver(schedule);
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'aria-selected'] });
    window.addEventListener('resize', schedule);
    document.fonts?.ready?.then(schedule);
    schedule();
    cleanups.push(() => { mo.disconnect(); window.removeEventListener('resize', schedule); cancelAnimationFrame(frame); });

    return () => cleanups.forEach((fn) => fn());
  }, []);
}
