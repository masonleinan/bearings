// Categories: name and color for each kind of task.

import { state, save, remove, live, category, uid } from '../store.js';
import { COLORS, colorOf } from '../palette.js';
import { esc, onAction, toast, focusAfterRender, openDialog, closeDialog, closeFor } from '../ui.js';
import { icon } from '../icons.js';
import { withUndo } from '../undo.js';

const openCount = (id) => state.tasks.filter((t) => !t.deleted && !t.doneAt && t.categoryId === id).length;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function item(c) {
  const col = colorOf(c);
  const n = openCount(c.id);
  return `<li class="cat-item">
    <span class="cat-sample" style="--bg:${col.bg};--fg:${col.fg}" aria-hidden="true"></span>
    <div class="cat-fields">
      <label class="sr-only" for="cat-${esc(c.id)}">Category name</label>
      <input id="cat-${esc(c.id)}" class="cat-name" value="${esc(c.name)}" maxlength="40" data-change="cat-name" data-id="${esc(c.id)}">
      <div class="swatches" role="radiogroup" aria-label="${esc(`Color for ${c.name}`)}">
        ${COLORS.map((k) => `<label class="swatch" style="--sw:${k.bg}" title="${k.name}">
          <input type="radio" name="color-${esc(c.id)}" value="${k.id}" ${c.color === k.id ? 'checked' : ''} data-change="cat-color" data-id="${esc(c.id)}" aria-label="${k.name}"><span></span></label>`).join('')}
      </div>
    </div>
    <span class="cat-count">${n ? plural(n, 'open task') : 'No open tasks'}</span>
    <button class="btn ghost small danger" data-action="cat-delete" data-id="${esc(c.id)}" aria-label="${esc(`Delete ${c.name}`)}">Delete</button>
  </li>`;
}

export function render() {
  const cats = live('categories');
  return `<section class="page page-cats">
    <header class="page-head">
      <div>
        <h1>Categories</h1>
        <p class="lede">Each category gets its own color, so you can tell what a task is at a glance.</p>
      </div>
      <div class="head-actions">
        <button class="btn primary" data-action="cat-add">${icon('plus')}New category</button>
      </div>
    </header>
    ${cats.length
      ? `<ul class="cat-list">${cats.map(item).join('')}</ul>`
      : `<div class="empty"><p>No categories yet. Tasks without one show in gray.</p></div>`}
  </section>`;
}

onAction('change:cat-name', async (el) => {
  const c = category(el.dataset.id);
  if (!c) return;
  const name = el.value.trim();
  if (!name) {
    el.value = c.name;
    return;
  }
  if (name !== c.name) {
    await save('categories', { ...c, name });
    toast(`Renamed to ${name}`);
  }
});

onAction('change:cat-color', async (el) => {
  const c = category(el.dataset.id);
  if (!c || c.color === el.value) return;
  await save('categories', { ...c, color: el.value });
});

onAction('cat-add', async () => {
  const used = new Set(live('categories').map((c) => c.color));
  const color = (COLORS.find((k) => !used.has(k.id)) || COLORS[live('categories').length % COLORS.length]).id;
  const id = uid();
  focusAfterRender(`cat-${id}`);
  await save('categories', { id, name: 'New category', color });
});

onAction('cat-delete', (el) => {
  const c = category(el.dataset.id);
  if (!c) return;
  const n = openCount(c.id);
  const d = openDialog(`<div class="editor confirm">
    <header class="editor-head"><h2 id="dlg-title">Delete ${esc(c.name)}?</h2></header>
    <p>${n ? `${n === 1 ? 'Its open task stays' : `Its ${n} open tasks stay`} on the list, with no category.` : 'No open tasks use it.'}</p>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn" data-role="close">Cancel</button>
      <button type="button" class="btn danger-solid" data-role="ok">Delete category</button>
    </footer>
  </div>`);
  d.querySelectorAll('[data-role="close"]').forEach((b) => b.addEventListener('click', () => closeFor(b)()));
  d.querySelector('[data-role="ok"]').addEventListener('click', async () => {
    closeDialog();
    await withUndo(async () => {
      await remove('categories', c.id);
      return `Deleted ${c.name}`;
    });
  });
  d.querySelector('[data-role="close"]').focus();
});
