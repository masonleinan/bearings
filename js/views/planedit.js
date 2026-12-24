// Adding and editing a plan, and the buttons that finish it, drop it, carry it on or say it still
// fits. The Plans screen (tree.js) opens it.

import { state, save, saveMany, uid } from '../store.js';
import {
  activePieces, layerOf, statusOf, cleanText, cleanName, withHidden,
  HORIZONS, LIMITS_PLAN, horizonOf, above, periodLabel, periodChoices, periodEnded, carriedPeriod, livePlans, activePlans, planError, withPlan,
  planTime, sameTime, timeKey, withMove, moveWords,
} from '../life.js';
import { finishedOn, closedOnOf, endedByOf, readWhen } from '../tree.js';
import { ruleOf } from '../repeat.js';
import { todayKey, toKey } from '../dates.js';
import { esc, onAction, openDialog } from '../ui.js';
import { origins } from '../jump.js';
import { bringBack } from '../aside.js';
import { withUndo } from '../undo.js';
import { closeButton, wireClose, showError, wireDelete } from './money-bits.js';
import { whenBoxes, boxesOf, wireWhen } from './pastedit.js';

const isRepeating = (t) => !!ruleOf(t);

onAction('lifeplan-add', () => planDialog(null));
onAction('lifeplan-edit', (el) => {
  const p = findPlanRec(el.dataset.id);
  if (p) planDialog(p);
});

const findPlanRec = (id) => livePlans(state.life).find((x) => x.id === id) || null;

onAction('plan-close', async (el) => {
  const p = findPlanRec(el.dataset.id);
  if (!p) return;
  if (el.dataset.value === 'done') return finishDialog(p);
  await closePlan(p, 'dropped');
});
async function closePlan(p, status, on = null) {
  await withUndo(async (close) => {
    const at = Date.now();
    const { endedBy, ...rest } = p; // a change ended it another time
    await save('life', { ...rest, status, closedAt: at, closedOn: on && { on, at } });
    close();
    afterSave?.(p.id, 'acted');
    return status === 'done' ? `Done: ${p.title}` : `Dropped: ${p.title}`;
  }, undoing(p.id));
}
const undoing = (id) => ({ undone: () => afterSave?.(id, 'undone') });

