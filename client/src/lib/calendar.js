// "Add to calendar" (.ics file that every calendar app opens) and "Share" helpers for tickets.

const pad = (n) => String(n).padStart(2, '0');

/** 'YYYY-MM-DDTHH:MM' (local) -> '20261205T193000' (floating local time, what calendars expect). */
const icsTime = (local) => {
  const [d, t = '00:00'] = local.split('T');
  return `${d.replaceAll('-', '')}T${t.replace(':', '')}00`;
};

function addMinutes(local, minutes) {
  const [d, t = '00:00'] = local.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [hh, mm] = t.split(':').map(Number);
  const date = new Date(y, m - 1, day, hh, mm + minutes);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const escape = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/[,;]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');

/** Downloads an .ics calendar invite with a 2-hour-before reminder. */
export function downloadIcs({ uid, title, startsAt, durationMin = 150, location, description }) {
  const now = new Date();
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}00Z`;
  const body = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CineVerse//Tickets//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}@cineverse`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${icsTime(startsAt)}`,
    `DTEND:${icsTime(addMinutes(startsAt, durationMin))}`,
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
