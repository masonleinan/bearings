// Year: twelve small months. A dot marks a day with plans on it; daily and weekly events
// are left out so the dots stand for what's different about a day. Pick a day or a month
// to open it in Month.

import { state, category } from '../store.js';
import { holidayLine } from '../holidays.js';
import { oneOffDays } from '../plan.js';
import { addDays, startOfWeek, fromKey, toKey, fmtLong, diffDays, todayKey, DAY_SHORT, MONTH_LONG, WEEK_ORDER } from '../dates.js';
import { dotOf } from '../palette.js';
import { esc, onAction, rerender } from '../ui.js';
import { icon } from '../icons.js';
import { focusDay, setFocus, tabs, landOn, show } from './calendar.js';

function miniMonth(year, m, ctx, marks) {
  const first = toKey(new Date(year, m, 1));
  const lead = diffDays(startOfWeek(first), first);
  const count = new Date(year, m + 1, 0).getDate();
  const current = first === `${ctx.today.slice(0, 8)}01`;
  const days = Array.from({ length: count }, (_, i) => {
    const date = addDays(first, i);
    const has = marks.has(date);
    const hol = holidayLine(date);
    const cls = ['yday', has && 'has', hol && 'is-hol', date === ctx.today && 'is-today', date < ctx.today && 'is-past'].filter(Boolean).join(' ');
    const style = has ? ` style="--c:${dotOf(category(marks.get(date)))}"` : '';
    const label = `${fmtLong(date)}${hol ? `, ${hol}` : ''}${has ? ', has plans' : ''}`;
    return `<button class="${cls}" tabindex="-1" data-action="year-day" data-date="${date}" aria-label="${esc(label)}"${style}>${i + 1}</button>`;
  });
  return `<section class="ymonth${current ? ' is-current' : ''}">
    <h2><button class="ymonth-name" data-action="open-month" data-date="${landOn(first)}">${MONTH_LONG[m]}</button></h2>
    <div class="ygrid">
      ${WEEK_ORDER.map((w) => `<span class="ywd" aria-hidden="true">${DAY_SHORT[w][0]}</span>`).join('')}
      ${lead ? `<span style="grid-column: span ${lead}"></span>` : ''}
      ${days.join('')}
    </div>
  </section>`;
}

export function render(ctx) {
  const year = fromKey(focusDay()).getFullYear();
  const marks = oneOffDays(state, `${year}-01-01`, `${year}-12-31`);
  const thisYear = year === fromKey(ctx.today).getFullYear();
  return `<section class="page page-cal page-year">
    <header class="page-head cal-head">
      <div class="cal-title">
        <h1>${year}</h1>
        <p class="lede">Dots mark days with plans. Daily and weekly events are left out.</p>
      </div>
      ${tabs('year')}
      <div class="head-actions">
        <div class="week-nav">
          <button class="btn icon" data-action="year-prev" aria-label="Previous year">${icon('left')}</button>
          <button class="btn" data-action="year-now" ${thisYear ? 'disabled' : ''}>This year</button>
          <button class="btn icon" data-action="year-next" aria-label="Next year">${icon('right')}</button>
        </div>
      </div>
    </header>
    <div class="year">${Array.from({ length: 12 }, (_, m) => miniMonth(year, m, ctx, marks)).join('')}</div>
  </section>`;
}

// Another year opens on the same month and day, or today when it's this year.
function shiftYear(n) {
  const d = fromKey(focusDay());
  const y = d.getFullYear() + n;
  const t = todayKey();
  setFocus(y === fromKey(t).getFullYear() ? t : toKey(new Date(y, d.getMonth(), 1)));
  rerender();
}

onAction('year-prev', () => shiftYear(-1));
onAction('year-next', () => shiftYear(1));
onAction('year-now', () => { setFocus(todayKey()); rerender(); });
onAction('year-day', (el) => show('month', el.dataset.date));
