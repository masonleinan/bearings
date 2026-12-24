// Adding to the past by hand, and "Something changed": a thing that happened to you, and which of
// your current plans it keeps, moves or ends. The Plans screen (tree.js) opens both.

import { state, save, saveMany, uid, onTopOf } from '../store.js';
import { sameRecord } from '../merge.js';
import { HORIZONS, LATER, activePlans, periodChoices, periodLabel, timeKey, livePlans } from '../life.js';
import { liveMarks, liveChanges, readWhen, whenParts, markWhen, markError, cleanMark, applyChange, plansCount, hitWords, LIMITS_MARK } from '../tree.js';
import { todayKey, MONTH_LONG } from '../dates.js';
import { esc, onAction, openDialog, requestClose, markClean, clearToast } from '../ui.js';
import { withUndo } from '../undo.js';
import { closeButton, wireClose, showError, wireDelete } from './money-bits.js';

let afterSave = null;
export const onPastSaved = (fn) => { afterSave = fn; };

// Year, month and day, as much of it as you know. The month is a list, so nothing depends on how
// a date is typed.
export function whenBoxes(name, on, legend, hint = '') {
  const w = whenParts(on);
  return `<fieldset class="field when-field"><legend class="label">${legend}</legend>
    <div class="when-boxes">
      <label><span>Year</span><input name="${name}Year" inputmode="numeric" maxlength="4" autocomplete="off" value="${esc(w.year)}"></label>
      <label><span>Month</span><select name="${name}Month"><option value="">Not sure</option>${MONTH_LONG.map((m, i) => `<option value="${i + 1}" ${String(i + 1) === w.month ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      <label><span>Day</span><input name="${name}Day" inputmode="numeric" maxlength="2" autocomplete="off" value="${esc(w.day)}"></label>
    </div>
    ${hint ? `<p class="hint">${hint}</p>` : ''}
  </fieldset>`;
}
export const boxesOf = (form, name) => ({ year: form.elements[`${name}Year`].value, month: form.elements[`${name}Month`].value, day: form.elements[`${name}Day`].value });

// Going to the year or the day picks all of it, by tap as well as by Tab, so typing replaces it.
export function wireWhen(form) {
  const boxAt = (e) => (e.target.matches('.when-boxes input') ? e.target : null);
  const all = (b) => b.setSelectionRange(0, b.value.length);
  let tapped = null;
  form.addEventListener('focusin', (e) => { if (boxAt(e)) all(e.target); });
  // A tap puts the cursor in after that, so it's done again; a second tap is left to place it.
  form.addEventListener('pointerdown', (e) => { tapped = e.target === document.activeElement ? null : boxAt(e); });
  form.addEventListener('click', (e) => { if (tapped && tapped === e.target) all(tapped); tapped = null; });
}

const fields = (r, { titleLabel, placeholder, on }) => `
    <label class="field"><span class="label">${titleLabel}</span>
      <input name="title" class="title-input" value="${esc(r?.title || '')}" placeholder="${placeholder}" maxlength="${LIMITS_MARK.title}" autocomplete="off" autofocus></label>
    ${whenBoxes('on', on, 'When', 'Just the year is fine.')}
    <label class="opt"><input type="checkbox" name="about" ${r?.about ? 'checked' : ''}><span>That's a guess</span></label>
    <details class="field when-end" ${r?.end || r?.going ? 'open' : ''}><summary>It went on for a while</summary>
      <label class="opt"><input type="checkbox" name="going" ${r?.going ? 'checked' : ''}><span>It's still going</span></label>
      <div class="when-until" ${r?.going ? 'hidden' : ''}>${whenBoxes('end', r?.end, 'Until', 'Leave this empty if it was one time.')}</div>
    </details>
    <label class="field"><span class="label">Note <span class="opt-tag">optional</span></span>
      <textarea name="note" rows="2" maxlength="${LIMITS_MARK.note}">${esc(r?.note || '')}</textarea></label>`;

function wireFields(form) {
  wireWhen(form);
  form.elements.going.addEventListener('change', (e) => { form.querySelector('.when-until').hidden = e.target.checked; });
}

// What's in the form, as { rec } or { error, at } (at: the box to go back to).
function readFields(form, today, kind) {
  const on = readWhen(boxesOf(form, 'on'), today);
  const title = form.elements.title.value;
  const first = markError({ kind, title, on: 'x' });
  if (first) return { error: first, at: 'title' };
  if (on.error) return { error: on.error, at: 'onYear' };
  const going = form.elements.going.checked;
  const end = going ? { on: null } : readWhen(boxesOf(form, 'end'), today);
  if (end.error) return { error: `Until: ${end.error}`, at: 'endYear' };
  const rec = cleanMark({ title, on: on.on, end: end.on, going, about: form.elements.about.checked, note: form.elements.note.value });
  const problem = markError({ ...rec, kind });
  return problem ? { error: problem, at: rec.on ? 'endYear' : 'onYear' } : { rec };
}
// What the form says, on top of what was saved since it was opened. From when until when is one thing: once
// any of it was changed here, all of it is as the form says.
function laidOver(was, rec) {
  const now = onTopOf('life', was, { ...was, ...rec });
  const when = ({ on = null, end = null, going = false }) => ({ on, end, going });
  return sameRecord(when(was), when(rec)) ? now : { ...now, ...when(rec) };
}
function complain(form, { error, at }) {
  const box = form.elements[at];
  if (at.startsWith('end')) form.querySelector('.when-end').open = true;
  showError(form, error);
  box.focus();
}

/* ---------- From your past ---------- */

onAction('mark-add', (el) => markDialog(null, el.dataset.value || '', el));
onAction('mark-edit', (el) => {
  const m = liveMarks(state.life).find((x) => x.id === el.dataset.id);
  if (m) markDialog(m);
});

// Adding keeps the form open with the same year, so many can go in one after another.
function markDialog(m, year = '', opener = null) {
  const d = openDialog(`<form class="editor life-editor tree-form" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${m ? 'Edit this from your past' : 'Add from your past'}</h2>${closeButton}</header>
    ${m ? '' : `<div class="just-added" hidden><p role="status"></p><button type="button" class="btn" data-role="take-back">Take it back</button></div>`}
    ${fields(m, { titleLabel: 'What was it?', placeholder: 'Started high school', on: m?.on || year })}
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${m ? '<button type="button" class="btn ghost danger" data-role="delete">Delete</button>' : ''}
      <span class="spacer"></span>
      <button type="button" class="btn${m ? ' cancel' : ''}" data-role="${m ? 'close' : 'done'}">${m ? 'Cancel' : 'Done'}</button>
      <button type="submit" class="btn primary">${m ? 'Save' : 'Add'}</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const el = form.elements;
  const added = [];
  wireClose(d);
  wireFields(form);
  const box = form.querySelector('.just-added');
  const tell = (text) => {
    box.hidden = false;
    box.querySelector('p').textContent = `${text}${added.length ? ` ${added.length} so far.` : ''}`;
    box.querySelector('button').hidden = !added.length;
  };
  // Done with something still typed asks first, so it isn't lost by mistake.
  form.querySelector('[data-role="done"]')?.addEventListener('click', requestClose);
  // However it closes, the keyboard goes to the last one added. With none, it goes back to the button that
  // opened this, or the one now in its place when the page was drawn again (after Take it back, say).
  if (!m) d.addEventListener('close', () => {
    if (added.length) return afterSave?.(added.at(-1).id, 'saved');
    if (opener.isConnected) return;
    const same = [...document.querySelectorAll('[data-action="mark-add"]')];
    (same.find((b) => (b.dataset.value || '') === year) || same[0])?.focus();
  }, { once: true });
  form.querySelector('[data-role="take-back"]')?.addEventListener('click', async () => {
    const last = added.at(-1);
    const rec = last && liveMarks(state.life).find((x) => x.id === last.id);
    if (rec) await withUndo(async () => { await save('life', { ...rec, deleted: true }); return `Took back ${rec.title}`; }, { undone: () => afterSave?.(rec.id, 'undone') });
    if (d.open) clearToast();
    added.pop();
    tell(last ? `Took back "${last.title}".` : '');
    el.title.focus();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const read = readFields(form, todayKey(), 'mark');
    if (read.error) return complain(form, read);
    if (m) {
      await withUndo(async (close) => {
        await save('life', laidOver(m, read.rec));
        close();
        afterSave?.(m.id, 'saved');
        return `Saved ${read.rec.title}`;
      }, { undone: () => afterSave?.(m.id, 'undone') });
      return;
    }
    // Ready for the next one before it's saved, so a quick second press can't add it twice.
    const names = ['title', 'note', 'onMonth', 'onDay', 'endYear', 'endMonth', 'endDay'];
    const typed = names.map((name) => el[name].value);
    names.forEach((name) => { el[name].value = ''; });
    el.about.checked = el.going.checked = false;
    form.querySelector('.when-until').hidden = false;
    form.querySelector('.when-end').open = false;
    markClean();
    el.title.focus();
    const id = uid();
    try {
      await withUndo(async () => {
        const saved = await save('life', { id, kind: 'mark', ...read.rec });
        added.push(saved);
        tell(`Added "${saved.title}", ${markWhen(saved)}.`);
        return `Added ${saved.title}`;
      }, { undone: () => afterSave?.(id, 'undone') });
      // The form says so itself, with its own way back; a message behind it couldn't be pressed.
      if (d.open) clearToast();
    } catch (err) {
      // It wasn't saved: what was typed comes back, unless the next one is already under way.
      if (names.every((name) => !el[name].value)) {
        names.forEach((name, i) => { el[name].value = typed[i]; });
        el.about.checked = read.rec.about;
        el.going.checked = form.querySelector('.when-until').hidden = read.rec.going;
        form.querySelector('.when-end').open = !!(read.rec.end || read.rec.going);
      }
      throw err;
    }
  });
  wireDelete(form.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async (close) => {
      await save('life', { ...(liveMarks(state.life).find((x) => x.id === m.id) || m), deleted: true });
      close();
      afterSave?.(m.id, 'deleted');
      return `Deleted ${m.title}`;
    }, { undone: () => afterSave?.(m.id, 'undone') });
  });
}

