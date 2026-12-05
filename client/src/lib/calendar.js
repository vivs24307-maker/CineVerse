// "Add to calendar" (.ics file that every calendar app opens) and "Share" helpers for tickets.

import { parseLocal } from '../utils.js';

const icsTime = (date) => date.toISOString().replace(/[-:]|\.\d{3}/g, '');

const escape = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/[,;]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');

/** Downloads an .ics calendar invite with a 2-hour-before reminder. */
export function downloadIcs({ uid, title, startsAt, durationMin = 150, location, description }) {
  const start = parseLocal(startsAt);
  const end = new Date(start.getTime() + durationMin * 60_000);
  const body = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CineVerse//Tickets//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}@cineverse`,
    `DTSTAMP:${icsTime(new Date())}`,
    `DTSTART:${icsTime(start)}`,
    `DTEND:${icsTime(end)}`,
    `SUMMARY:${escape(title)}`,
    location ? `LOCATION:${escape(location)}` : null,
    description ? `DESCRIPTION:${escape(description)}` : null,
    'BEGIN:VALARM', 'TRIGGER:-PT2H', 'ACTION:DISPLAY', `DESCRIPTION:${escape(title)} starts in 2 hours`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean).join('\r\n');
  const url = URL.createObjectURL(new Blob([body], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${String(title).replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'cineverse'}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Uses the phone's share sheet where there is one, otherwise copies the text + link. Returns what happened. */
export async function shareOrCopy({ title, text, url = window.location.href }) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    return 'copied';
  } catch {
    return 'failed';
  }
}
