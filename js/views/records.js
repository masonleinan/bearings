// Records: personal information for filling in forms, grouped (personal details, IDs, address
// history, …). Each value has a Copy button; ID and policy numbers stay hidden until shown.

import { state, save, stableId, onTopOf } from '../store.js';
import {
  GROUPS, LIMITS, groupOf, cleanField, recordTitle, spanWord, recordError, recordsIn, historyCheck, gapWord, monthWord, masked, copied,
} from '../records.js';
import { esc, onAction, openDialog, toast } from '../ui.js';
import { icon } from '../icons.js';
import { withUndo } from '../undo.js';
import { closeButton, wireClose, showError, wireDelete } from './money-bits.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const findRecord = (id) => state.life.find((r) => r.id === id && !r.deleted && r.kind === 'record') || null;

// How a value reads on screen.
function shown(f, v) {
  if (f.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return `${MONTHS[Number(v.slice(5, 7)) - 1]} ${Number(v.slice(8))}, ${v.slice(0, 4)}`;
  if (f.type === 'month') return monthWord(v) || v;
  return v;
}

function fieldRow(rec, f, v) {
  const secret = f.type === 'secret';
  return `<div class="rec-row">
    <dt>${esc(f.label)}</dt>
    <dd>
      <span class="rec-val${f.type === 'long' ? ' is-long' : ''}" ${secret ? 'data-hidden="1"' : ''}>${secret ? esc(masked(v)) : esc(shown(f, v)).replace(/\n/g, '<br>')}</span>
      <span class="rec-acts">
        ${secret ? `<button class="btn small ghost" data-action="rec-show" data-id="${esc(rec.id)}" data-value="${esc(f.key)}" aria-label="${esc(`Show ${f.label}`)}">Show</button>` : ''}
        <button class="btn small ghost" data-action="rec-copy" data-id="${esc(rec.id)}" data-value="${esc(f.key)}" aria-label="${esc(`Copy ${f.label}`)}">Copy</button>
      </span>
    </dd>
  </div>`;
}

function fieldList(rec, g) {
  const rows = g.fields.filter((f) => rec.fields?.[f.key] && !(g.main === f.key && !g.single)).map((f) => fieldRow(rec, f, rec.fields[f.key]));
  if (rec.notes) rows.push(fieldRow(rec, { key: '_notes', label: 'Other details', type: 'long' }, rec.notes));
  return rows.length ? `<dl class="rec-fields">${rows.join('')}</dl>` : '';
}

function recordCard(rec, g) {
  const span = g.dated ? spanWord(rec) : '';
  return `<li class="rec-card">
    <header class="rec-head">
      <div><h4>${esc(recordTitle(rec))}</h4>${span ? `<span class="hint">${esc(span)}</span>` : ''}</div>
      <span class="rec-acts">
        <button class="btn small ghost" data-action="rec-copy" data-id="${esc(rec.id)}" data-value="${esc(g.main)}" aria-label="${esc(`Copy ${recordTitle(rec)}`)}">Copy</button>
        <button class="btn small ghost" data-action="rec-edit" data-id="${esc(rec.id)}" aria-label="${esc(`Edit ${recordTitle(rec)}`)}">Edit</button>
      </span>
    </header>
    ${fieldList(rec, g)}
  </li>`;
}

function historyLine(list, today) {
  const c = historyCheck(list, today);
  if (!c.since) return '';
  const back = `Goes back to ${monthWord(c.since)}${c.years ? ` (${c.years} year${c.years === 1 ? '' : 's'})` : ''}.`;
  const gaps = c.gaps.length ? ` <span class="plan-warn">Not covered: ${c.gaps.map(gapWord).map(esc).join(', ')}.</span>` : ' No gaps.';
  return `<p class="hint rec-history">${esc(back)}${gaps}</p>`;
}

function groupBlock(g, today) {
  const list = recordsIn(state.life, g.key);
  const id = `h-rec-${g.key}`;
  if (g.single) {
    const rec = list[list.length - 1];
    return `<section class="block rec-group" aria-labelledby="${id}">
      <div class="block-head"><h2 id="${id}">${esc(g.title)}</h2>
        <button class="btn small ${rec ? 'ghost' : 'primary'}" data-action="rec-single" data-id="${esc(g.key)}">${rec ? 'Edit' : 'Fill in'}</button></div>
      <p class="hint">${esc(g.hint)}</p>
      ${rec ? `<div class="rec-card">${fieldList(rec, g)}</div>` : ''}
    </section>`;
  }
  return `<section class="block rec-group" aria-labelledby="${id}">
    <div class="block-head"><h2 id="${id}">${esc(g.title)}</h2>
      <button class="btn small" data-action="rec-add" data-id="${esc(g.key)}">${icon('plus')}Add ${esc(g.one)}</button></div>
    <p class="hint">${esc(g.hint)}</p>
    ${g.dated ? historyLine(list, today) : ''}
    ${list.length ? `<ul class="rec-list">${list.map((r) => recordCard(r, g)).join('')}</ul>` : ''}
  </section>`;
}

export function render(ctx) {
  return `<section class="page page-records">
    <header class="page-head">
      <div>
        <h1>Records</h1>
        <p class="lede">Your personal information, ready for forms. Tap Copy next to anything, then paste it where it's needed.</p>
      </div>
    </header>
    <p class="rec-privacy">${icon('lock')}<span>Encrypted and synced like the rest of Bearings. ID and policy numbers stay hidden until you tap Show.</span></p>
    ${GROUPS.map((g) => groupBlock(g, ctx.today)).join('')}
  </section>`;
}

/* ---------- Showing and copying ---------- */

const fieldDef = (g, key) => (key === '_notes' ? { key, label: 'Other details', type: 'long' } : g.fields.find((f) => f.key === key));
const valueOf = (rec, key) => (key === '_notes' ? rec.notes : rec.fields?.[key]) || '';

onAction('rec-show', (el) => {
  const rec = findRecord(el.dataset.id);
  const g = rec && groupOf(rec.group);
  if (!g) return;
  const span = el.closest('dd').querySelector('.rec-val');
  const f = fieldDef(g, el.dataset.value);
  const hidden = span.dataset.hidden === '1';
  span.textContent = hidden ? valueOf(rec, f.key) : masked(valueOf(rec, f.key));
  span.dataset.hidden = hidden ? '0' : '1';
  el.textContent = hidden ? 'Hide' : 'Show';
  el.setAttribute('aria-label', `${hidden ? 'Hide' : 'Show'} ${f.label}`);
});

// Phones keep a picture of the last screen in the app switcher: put shown numbers back to dots on leaving.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  document.querySelectorAll('.rec-val[data-hidden="0"]').forEach((v) => v.closest('dd').querySelector('[data-action="rec-show"]')?.click());
});

