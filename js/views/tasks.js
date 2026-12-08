// Tasks: everything on the list, split by whether it has a time yet.

import { save, live, category } from '../store.js';
import { colorOf, NEUTRAL } from '../palette.js';
import { taskRow, bySchedule, byUrgency } from '../rows.js';
import { esc, onAction, focusAfterRender, rerender } from '../ui.js';
import { icon } from '../icons.js';
import { comesUpLater } from '../plan.js';
import { dayWord } from '../dates.js';
import { withUndo } from '../undo.js';

let filter = 'all'; // 'all', 'none', or a category id

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function filterChips(cats) {
  const chip = (value, label, c) => {
    const on = filter === value;
    const style = c ? ` style="--bg:${c.bg};--fg:${c.fg}"` : '';
    return `<button class="filter${c ? ' has-color' : ''}" data-action="task-filter" data-value="${esc(value)}" aria-pressed="${on}"${style}>${esc(label)}</button>`;
  };
  return `<div class="filters" role="group" aria-label="Show tasks in">
    ${chip('all', 'All')}
    ${cats.map((c) => chip(c.id, c.name, colorOf(c))).join('')}
    ${chip('none', 'No category', NEUTRAL)}
  </div>`;
}

function section(id, title, count, hint, body) {
  return `<section class="block" aria-labelledby="${id}">
    <h2 id="${id}">${title} <span class="count">${count}</span></h2>
    ${hint ? `<p class="hint">${hint}</p>` : ''}
    ${body}
  </section>`;
}

export function render(ctx) {
  const cats = live('categories');
  if (filter !== 'all' && filter !== 'none' && !category(filter)) filter = 'all';
  const match = (t) =>
    filter === 'all' || (filter === 'none' ? !category(t.categoryId) : t.categoryId === filter);
  const tasks = live('tasks').filter(match);
  const later = tasks.filter((t) => comesUpLater(t, ctx.today)).sort((a, b) => a.on.localeCompare(b.on));
  const waiting = tasks.filter((t) => !t.doneAt && !t.scheduled && !later.includes(t)).sort(byUrgency);
  const scheduled = tasks.filter((t) => !t.doneAt && t.scheduled).sort(bySchedule);
  const done = tasks.filter((t) => t.doneAt).sort((a, b) => b.doneAt - a.doneAt);
  const cat = category(filter);
  const rows = (list, opts) => `<div class="stack">${list.map((t) => taskRow(t, ctx, opts)).join('')}</div>`;

  return `<section class="page page-tasks">
    <header class="page-head">
      <div>
        <h1>Tasks</h1>
        <p class="lede">${plural(waiting.length + scheduled.length, 'open task')}${filter === 'all' ? '' : cat ? ` in ${esc(cat.name)}` : ' with no category'}</p>
      </div>
    </header>

    <form class="quick" data-form="quick-add" autocomplete="off">
      <label class="sr-only" for="quick-input">New task</label>
      <input id="quick-input" name="title" placeholder="${cat ? `Add a task to ${esc(cat.name)}` : 'Add a task'}" maxlength="120">
      <button class="btn primary" type="submit">Add</button>
      <button class="btn ghost" type="button" data-action="add-task" data-category="${esc(cat ? cat.id : '')}">More options</button>
    </form>

    ${filterChips(cats)}

    ${section('h-wait', 'To be scheduled', waiting.length, '',
      waiting.length ? rows(waiting, {}) : `<p class="empty-line">Nothing waiting. New tasks land here until they have a time.</p>`)}

    ${section('h-sched', 'Scheduled', scheduled.length, '',
      scheduled.length ? rows(scheduled, { showWhen: true }) : `<p class="empty-line">Nothing scheduled. Drag tasks onto the week to give them a time.</p>`)}

    ${later.length ? section('h-later', 'Coming up', later.length, 'Repeating tasks wait here until their day comes.',
      `<div class="stack">${later.map((t) => taskRow(t, ctx, { time: `Comes up ${dayWord(t.on, ctx.today)}` })).join('')}</div>`) : ''}

    ${done.length ? `<details class="block done-list">
      <summary><h2>Done <span class="count">${done.length}</span></h2></summary>
      ${rows(done.slice(0, 50), { showWhen: true, compact: true })}
      ${done.length > 50 ? `<p class="hint">Showing the 50 most recent.</p>` : ''}
    </details>` : ''}
  </section>`;
}

onAction('task-filter', (el) => {
  filter = el.dataset.value;
  rerender();
});

onAction('form:quick-add', async (form) => {
  const title = form.elements.title.value.trim();
  if (!title) return;
  const cat = category(filter);
  focusAfterRender('quick-input');
  await withUndo(async () => {
    await save('tasks', {
      title,
      categoryId: cat ? cat.id : null,
      minutes: 30,
      days: [],
      window: null,
      deadline: null,
      untilDone: false,
      timeSensitive: false,
      scheduled: null,
      doneAt: null,
    });
    return `Added: ${title}`;
  });
});