/* ---------- Something changed ---------- */

onAction('change-add', () => changeDialog(null));
onAction('change-edit', (el) => {
  const c = liveChanges(state.life).find((x) => x.id === el.dataset.id);
  if (c) changeDialog(c);
});

// "Moved Own a home to 2033": what a change did to one plan.
export function hitLines(change) {
  const titles = new Map(livePlans(state.life).map((p) => [p.id, p.title]));
  return (change.hits || []).filter((h) => h.did !== 'keep').map((h) => {
    const title = titles.get(h.planId) || 'a plan since deleted';
    return h.did === 'move' ? `Moved ${title}: ${periodLabel(h.from)}, now ${periodLabel(h.to).replace(/^[BS]/, (x) => x.toLowerCase())}` : `Ended ${title}`;
  });
}

// The times a plan can move to: its own span's, then any later year or Someday. A year stays a
// one-year plan, so it still serves what it served.
function moveChoices(p, today) {
  const span = HORIZONS.find((h) => h.key === p.horizon).key;
  const times = (from, as = from) => periodChoices(from, today).list.map((o) => ({ horizon: o.value === LATER ? '5y' : as, period: o.value }));
  const all = (span === '5y' ? times('5y') : [...times(span), ...times('1y'), ...times('5y', '1y')])
    .filter((t, i, list) => timeKey(t) !== timeKey(p) && list.findIndex((x) => timeKey(x) === timeKey(t)) === i);
  const next = all.find((t) => timeKey(t) > timeKey(p)) || all[0];
  return all.map((t) => `<option value="${t.horizon}|${esc(t.period)}" ${t === next ? 'selected' : ''}>${esc(t.period === LATER ? 'Someday' : periodLabel(t).replace(/^By /, ''))}</option>`).join('');
}