// A plan is marked done here once its time is over, so when it was finished is asked, with its own
// month or year filled in: one done in December isn't filed under January.
function finishDialog(p) {
  const d = openDialog(`<form class="editor life-editor tree-form" novalidate>
    <header class="editor-head"><h2 id="dlg-title">When did you finish it?</h2>${closeButton}</header>
    <p class="confirm-text">${esc(p.title)}</p>
    ${whenBoxes('on', p.period, 'Finished', 'This is the time it was for. Change it if it was another time. Just the year is fine.')}
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary" autofocus>Mark done</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  wireClose(d);
  wireWhen(form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { on, error } = readWhen(boxesOf(form, 'on'), todayKey());
    if (!on) return showError(form, error || 'Add at least the year.');
    await closePlan(findPlanRec(p.id) || p, 'done', on);
  });
}

onAction('plan-fits', async (el) => {
  const p = findPlanRec(el.dataset.id);
  if (!p) return;
  await withUndo(async () => {
    await save('life', { ...p, checkedAt: Date.now() });
    afterSave?.(p.id, 'acted');
    return `${p.title} still fits`;
  }, undoing(p.id));
});

onAction('plan-carry', async (el) => {
  const p = findPlanRec(el.dataset.id);
  if (!p) return;
  const period = carriedPeriod(p, todayKey());
  await withUndo(async () => {
    await save('life', withMove(p, { horizon: p.horizon, period }, 'late'));
    afterSave?.(p.id, 'acted');
    return `${p.title} carries on to ${periodLabel({ ...p, period })}`;
  }, undoing(p.id));
});

// What can be linked: open tasks (a repeating task's current copy) and money goals and
// planned expenses not yet paid.
function linkables() {
  const tasks = state.tasks.filter((t) => !t.deleted && !t.doneAt).sort((a, b) => Number(isRepeating(b)) - Number(isRepeating(a)) || a.title.localeCompare(b.title));
  const money = state.moneyPlans.filter((m) => !m.deleted && (m.kind === 'goal' || (m.kind === 'planned' && !m.doneAt)));
  return { tasks, money };
}

// What the screen does once a plan is saved, deleted or acted on, so the keyboard isn't left nowhere
// (tree.js): gets the plan's id and 'saved', 'deleted', 'acted' or 'undone'.
let afterSave = null;
export const onPlanSaved = (fn) => { afterSave = fn; };

export function planDialog(p) {
  if (p && bringBack('plan', p, () => planDialog(p))) return;
  const today = todayKey();
  const horizon = p?.horizon || '1y';
  const fws = activePieces(state.life).filter((r) => statusOf(r) !== 'open' || (p?.frameworkIds || []).includes(r.id));
  const { tasks, money } = linkables();
  const id = p?.id || uid(); // one plan, however often Save is pressed
  const linkedN = (id) => [...tasks, ...money].filter((x) => (x.planIds || []).includes(id)).length;
  const periodOptions = (h, chosen) => {
    const { list, pick } = periodChoices(h, today);
    const value = chosen || pick;
    const all = list.some((o) => o.value === value) ? list : [{ value, label: periodLabel({ horizon: h, period: value }) }, ...list];
    return all.map((o) => `<option value="${esc(o.value)}" ${o.value === value ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
  };
  const parentOptions = (h, chosen) => {
    const up = above(h);
    if (!up) return '';
    const active = activePlans(state.life).filter((x) => x.horizon === up && x.id !== p?.id);
    // A finished plan it served stays picked, so saving doesn't quietly drop the link.
    const was = chosen && !active.some((x) => x.id === chosen) ? livePlans(state.life).find((x) => x.id === chosen) : null;
    const list = was ? [was, ...active] : active;
    return `<option value="">Not under a bigger plan</option>${list.map((x) => `<option value="${esc(x.id)}" ${x.id === chosen ? 'selected' : ''}>${esc(x.title)} (${esc(periodLabel(x))})</option>`).join('')}`;
  };
  const check = (name, value, label, on, sub = '') => `<label class="opt"><input type="checkbox" name="${name}" value="${esc(value)}" ${on ? 'checked' : ''}><span>${esc(label)}${sub ? ` <span class="hint">${esc(sub)}</span>` : ''}</span></label>`;
  const has = (x) => !!p && (x.planIds || []).includes(p.id);
  const over = !!p && periodEnded(p, today);
  const closed = !!p && (p.status || 'active') !== 'active';
  const closedWas = closed ? finishedOn(p, today) : over ? p.period : today;
  const d = openDialog(`<form class="editor life-editor tree-form" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${p ? 'Edit plan' : 'Add a plan'}</h2>${closeButton}</header>
    <fieldset class="field fw-types"><legend class="label">How far ahead</legend>
      <div class="day-chips">${HORIZONS.map((h) => `<label class="day-chip fw-chip"><input type="radio" name="horizon" value="${h.key}" ${h.key === horizon ? 'checked' : ''}><span>${esc(h.title)}</span></label>`).join('')}</div>
      <p class="hint plan-h-hint">${esc(horizonOf(horizon).hint)}</p>
    </fieldset>
    <label class="field"><span class="label">Plan</span>
      <input name="title" class="title-input" value="${esc(p?.title || '')}" placeholder="Debt-free with savings" maxlength="${LIMITS_PLAN.title}" autocomplete="off" ${p ? '' : 'autofocus'}></label>
    ${p ? origins('plan', p) : ''}
    <label class="field field-inline"><span class="label">For</span><select name="period">${periodOptions(horizon, p?.period)}</select></label>
    ${p ? `<fieldset class="field" data-show="why" hidden><legend class="label">Why the later time?</legend>
      <div class="day-chips">${[['late', 'It\'s running late'], ['choice', 'I chose to move it']].map(([v, l]) => `<label class="day-chip fw-chip"><input type="radio" name="why" value="${v}" ${(v === 'late') === over ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>
      <p class="hint">Kept with the plan, so you can see later how your plans run.</p>
    </fieldset>
    ${moveWords(p) ? `<p class="hint">${esc(moveWords(p))}</p>` : ''}` : ''}
    <label class="field"><span class="label">Done looks like <span class="opt-tag">optional</span></span>
      <textarea name="done" rows="3" maxlength="${LIMITS_PLAN.done}" placeholder="How you'll know it happened">${esc(p?.done || '')}</textarea></label>
    <label class="field field-inline" data-show="parent" ${above(horizon) ? '' : 'hidden'}><span class="label">Serves</span><select name="parentId">${parentOptions(horizon, p?.parentId)}</select></label>
    <fieldset class="field"><legend class="label">Built from</legend>
      ${fws.length ? `<div class="check-list">${fws.map((f) => check('fw', f.id, f.name, (p?.frameworkIds || []).includes(f.id), layerOf(f).one)).join('')}</div>`
        : '<p class="hint">No beliefs yet. Add them on Magnetism.</p>'}
    </fieldset>
    <details class="field plan-link-pick" ${p && linkedN(p.id) ? 'open' : ''}><summary class="label">Linked tasks and money goals${p && linkedN(p.id) ? ` (${linkedN(p.id)})` : ''}</summary>
      <p class="hint">What carries this plan out. A repeating task stays linked as it repeats.</p>
      ${money.length ? `<p class="label">Money</p><div class="check-list">${money.map((m) => check('link', `m:${m.id}`, m.name, has(m), m.kind === 'goal' ? 'Savings goal' : 'Planned expense')).join('')}</div>` : ''}
      ${tasks.length ? `<p class="label">Tasks</p><div class="check-list">${tasks.map((t) => check('link', `t:${t.id}`, t.title, has(t), isRepeating(t) ? 'Repeats' : '')).join('')}</div>` : '<p class="hint">No open tasks.</p>'}
    </details>
    ${p ? `<label class="field field-inline"><span class="label">Status</span><select name="status">
      ${[['active', 'Active'], ['done', 'Done'], ['dropped', 'Dropped']].map(([v, l]) => `<option value="${v}" ${(p.status || 'active') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <div data-show="closed" ${closed ? '' : 'hidden'}>${whenBoxes('closed', closedWas, 'When that was', 'Just the year is fine.')}</div>` : ''}
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${p ? '<button type="button" class="btn ghost danger" data-role="delete">Delete</button>' : ''}
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">${p ? 'Save' : 'Add plan'}</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const el = form.elements;
  wireClose(d);
  wireWhen(form);
  const picked = () => ({ horizon: form.querySelector('input[name="horizon"]:checked')?.value, period: el.period.value });
  const askWhy = () => {
    const box = form.querySelector('[data-show="why"]');
    if (box) box.hidden = timeKey(picked()) <= timeKey(p);
  };
  form.addEventListener('change', (e) => {
    if (e.target.name === 'period') askWhy();
    if (e.target.name === 'status') form.querySelector('[data-show="closed"]').hidden = e.target.value === 'active';
    if (e.target.name !== 'horizon') return;
    const h = e.target.value;
    form.querySelector('.plan-h-hint').textContent = horizonOf(h).hint;
    // Back at its own span, it has its own time and bigger plan again.
    const own = h === p?.horizon ? p : null;
    el.period.innerHTML = periodOptions(h, own?.period);
    el.parentId.innerHTML = parentOptions(h, own?.parentId);
    form.querySelector('[data-show="parent"]').hidden = !above(h);
    askWhy();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const h = form.querySelector('input[name="horizon"]:checked')?.value;
    const status = el.status?.value || 'active';
    const draft = {
      horizon: h,
      title: cleanName(el.title.value).slice(0, LIMITS_PLAN.title),
      period: el.period.value,
      done: cleanText(el.done.value, LIMITS_PLAN.done),
      parentId: above(h) ? el.parentId.value || null : null,
      frameworkIds: withHidden([...form.querySelectorAll('input[name="fw"]:checked')].map((x) => x.value), p?.frameworkIds, new Set(fws.map((x) => x.id))),
      status,
    };
    const problem = planError(draft);
    if (problem) return showError(form, problem);
    const when = p && status !== 'active' ? readWhen(boxesOf(form, 'closed'), today) : { on: null };
    if (when.error) return showError(form, `When that was: ${when.error}`);
    // Another device may have changed it while this was open: what wasn't changed here stays as it is there.
    const live = p && (findPlanRec(p.id) || p);
    if (p) {
      if (sameTime(draft, p)) Object.assign(draft, planTime(live));
      const text = (v) => JSON.stringify(Array.isArray(v) ? [...v].sort() : v);
      const keep = (k, none) => { if (text(draft[k]) === text(p[k] || none)) draft[k] = live[k] || none; };
      for (const k of ['title', 'done']) keep(k, '');
      if (draft.horizon === live.horizon) keep('parentId', null);
      keep('frameworkIds', []);
      keep('status', 'active');
    }
    const same = p && draft.status === (live.status || 'active');
    draft.closedAt = draft.status === 'active' ? null : same ? live.closedAt : Date.now();
    // Kept only when it isn't the day it was marked, which closedAt already says.
    const closedOn = draft.status === 'active' ? null : same && (status === 'active' || when.on === closedWas) ? closedOnOf(live) : when.on;
    const links = new Set([...form.querySelectorAll('input[name="link"]:checked')].map((x) => x.value));
    const later = p && timeKey(draft) > timeKey(live) && !form.querySelector('[data-show="why"]').hidden;
    const base = p ? { ...withMove(live, planTime(draft), later ? el.why.value : 'choice') } : { id, kind: 'plan', firstTime: planTime(draft) };
    if (p) base.closedOn = closedOn && closedOn !== (draft.closedAt && toKey(new Date(draft.closedAt))) ? { on: closedOn, at: draft.closedAt } : null;
    // Put back in play, or closed another time since, it's no longer one that a change ended.
    if (draft.status !== 'dropped' || !endedByOf({ ...base, closedAt: draft.closedAt })) delete base.endedBy;
    await withUndo(async (close) => {
      const saved = await save('life', { ...base, ...draft, checkedAt: Date.now() });
      const changedTasks = tasks.filter((t) => has(t) !== links.has(`t:${t.id}`) || (!p && links.has(`t:${t.id}`)))
        .map((t) => withPlan(state.tasks.find((x) => x.id === t.id) || t, saved.id, links.has(`t:${t.id}`)));
      const changedMoney = money.filter((m) => has(m) !== links.has(`m:${m.id}`) || (!p && links.has(`m:${m.id}`)))
        .map((m) => withPlan(state.moneyPlans.find((x) => x.id === m.id) || m, saved.id, links.has(`m:${m.id}`)));
      if (changedTasks.length) await saveMany('tasks', changedTasks);
      if (changedMoney.length) await saveMany('moneyPlans', changedMoney);
      close();
      afterSave?.(saved.id, 'saved');
      return p ? `Saved ${draft.title}` : `Added ${draft.title}`;
    }, undoing(base.id));
  });
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async (close) => {
      await save('life', { ...(findPlanRec(p.id) || p), deleted: true });
      close();
      afterSave?.(p.id, 'deleted');
      return `Deleted ${p.title}`;
    }, undoing(p.id));
  });
}
