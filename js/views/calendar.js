// What the Week, Month and Year screens share: the day in view, and the tabs between them.
// Moving around in one carries over to the others, so Month opens on the week you were looking at.

import { todayKey, fromKey, toKey } from '../dates.js';
import { onAction, rerender } from '../ui.js';
import { openEventEditor } from '../editors.js';

let focus = null; // the day in view; null follows today

export const focusDay = () => focus ?? todayKey();
export const onToday = () => focus === null || focus === todayKey();
export const setFocus = (key) => {
  focus = key && key !== todayKey() ? key : null;
};

export const monthStart = (key) => `${key.slice(0, 8)}01`;
export function shiftMonth(key, n) {
  const d = fromKey(key);
  return toKey(new Date(d.getFullYear(), d.getMonth() + n, 1));
}
// The day to land on in a month: today if it's this month, otherwise the 1st.
export const landOn = (first) => (monthStart(todayKey()) === first ? todayKey() : first);

const VIEWS = [['week', 'Week'], ['month', 'Month'], ['year', 'Year']];

export const tabs = (current) => `<nav class="seg" aria-label="Calendar view">${VIEWS.map(([id, label]) =>
  `<a href="#${id}"${id === current ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;

export function show(view, date) {
  setFocus(date);
  if (location.hash === `#${view}`) rerender();
  else location.hash = view;
}

onAction('open-week', (el) => show('week', el.dataset.date));
onAction('open-month', (el) => show('month', el.dataset.date));
onAction('add-event-on', (el) => openEventEditor(null, { date: el.dataset.date }));
