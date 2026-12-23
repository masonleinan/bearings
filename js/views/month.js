// Month: the whole month at a glance. Pick a day to see everything on it beside the calendar
// (below it on a phone), and open that day's week from there.

import { state, category } from '../store.js';
import { itemsOn, dueOn, comesUpLater } from '../plan.js';
import {
  addDays, startOfWeek, fromKey, fmtTime, fmtRange, fmtLong, diffDays, todayKey,
  DAY_SHORT, MONTH_LONG, WEEK_ORDER,
} from '../dates.js';
import { taskRow, eventRow, byUrgency } from '../rows.js';
import { dotOf } from '../palette.js';
import { esc, onAction, rerender } from '../ui.js';
import { icon } from '../icons.js';
import { focusDay, onToday, setFocus, tabs, monthStart, shiftMonth, landOn } from './calendar.js';
import { holidayLine } from '../holidays.js';

const SHOWN = 3; // lines in a day before "N more"
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Tasks that come up this day. One that's also due this day shows once, as due.
const upOn = (date, today) =>
  state.tasks.filter((t) => t.on === date && comesUpLater(t, today) && t.deadline?.date !== date);

// Due dates and repeating tasks first, so they aren't the ones hidden under "N more"; then by time.
function linesOn(date, today) {
  const due = dueOn(state.tasks, date).sort(byUrgency).map((t) => ({ kind: 'due', title: t.title, categoryId: t.categoryId }));
  const up = upOn(date, today).map((t) => ({ kind: 'up', title: t.title, categoryId: t.categoryId }));
  return [...due, ...up, ...itemsOn(state, date)];
}

function line(it) {
  // The time or "Due" in bold, then the title.
  const lead = it.kind === 'due' ? 'Due:' : it.kind === 'up' ? 'Comes up:' : fmtTime(it.start);
  const cls = ['mline', it.kind !== 'event' && it.kind !== 'task' && 'is-due', it.done && 'is-done'].filter(Boolean).join(' ');
  return `<span class="${cls}" style="--c:${dotOf(category(it.categoryId))}"><span><b>${esc(lead)}</b> ${esc(it.title)}</span></span>`;
}

function dayCell(date, ctx, month, selected) {
  const items = linesOn(date, ctx.today);
  const d = fromKey(date);
  const cls = ['mday', d.getMonth() !== month && 'is-out', date === ctx.today && 'is-today', date < ctx.today && 'is-past']
    .filter(Boolean)
    .join(' ');
  const more = items.length - SHOWN;
  const hol = holidayLine(date);
  const label = `${fmtLong(date)}${date === ctx.today ? ', today' : ''}${hol ? `, ${hol}` : ''}, ${items.length ? plural(items.length, 'thing') : 'nothing on'}`;
  return `<button class="${cls}" data-action="pick-day" data-date="${date}" aria-pressed="${date === selected}" aria-label="${esc(label)}">
    <span class="mday-num" aria-hidden="true">${d.getDate()}</span>
    <span class="mlines" aria-hidden="true">${hol ? `<span class="mhol"><span>${esc(hol)}</span></span>` : ''}${items.slice(0, SHOWN).map(line).join('')}${more > 0 ? `<span class="mmore">${more} more</span>` : ''}</span>
  </button>`;
}

function dayPanel(date, ctx) {
  const items = itemsOn(state, date);
  const due = dueOn(state.tasks, date).sort(byUrgency);
  const up = upOn(date, ctx.today);
  const rows = items.map((it) => (it.kind === 'task' ? taskRow(it.ref, ctx, { time: fmtRange(it.start, it.end) }) : eventRow(it)));
  return `<aside class="day-panel" aria-labelledby="h-day">
    <h2 id="h-day">${date === ctx.today ? 'Today, ' : ''}${fmtLong(date)}</h2>
    ${holidayLine(date) ? `<p class="day-hol">${esc(holidayLine(date))}</p>` : ''}
    ${items.length || due.length || up.length ? '' : '<p class="hint">Nothing on this day yet.</p>'}
    ${rows.length ? `<div class="stack">${rows.join('')}</div>` : ''}
    ${due.length ? `<h3 class="panel-sub">Due this day</h3><div class="stack">${due.map((t) => taskRow(t, ctx)).join('')}</div>` : ''}
    ${up.length ? `<h3 class="panel-sub">Comes up this day</h3><div class="stack">${up.map((t) => taskRow(t, ctx)).join('')}</div>` : ''}
    <div class="panel-actions">
      <button class="btn small" data-action="open-week" data-date="${date}">Show the week</button>
      <button class="btn small" data-action="add-event-on" data-date="${date}">${icon('plus')}Add event</button>
    </div>
  </aside>`;
}

export function render(ctx) {
  const selected = focusDay();
  const first = monthStart(selected);
  const f = fromKey(first);
  const month = f.getMonth();
  const gridStart = startOfWeek(first);
  const daysInMonth = new Date(f.getFullYear(), month + 1, 0).getDate();
  const weeks = Math.ceil((diffDays(gridStart, first) + daysInMonth) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(gridStart, i));

  return `<section class="page page-cal page-month">
    <header class="page-head cal-head">
      <div class="cal-title">
        <h1>${MONTH_LONG[month]} ${f.getFullYear()}</h1>
        <p class="lede">Pick a day to see everything on it.</p>
      </div>
      ${tabs('month')}
      <div class="head-actions">
        <div class="week-nav">
          <button class="btn icon" data-action="month-prev" aria-label="Previous month">${icon('left')}</button>
          <button class="btn" data-action="month-now" ${onToday() ? 'disabled' : ''}>Today</button>
          <button class="btn icon" data-action="month-next" aria-label="Next month">${icon('right')}</button>
        </div>
      </div>
    </header>
    <div class="month-layout">
      <div class="month" style="--weeks:${weeks}">
        <div class="month-head" aria-hidden="true">${WEEK_ORDER.map((w) => `<span>${DAY_SHORT[w]}</span>`).join('')}</div>
        <div class="month-body">${days.map((d) => dayCell(d, ctx, month, selected)).join('')}</div>
      </div>
      ${dayPanel(selected, ctx)}
    </div>
  </section>`;
}

onAction('pick-day', (el) => {
  setFocus(el.dataset.date);
  rerender();
});
onAction('month-prev', () => { setFocus(landOn(shiftMonth(focusDay(), -1))); rerender(); });
onAction('month-next', () => { setFocus(landOn(shiftMonth(focusDay(), 1))); rerender(); });
onAction('month-now', () => { setFocus(todayKey()); rerender(); });
