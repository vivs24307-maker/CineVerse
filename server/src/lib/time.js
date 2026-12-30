// Existing timestamps are cinema-local wall times. All supported venues use IST.
const IST_OFFSET_MS = 330 * 60_000;

export function toLocalDateTime(d = new Date()) {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 16);
}

export function toLocalDate(d = new Date()) {
  return toLocalDateTime(d).slice(0, 10);
}

export function addDays(d, days) {
  return new Date(d.getTime() + days * 86_400_000);
}

export function parseLocal(str) {
  const wallTime = str.length === 10 ? str + 'T00:00' : str;
  const date = new Date(wallTime + ':00+05:30');
  return !Number.isNaN(date.getTime()) && toLocalDateTime(date) === wallTime ? date : new Date(NaN);
}

export function isValidDate(str) {
  return /^\d{4}-\d{2}-\d{2}$/.test(str) && !Number.isNaN(parseLocal(str).getTime());
}

/** UTC in the format of the created_at columns: 'YYYY-MM-DD HH:MM:SS'. */
export function toUtcDateTime(d = new Date()) {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}
