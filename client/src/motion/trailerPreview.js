import { useEffect, useState } from 'react';
import { canHover, prefersReducedMotion } from './prefs.js';

// Official publisher embeds give the seeded catalogue a usable trailer preview.
const catalogueTrailers = new Map([
  ['interstellar', 'https://www.youtube.com/watch?v=zSWdZVtXT7E'],
  ['oppenheimer', 'https://www.youtube.com/watch?v=bK6ldnjE3Y0'],
]);

export function movieTrailer(movie) {
  return movie.trailer_url || catalogueTrailers.get(movie.slug);
}

export function trailerSource(value) {
  if (!value) return null;
  try {
    const url = new URL(value, window.location.origin);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (/\.(mp4|webm)$/i.test(url.pathname)) return { url: url.href, direct: true };
    const domain = url.hostname.replace(/^www\./, '');
    const id = domain === 'youtu.be' ? url.pathname.split('/')[1]
      : ['youtube.com', 'm.youtube.com', 'youtube-nocookie.com'].includes(domain)
        ? url.searchParams.get('v') || url.pathname.match(/^\/(embed|shorts)\/([^/]+)/)?.[2] : '';
    if (/^[\w-]{11}$/.test(id || '')) return { url: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&playsinline=1&rel=0` };
  } catch { /* Keep the poster for unsupported or malformed URLs. */ }
  return null;
}

export function useHoverPreview(trailer) {
  const [hovered, setHovered] = useState(false);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!hovered || !trailer || !canHover() || prefersReducedMotion()) return;
    const timer = setTimeout(() => setPlaying(true), 600);
    const stop = () => { if (document.hidden) setPlaying(false); };
    document.addEventListener('visibilitychange', stop);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', stop); };
  }, [hovered, trailer]);
  return {
    preview: playing && hovered ? trailerSource(trailer) : null,
    start: () => setHovered(true),
    stop: () => { setHovered(false); setPlaying(false); },
  };
}
