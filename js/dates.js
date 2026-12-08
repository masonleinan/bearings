// Date helpers. Days are local "YYYY-MM-DD" keys; times are minutes after midnight.

export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Weekday numbers (0 = Sunday) in Monday-first order.
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

export const pad = (n) => String(n).padStart(2, '0');

export function toKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(key, n) {
  const d = fromKey(key);
  d.setDate(d.getDate() + n);
  return toKey(d);
}

export const weekday = (key) => fromKey(key).getDay();
export const todayKey = (now = new Date()) => toKey(now);
export const nowMinutes = (now = new Date()) => now.getHours() * 60 + now.getMinutes();

// Monday of the week that contains `key`.
export const startOfWeek = (key) => addDays(key, -((weekday(key) + 6) % 7));

// Whole days from a to b (positive when b is later).
export const diffDays = (a, b) => Math.round((fromKey(b) - fromKey(a)) / 86400000);

export function fmtTime(min) {
  const h24 = Math.floor(min / 60) % 24;
  const m = min % 60;
  const suffix = h24 < 12 ? 'am' : 'pm';
  const h = h24 % 12 || 12;
  return m ? `${h}:${pad(m)}${suffix}` : `${h}${suffix}`;
}

export const fmtRange = (a, b) => `${fmtTime(a)} to ${fmtTime(b)}`;

// Shorter, for narrow calendar blocks: "6 to 7:30pm" when both times are on the same side
// of noon, otherwise the same as fmtRange ("11am to 1pm").
export function fmtRangeShort(a, b) {
  const half = (m) => (Math.floor(m / 60) % 24 < 12 ? 'am' : 'pm');
  if (half(a) !== half(b) || b - a >= 720) return fmtRange(a, b);
  return `${fmtTime(a).slice(0, -2)} to ${fmtTime(b)}`;
}

// "Today", "Tomorrow", "Yesterday", a weekday within the next week, else "Dec 20".
export function fmtDay(key, today) {
  const d = diffDays(today, key);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  if (d > 1 && d < 7) return DAY_SHORT[weekday(key)];
  return fmtShortDate(key);
}

// The same, but reads right mid-sentence: "tomorrow", "Tue", "Dec 20".
export function dayWord(key, today) {
  const d = fmtDay(key, today);
  return ['Today', 'Tomorrow', 'Yesterday'].includes(d) ? d.toLowerCase() : d;
}

export function fmtShortDate(key) {
  const d = fromKey(key);
  return `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
}

export function fmtLong(key) {
  const d = fromKey(key);
  return `${DAY_LONG[d.getDay()]}, ${MONTH_LONG[d.getMonth()]} ${d.getDate()}`;
}

export function parseTime(value) {
  if (!value) return null;
  const [h, m] = value.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

export const timeValue = (min) => `${pad(Math.floor(Math.min(min, 1439) / 60))}:${pad(Math.min(min, 1439) % 60)}`;

export const snapTo = (min, step = 15) => Math.round(min / step) * step;
export const ceilTo = (min, step = 15) => Math.ceil(min / step) * step;
