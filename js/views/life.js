// Plans: About me (where you are now) and Frameworks (what you stand for). Life plans at
// 5 years, 1 year and 1 month come next and are built from these.

import { state, save, stableId } from '../store.js';
import { ABOUT, TYPES, LIMITS, aboutSection, aboutBySection, frameworkGroups, frameworkError, typeOf, cleanText, cleanName, updatedWord } from '../life.js';
import { esc, onAction, openDialog, closeDialog } from '../ui.js';
import { icon } from '../icons.js';
import { withUndo } from '../undo.js';
import { closeButton, wireClose, showError, wireDelete } from './money-bits.js';

const findLife = (id) => state.life.find((r) => r.id === id && !r.deleted) || null;
// Typed text shown as paragraphs, line breaks kept.
const paras = (text) => text.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');

function aboutCard(a, rec, today) {
  return `<article class="life-card">
    <header class="life-card-head">
      <h3>${esc(a.title)}</h3>
      <button class="btn small ${rec ? 'ghost' : ''}" data-action="about-edit" data-id="${esc(a.key)}">${rec ? 'Edit' : 'Write'}</button>
    </header>
    ${rec ? `<div class="life-text">${paras(rec.text)}</div><p class="hint">${esc(updatedWord(rec.updatedAt, today))}</p>`
      : `<p class="hint">${esc(a.prompt)}</p>`}
  </article>`;
}

function frameworkItem(f) {
  return `<li class="fw-item">
    <div class="fw-body">
      <h4>${esc(f.name)}</h4>
      <div class="life-text">${paras(f.meaning)}</div>
      ${f.inLife ? `<div class="fw-life"><span class="label">In my life</span><div class="life-text">${paras(f.inLife)}</div></div>` : ''}
    </div>
    <button class="btn small ghost" data-action="fw-edit" data-id="${esc(f.id)}" aria-label="${esc(`Edit ${f.name}`)}">Edit</button>
  </li>`;
}

export function render(ctx) {
  const about = aboutBySection(state.life);
  const groups = frameworkGroups(state.life);
  return `<section class="page page-life">
    <header class="page-head">
      <div>
        <h1>Plans</h1>
        <p class="lede">Who you are now and what you stand for. Your 5-year, 1-year and monthly plans are built from these.</p>
      </div>
    </header>

    <section class="block" aria-labelledby="h-about">
      <h2 id="h-about">About me</h2>
      <p class="hint">Where things stand. Update it when life changes.</p>
      <div class="life-grid">${ABOUT.map((a) => aboutCard(a, about.get(a.key), ctx.today)).join('')}</div>
    </section>

    <section class="block" aria-labelledby="h-fw">
      <div class="block-head">
        <h2 id="h-fw">Frameworks</h2>
        <button class="btn primary small" data-action="fw-add">${icon('plus')}Add a framework</button>
      </div>
      <p class="hint">Your beliefs, morals, the isms you align with, and other ways you see things. Your plans should line up with these.</p>
      ${groups.length
        ? groups.map((g) => `<section class="fw-group" aria-label="${esc(g.type.many)}">
            <h3>${esc(g.type.many)}</h3>
            <ul class="fw-list">${g.items.map(frameworkItem).join('')}</ul>
          </section>`).join('')
        : `<div class="empty"><p>No frameworks yet. Add one, or work them out with Claude and have them entered.</p></div>`}
    </section>
  </section>`;
}

/* ---------- About me ---------- */

onAction('about-edit', (el) => {
  const a = aboutSection(el.dataset.id);
  if (!a) return;
  const rec = aboutBySection(state.life).get(a.key) || null;
  const d = openDialog(`<form class="editor life-editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${esc(a.title)}</h2>${closeButton}</header>
    <p class="hint">${esc(a.prompt)}</p>
    <label class="field"><span class="sr-only">${esc(a.title)}</span>
      <textarea name="text" rows="10" maxlength="${LIMITS.about}" autofocus>${esc(rec?.text || '')}</textarea></label>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">Save</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  wireClose(d);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = cleanText(form.elements.text.value, LIMITS.about);
    if (!rec && !text) return closeDialog();
    await withUndo(async () => {
      if (rec && !text) await save('life', { ...rec, deleted: true });
      else await save('life', { ...(rec || { id: await stableId('about', a.key), kind: 'about', section: a.key }), text, deleted: false });
      closeDialog();
      return `${a.title}: ${text ? 'saved' : 'cleared'}`;
    });
  });
});

/* ---------- Frameworks ---------- */

onAction('fw-add', () => frameworkDialog(null));
onAction('fw-edit', (el) => {
  const f = findLife(el.dataset.id);
  if (f) frameworkDialog(f);
});

function frameworkDialog(f) {
  const type = typeOf(f?.type || 'belief').key;
  const d = openDialog(`<form class="editor life-editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${f ? 'Edit framework' : 'Add a framework'}</h2>${closeButton}</header>
    <fieldset class="field fw-types"><legend class="label">Kind</legend>
      <div class="day-chips">${TYPES.map((t) => `<label class="day-chip fw-chip"><input type="radio" name="type" value="${t.key}" ${t.key === type ? 'checked' : ''}><span>${esc(t.one)}</span></label>`).join('')}</div>
      <p class="hint fw-type-hint">${esc(typeOf(type).hint)}</p>
    </fieldset>
    <label class="field"><span class="label">Name</span>
      <input name="name" class="title-input" value="${esc(f?.name || '')}" placeholder="Keep my word" maxlength="${LIMITS.name}" autocomplete="off" ${f ? '' : 'autofocus'}></label>
    <label class="field"><span class="label">What it means to me</span>
      <textarea name="meaning" rows="4" maxlength="${LIMITS.meaning}">${esc(f?.meaning || '')}</textarea></label>
    <label class="field"><span class="label">How it shows up in my life <span class="opt-tag">optional</span></span>
      <textarea name="inLife" rows="3" maxlength="${LIMITS.inLife}" placeholder="What I do, or want to do, because of it">${esc(f?.inLife || '')}</textarea></label>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${f ? '<button type="button" class="btn ghost danger" data-role="delete">Delete</button>' : ''}
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">${f ? 'Save' : 'Add'}</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const el = form.elements;
  wireClose(d);
  form.addEventListener('change', (e) => {
    if (e.target.name === 'type') form.querySelector('.fw-type-hint').textContent = typeOf(e.target.value).hint;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const draft = {
      type: typeOf(form.querySelector('input[name="type"]:checked')?.value).key,
      name: cleanName(el.name.value),
      meaning: cleanText(el.meaning.value, LIMITS.meaning),
      inLife: cleanText(el.inLife.value, LIMITS.inLife),
    };
    const problem = frameworkError(draft);
    if (problem) return showError(form, problem);
    await withUndo(async () => {
      await save('life', { ...(f || { kind: 'framework' }), ...draft });
      closeDialog();
      return f ? `Saved ${draft.name}` : `Added ${draft.name}`;
    });
  });
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async () => {
      await save('life', { ...f, deleted: true });
      closeDialog();
      return `Deleted ${f.name}`;
    });
  });
}