onAction('rec-copy', async (el) => {
  const rec = findRecord(el.dataset.id);
  const g = rec && groupOf(rec.group);
  if (!g) return;
  const f = fieldDef(g, el.dataset.value);
  const v = valueOf(rec, f.key);
  if (!v) return;
  try {
    await navigator.clipboard.writeText(copied(f, v));
    toast(`Copied ${f.label.toLowerCase()}. Your clipboard still has it, and so does its history if that's on.`);
  } catch {
    toast('Couldn\'t copy here. Tap Show or Edit and copy it by hand.');
  }
});

/* ---------- Adding and editing ---------- */

onAction('rec-add', (el) => { const g = groupOf(el.dataset.id); if (g) recordDialog(g, null); });
onAction('rec-edit', (el) => {
  const rec = findRecord(el.dataset.id);
  const g = rec && groupOf(rec.group);
  if (g) recordDialog(g, rec);
});
onAction('rec-single', (el) => {
  const g = groupOf(el.dataset.id);
  if (!g) return;
  const list = recordsIn(state.life, g.key);
  recordDialog(g, list[list.length - 1] || null);
});

function input(f, v) {
  const name = `f_${f.key}`;
  const hint = f.hint ? ` placeholder="${esc(f.hint)}"` : '';
  if (f.type === 'long') return `<textarea name="${name}" rows="2" maxlength="${LIMITS.field}"${hint}>${esc(v)}</textarea>`;
  if (f.type === 'date') return `<input type="date" name="${name}" value="${esc(v)}">`;
  if (f.type === 'month') return `<input type="month" name="${name}" value="${esc(v)}" placeholder="YYYY-MM">`;
  return `<input name="${name}" value="${esc(v)}" maxlength="${LIMITS.field}" autocomplete="off" spellcheck="false"${hint}>`;
}

function recordDialog(g, rec) {
  const title = g.single ? g.title : rec ? `Edit ${g.one}` : `Add ${g.one}`;
  const d = openDialog(`<form class="editor life-editor rec-editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${esc(title)}</h2>${closeButton}</header>
    ${g.fields.map((f) => `<label class="field"><span class="label">${esc(f.label)}${f.type === 'secret' ? ' <span class="opt-tag">kept hidden</span>' : ''}</span>${input(f, rec?.fields?.[f.key] || '')}</label>`).join('')}
    ${g.dated ? `<div class="rec-dates">
      <label class="field"><span class="label">From</span><input type="month" name="from" value="${esc(rec?.from || '')}" placeholder="YYYY-MM"></label>
      <label class="field"><span class="label">To <span class="opt-tag">empty if it still goes on</span></span><input type="month" name="to" value="${esc(rec?.to || '')}" placeholder="YYYY-MM"></label>
    </div>` : ''}
    <label class="field"><span class="label">Other details <span class="opt-tag">optional</span></span>
      <textarea name="notes" rows="2" maxlength="${LIMITS.notes}">${esc(rec?.notes || '')}</textarea></label>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${rec ? `<button type="button" class="btn ghost danger" data-role="delete">${g.single ? 'Clear all' : 'Delete'}</button>` : ''}
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">${rec ? 'Save' : 'Add'}</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  wireClose(d);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fields = {};
    for (const f of g.fields) {
      const v = cleanField(form.elements[`f_${f.key}`].value, f.type);
      if (v) fields[f.key] = v;
    }
    const from = g.dated ? form.elements.from.value.trim() : null;
    const to = g.dated ? form.elements.to.value.trim() || null : null;
    const notes = form.elements.notes.value.replace(/\r\n?/g, '\n').trim().slice(0, LIMITS.notes);
    const problem = recordError(g, notes && g.single ? { ...fields, notes } : fields, from, to);
    if (problem) return showError(form, problem);
    await withUndo(async (close) => {
      const base = rec || (g.single ? { id: await stableId('record', g.key) } : {});
      const saved = await save('life', onTopOf('life', base, { ...base, kind: 'record', group: g.key, fields, notes, from, to, deleted: false }, ['fields']));
      close();
      return `${rec ? 'Saved' : 'Added'} ${recordTitle(saved)}`;
    });
  });
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async (close) => {
      await save('life', onTopOf('life', rec, { ...rec, deleted: true }));
      close();
      return g.single ? `Cleared ${g.title.toLowerCase()}` : `Deleted ${recordTitle(rec)}`;
    });
  });
}