function changeDialog(c) {
  const today = todayKey();
  const plans = activePlans(state.life).sort((a, b) => timeKey(a).localeCompare(timeKey(b)) || (a.createdAt || 0) - (b.createdAt || 0));
  const did = c ? hitLines(c) : [];
  const id = c?.id || uid(); // one change, however often Save is pressed
  const d = openDialog(`<form class="editor life-editor tree-form" novalidate>
    <header class="editor-head"><h2 id="dlg-title">Something changed</h2>${closeButton}</header>
    <div class="fw-step" data-step="what">
      ${c ? '' : '<p class="hint">Something that happened to you, not something you chose. Next you can go through your plans.</p>'}
      ${fields(c, { titleLabel: 'What happened?', placeholder: 'The shop closed', on: c ? c.on : today })}
      ${c && hitWords(c) ? `<div class="field"><span class="label">What it did to your plans</span>
        ${did.length ? `<ul class="change-did">${did.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}<p class="hint">${esc(hitWords(c))}</p></div>` : ''}
    </div>
    <div class="fw-step" data-step="plans" hidden>
      <h3 class="change-head" tabindex="-1">What does it do to your plans?</h3>
      <p class="hint">Each one stays as it is unless you say so. Undo puts them all back together.</p>
      <ul role="none" class="change-plans">${plans.map((p) => `<li data-plan="${esc(p.id)}" role="radiogroup" aria-labelledby="ch-${esc(p.id)}"><p id="ch-${esc(p.id)}"><b>${esc(p.title)}</b> <span>${esc(periodLabel(p))}</span></p>
        <div class="day-chips">${[['keep', 'Keep'], ['move', 'Move'], ['end', 'End']].map(([v, l]) => `<label class="day-chip fw-chip"><input type="radio" name="p-${esc(p.id)}" value="${v}" ${v === 'keep' ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
        <label class="field-inline change-to" hidden><span class="label">Move it to</span><select name="to-${esc(p.id)}">${moveChoices(p, today)}</select></label>
        <p class="hint change-note" role="status"></p></li>`).join('')}</ul>
    </div>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${c ? '<button type="button" class="btn ghost danger" data-role="delete">Delete</button>' : ''}
      <span class="change-sum" role="status"></span>
      <span class="spacer"></span>
      <button type="button" class="btn" data-role="back" hidden>Back</button>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      ${c && plans.length ? '<button type="button" class="btn" data-role="plans">Go through plans</button>' : ''}
      <button type="submit" class="btn primary">${c || !plans.length ? 'Save' : 'Next'}</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const part = (role) => form.querySelector(`[data-role="${role}"]`);
  const step = (name) => form.querySelector(`[data-step="${name}"]`);
  const go = form.querySelector('[type="submit"]');
  const sum = form.querySelector('.change-sum');
  wireClose(d);
  wireFields(form);

  const answers = () => Object.fromEntries(plans.map((p) => {
    const [horizon, period] = form.elements[`to-${p.id}`].value.split('|');
    return [p.id, { did: form.querySelector(`input[name="p-${CSS.escape(p.id)}"]:checked`).value, to: { horizon, period } }];
  }));
  // What an answer does beyond the plan itself, said before it's saved.
  const notes = (given) => {
    const all = livePlans(state.life);
    const title = (id) => all.find((x) => x.id === id)?.title;
    const after = new Map(applyChange({ id: '' }, plans, given, 0, all).slice(1).map((r) => [r.id, r]));
    const linked = (list, p, kind) => list.filter((x) => !x.deleted && !x.doneAt && x.kind === kind && (x.planIds || []).includes(p.id)).length;
    for (const p of plans) {
      let words = '';
      const r = after.get(p.id);
      if (given[p.id].did === 'move' && r && r.parentId !== p.parentId && title(p.parentId)) {
        words = title(r.parentId) ? `It will serve ${title(r.parentId)} instead of ${title(p.parentId)}.` : `It will no longer serve ${title(p.parentId)}.`;
      } else if (given[p.id].did === 'end') {
        const stay = [[plans.filter((x) => x.parentId === p.id && given[x.id].did !== 'end').length, 'smaller plan'], [linked(state.tasks, p), 'task'],
          [linked(state.moneyPlans, p, 'goal'), 'money goal'], [linked(state.moneyPlans, p, 'planned'), 'planned expense']]
          .filter(([n]) => n).map(([n, one]) => `${n} ${one}${n === 1 ? '' : 's'}`);
        if (stay.length) words = `Linked to it: ${stay.join(', ').replace(/, ([^,]*)$/, ' and $1')}. They stay.`;
      }
      const line = form.querySelector(`[data-plan="${CSS.escape(p.id)}"] .change-note`);
      if (line.textContent !== words) line.textContent = words;
    }
  };
  // Said with the plans in view, and after Back too when Save would move or end any.
  const count = () => {
    const given = answers();
    notes(given);
    const a = Object.values(given);
    const n = (k) => a.filter((x) => x.did === k).length;
    sum.textContent = plansCount(given, !step('plans').hidden) ? `Keep ${n('keep')}, move ${n('move')}, end ${n('end')}` : '';
  };
  const show = (onPlans) => {
    step('what').hidden = onPlans;
    step('plans').hidden = !onPlans;
    part('back').hidden = !onPlans;
    if (part('plans')) part('plans').hidden = onPlans;
    if (part('delete')) part('delete').hidden = onPlans;
    go.textContent = onPlans || c || !plans.length ? 'Save' : 'Next';
    showError(form, '');
    count();
    (onPlans ? form.querySelector('.change-head') : form.elements.title).focus();
  };
  const toPlans = () => {
    const read = readFields(form, today, 'change');
    if (read.error) return complain(form, read);
    show(true);
  };
  part('back').addEventListener('click', () => show(false));
  part('plans')?.addEventListener('click', toPlans);
  form.addEventListener('change', (e) => {
    const li = e.target.closest('[data-plan]');
    if (!li) return;
    if (e.target.type === 'radio') li.querySelector('.change-to').hidden = e.target.value !== 'move';
    count();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const onPlans = !step('plans').hidden;
    if (!onPlans && !c && plans.length) return toPlans();
    const given = answers();
    const read = readFields(form, today, 'change');
    if (read.error) return complain(form, read);
    // The plans as they are now: another device may have changed one while this was open.
    const live = new Map(activePlans(state.life).map((p) => [p.id, p]));
    const now = c ? laidOver(c, read.rec) : { id, kind: 'change', ...read.rec };
    const recs = applyChange(now, plansCount(given, onPlans) ? plans.map((p) => live.get(p.id)).filter(Boolean) : [], given, Date.now(), livePlans(state.life));
    await withUndo(async (close) => {
      await saveMany('life', recs);
      close();
      afterSave?.(recs[0].id, 'saved');
      const n = recs.length - 1;
      return `Saved ${read.rec.title}${n ? `, and ${n === 1 ? '1 plan' : `${n} plans`} with it` : ''}`;
    }, { undone: () => afterSave?.(recs[0].id, 'undone') });
  });
  wireDelete(part('delete'), async () => {
    await withUndo(async (close) => {
      await save('life', { ...(liveChanges(state.life).find((x) => x.id === c.id) || c), deleted: true });
      close();
      afterSave?.(c.id, 'deleted');
      return `Deleted ${c.title}. Your plans stay as they are`;
    }, { undone: () => afterSave?.(c.id, 'undone') });
  });
}
