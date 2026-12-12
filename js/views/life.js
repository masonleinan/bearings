// Plans: About me (where you are now), Frameworks (what you stand for), and plans at
// 5 years, 1 year and 1 month built from them, linked to tasks and money goals that exist.

import { state, save, saveMany, stableId } from '../store.js';
import {
  ABOUT, TYPES, LIMITS, aboutSection, aboutBySection, frameworkGroups, frameworkError, typeOf, cleanText, cleanName, updatedWord,
  HORIZONS, LIMITS_PLAN, horizonOf, above, periodLabel, periodChoices, periodEnded, carriedPeriod, livePlans, activePlans, plansAt,
  planError, planGaps, plansOnFramework, taskProgress, withPlan, frameworkChanged, changedUnder,
} from '../life.js';
import { ruleOf } from '../repeat.js';
import { fmtMoney } from '../money.js';
import { goalShares, goalSaved, plannedHeld } from '../plans.js';
import { currentBalance } from '../budget.js';
import { todayKey } from '../dates.js';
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
  const n = plansOnFramework(state.life, f.id).length;
  return `<li class="fw-item">
    <div class="fw-body">
      <h4>${esc(f.name)}</h4>
      <div class="life-text">${paras(f.meaning)}</div>
      ${f.inLife ? `<div class="fw-life"><span class="label">In my life</span><div class="life-text">${paras(f.inLife)}</div></div>` : ''}
      <p class="hint">${n ? `Used by ${n} plan${n === 1 ? '' : 's'}` : 'No plan uses this yet'}</p>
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

    ${plansBlock(ctx)}
  </section>`;
}

/* ---------- Plans ---------- */

const fwName = (id) => state.life.find((r) => r.id === id && !r.deleted && r.kind === 'framework')?.name || null;
const planTitle = (id) => livePlans(state.life).find((p) => p.id === id)?.title || null;
const isRepeating = (t) => !!ruleOf(t);

// Linked money goals and planned expenses, with how far along each is.
function moneyProgress(planId, month) {
  const plans = state.moneyPlans.filter((m) => !m.deleted && (m.planIds || []).includes(planId));
  const goals = state.moneyPlans.filter((m) => !m.deleted && m.kind === 'goal');
  const shares = goalShares(goals);
  const out = [];
  for (const m of plans) {
    if (m.kind === 'goal') {
      const a = state.accounts.find((x) => x.id === m.accountId && !x.deleted);
      const b = a ? currentBalance(a, state.transactions) : null;
      const saved = goalSaved(b ? b.amount : null, shares.get(m.id) || 0);
      out.push({ title: m.name, line: saved == null ? `Goal: ${fmtMoney(m.target)}` : `${fmtMoney(saved)} of ${fmtMoney(m.target)} saved` });
    } else if (m.kind === 'planned') {
      out.push({ title: m.name, line: m.doneAt ? 'Paid' : `${fmtMoney(plannedHeld(m, month))} of ${fmtMoney(m.amount)} set aside` });
    }
  }
  return out;
}

function linkedList(p, month) {
  const tasks = taskProgress(p.id, state.tasks, month, isRepeating).map((g) => ({
    title: g.title,
    line: g.repeating ? `${g.doneThisMonth} done this month` : g.done && !g.open ? 'Done' : 'To do',
  }));
  const items = [...tasks, ...moneyProgress(p.id, month)];
  if (!items.length) return '<p class="hint">Nothing linked yet. Edit it to link tasks and money goals.</p>';
  return `<ul class="plan-links">${items.map((i) => `<li><span>${esc(i.title)}</span><span class="hint">${esc(i.line)}</span></li>`).join('')}</ul>`;
}

function planCard(p, today) {
  const fws = (p.frameworkIds || []).map(fwName).filter(Boolean);
  const parent = p.parentId ? planTitle(p.parentId) : null;
  const ended = periodEnded(p, today);
  const changed = changedUnder(p, state.life.filter((r) => !r.deleted && r.kind === 'framework'));
  return `<li class="plan-card${ended ? ' is-ended' : ''}">
    <header class="plan-head">
      <div><h4>${esc(p.title)}</h4><span class="plan-when">${esc(periodLabel(p))}</span></div>
      <button class="btn small ghost" data-action="plan-edit" data-id="${esc(p.id)}" aria-label="${esc(`Edit ${p.title}`)}">Edit</button>
    </header>
    ${p.done ? `<div class="plan-done"><span class="label">Done looks like</span><div class="life-text">${paras(p.done)}</div></div>` : ''}
    ${parent ? `<p class="plan-meta"><span class="label">Serves</span> ${esc(parent)}</p>` : ''}
    <p class="plan-meta">${fws.length ? `<span class="label">From</span> ${fws.map(esc).join(' · ')}` : '<span class="plan-warn">Not built from a framework yet</span>'}</p>
    ${linkedList(p, today.slice(0, 7))}
    ${changed.length ? `<div class="plan-review" role="group" aria-label="${esc(`Check it still fits: ${p.title}`)}">
      <span>You changed ${esc(changed.map((f) => f.name).join(' and '))}. Does this plan still fit?</span>
      <button class="btn small" data-action="plan-fits" data-id="${esc(p.id)}">Still fits</button>
      <button class="btn small ghost" data-action="plan-edit" data-id="${esc(p.id)}">Edit it</button>
    </div>` : ''}
    ${ended ? `<div class="plan-review" role="group" aria-label="${esc(`Its time is over: ${p.title}`)}">
      <span>Its ${p.horizon === '1m' ? 'month' : 'year'} is over.</span>
      <button class="btn small" data-action="plan-close" data-id="${esc(p.id)}" data-value="done">Mark done</button>
      <button class="btn small" data-action="plan-carry" data-id="${esc(p.id)}">Carry on to ${esc(periodLabel({ ...p, period: carriedPeriod(p, today) }))}</button>
      <button class="btn small ghost" data-action="plan-close" data-id="${esc(p.id)}" data-value="dropped">Drop it</button>
    </div>` : ''}
  </li>`;
}

function plansBlock(ctx) {
  const gaps = planGaps(state.life, ctx.today);
  const finished = livePlans(state.life).filter((p) => p.status === 'done' || p.status === 'dropped')
    .sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0));
  const notes = [];
  if (gaps.ended.length) notes.push(`${gaps.ended.length} plan${gaps.ended.length === 1 ? '\'s' : 's\''} time is over: mark ${gaps.ended.length === 1 ? 'it' : 'each'} done, carry it on, or drop it.`);
  if (gaps.noFramework.length) notes.push(`${gaps.noFramework.length} plan${gaps.noFramework.length === 1 ? ' isn\'t' : 's aren\'t'} built from a framework yet.`);
  if (gaps.recheck.length) notes.push(`${gaps.recheck.length} plan${gaps.recheck.length === 1 ? ' is' : 's are'} built on a framework you changed: check ${gaps.recheck.length === 1 ? 'it still fits' : 'each still fits'}.`);
  if (gaps.unused.length && activePlans(state.life).length) notes.push(`No plan uses ${gaps.unused.map((f) => f.name).join(', ')} yet.`);
  return `<section class="block" aria-labelledby="h-plans">
    <div class="block-head">
      <h2 id="h-plans">My plans</h2>
      <button class="btn primary small" data-action="plan-add">${icon('plus')}Add a plan</button>
    </div>
    <p class="hint">Each level is built from the one above: 5 years, then 1 year, then this month. Link the tasks and money goals that carry each one out.</p>
    ${notes.length ? `<div class="plan-notes" role="note"><b>Needs a look</b><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>` : ''}
    ${HORIZONS.map((h) => {
      const list = plansAt(state.life, h.key);
      return `<section class="plan-level" aria-label="${esc(h.title)}">
        <h3>${esc(h.title)}</h3>
        ${list.length ? `<ul class="plan-list">${list.map((p) => planCard(p, ctx.today)).join('')}</ul>`
          : `<p class="hint">${esc(h.hint)} None yet.</p>`}
      </section>`;
    }).join('')}
    ${finished.length ? `<details class="plan-finished"><summary>Finished plans (${finished.length})</summary>
      <ul class="plan-links">${finished.map((p) => `<li><span>${esc(p.title)} <span class="hint">${esc(periodLabel(p))}</span></span>
        <span class="hint">${p.status === 'done' ? 'Done' : 'Dropped'} <button class="btn small ghost" data-action="plan-edit" data-id="${esc(p.id)}">Edit</button></span></li>`).join('')}</ul>
    </details>` : ''}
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
    ${f ? (() => {
      const on = plansOnFramework(state.life, f.id);
      return on.length ? `<div class="field"><span class="label">Plans built on this</span>
        <p class="hint">If you change it, these show under Needs a look so you can check each still fits.</p>
        <ul class="plan-links">${on.map((p) => `<li><span>${esc(p.title)}</span><span class="hint">${esc(periodLabel(p))}</span></li>`).join('')}</ul></div>` : '';
    })() : ''}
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
    const changed = f && frameworkChanged(f, draft);
    const toCheck = changed ? plansOnFramework(state.life, f.id).length : 0;
    await withUndo(async () => {
      await save('life', { ...(f || { kind: 'framework' }), ...draft, ...(changed ? { changedAt: Date.now() } : {}) });
      closeDialog();
      if (!f) return `Added ${draft.name}`;
      return toCheck ? `Saved ${draft.name}. ${toCheck === 1 ? '1 plan' : `${toCheck} plans`} built on it to check, under My plans` : `Saved ${draft.name}`;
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

/* ---------- Adding and editing a plan ---------- */

onAction('plan-add', () => planDialog(null));
onAction('plan-edit', (el) => {
  const p = livePlans(state.life).find((x) => x.id === el.dataset.id);
  if (p) planDialog(p);
});

const findPlanRec = (id) => livePlans(state.life).find((x) => x.id === id) || null;

onAction('plan-close', async (el) => {
  const p = findPlanRec(el.dataset.id);
  if (!p) return;
  const status = el.dataset.value === 'done' ? 'done' : 'dropped';
  await withUndo(async () => {
    await save('life', { ...p, status, closedAt: Date.now() });
    return status === 'done' ? `Done: ${p.title}` : `Dropped: ${p.title}`;
  });
});

onAction('plan-fits', async (el) => {
  const p = findPlanRec(el.dataset.id);
  if (!p) return;
  await withUndo(async () => {
    await save('life', { ...p, checkedAt: Date.now() });
    return `${p.title} still fits`;
  });
});

onAction('plan-carry', async (el) => {
  const p = findPlanRec(el.dataset.id);
  if (!p) return;
  const period = carriedPeriod(p, todayKey());
  await withUndo(async () => {
    await save('life', { ...p, period });
    return `${p.title} carries on to ${periodLabel({ ...p, period })}`;
  });
});

// What can be linked: open tasks (a repeating task's current copy) and money goals and
// planned expenses not yet paid.
function linkables() {
  const tasks = state.tasks.filter((t) => !t.deleted && !t.doneAt).sort((a, b) => Number(isRepeating(b)) - Number(isRepeating(a)) || a.title.localeCompare(b.title));
  const money = state.moneyPlans.filter((m) => !m.deleted && (m.kind === 'goal' || (m.kind === 'planned' && !m.doneAt)));
  return { tasks, money };
}

function planDialog(p) {
  const today = todayKey();
  const horizon = p?.horizon || '1y';
  const fws = state.life.filter((r) => !r.deleted && r.kind === 'framework');
  const { tasks, money } = linkables();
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
    const list = activePlans(state.life).filter((x) => x.horizon === up && x.id !== p?.id);
    return `<option value="">Not under a bigger plan</option>${list.map((x) => `<option value="${esc(x.id)}" ${x.id === chosen ? 'selected' : ''}>${esc(x.title)} (${esc(periodLabel(x))})</option>`).join('')}`;
  };
  const check = (name, value, label, on, sub = '') => `<label class="opt"><input type="checkbox" name="${name}" value="${esc(value)}" ${on ? 'checked' : ''}><span>${esc(label)}${sub ? ` <span class="hint">${esc(sub)}</span>` : ''}</span></label>`;
  const has = (x) => !!p && (x.planIds || []).includes(p.id);
  const d = openDialog(`<form class="editor life-editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${p ? 'Edit plan' : 'Add a plan'}</h2>${closeButton}</header>
    <fieldset class="field fw-types"><legend class="label">How far ahead</legend>
      <div class="day-chips">${HORIZONS.map((h) => `<label class="day-chip fw-chip"><input type="radio" name="horizon" value="${h.key}" ${h.key === horizon ? 'checked' : ''}><span>${esc(h.title)}</span></label>`).join('')}</div>
      <p class="hint plan-h-hint">${esc(horizonOf(horizon).hint)}</p>
    </fieldset>
    <label class="field"><span class="label">Plan</span>
      <input name="title" class="title-input" value="${esc(p?.title || '')}" placeholder="Debt-free with savings" maxlength="${LIMITS_PLAN.title}" autocomplete="off" ${p ? '' : 'autofocus'}></label>
    <label class="field field-inline"><span class="label">For</span><select name="period">${periodOptions(horizon, p?.period)}</select></label>
    <label class="field"><span class="label">Done looks like <span class="opt-tag">optional</span></span>
      <textarea name="done" rows="3" maxlength="${LIMITS_PLAN.done}" placeholder="How you'll know it happened">${esc(p?.done || '')}</textarea></label>
    <label class="field field-inline" data-show="parent" ${above(horizon) ? '' : 'hidden'}><span class="label">Serves</span><select name="parentId">${parentOptions(horizon, p?.parentId)}</select></label>
    <fieldset class="field"><legend class="label">Built from</legend>
      ${fws.length ? `<div class="check-list">${fws.map((f) => check('fw', f.id, f.name, (p?.frameworkIds || []).includes(f.id), typeOf(f.type).one)).join('')}</div>`
        : '<p class="hint">No frameworks yet. Add them above the plans.</p>'}
    </fieldset>
    <details class="field plan-link-pick" ${p && linkedN(p.id) ? 'open' : ''}><summary class="label">Linked tasks and money goals${p && linkedN(p.id) ? ` (${linkedN(p.id)})` : ''}</summary>
      <p class="hint">What carries this plan out. A repeating task stays linked as it repeats.</p>
      ${money.length ? `<p class="label">Money</p><div class="check-list">${money.map((m) => check('link', `m:${m.id}`, m.name, has(m), m.kind === 'goal' ? 'Savings goal' : 'Planned expense')).join('')}</div>` : ''}
      ${tasks.length ? `<p class="label">Tasks</p><div class="check-list">${tasks.map((t) => check('link', `t:${t.id}`, t.title, has(t), isRepeating(t) ? 'Repeats' : '')).join('')}</div>` : '<p class="hint">No open tasks.</p>'}
    </details>
    ${p ? `<label class="field field-inline"><span class="label">Status</span><select name="status">
      ${[['active', 'Active'], ['done', 'Done'], ['dropped', 'Dropped']].map(([v, l]) => `<option value="${v}" ${(p.status || 'active') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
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
  form.addEventListener('change', (e) => {
    if (e.target.name !== 'horizon') return;
    const h = e.target.value;
    form.querySelector('.plan-h-hint').textContent = horizonOf(h).hint;
    el.period.innerHTML = periodOptions(h, null);
    el.parentId.innerHTML = parentOptions(h, null);
    form.querySelector('[data-show="parent"]').hidden = !above(h);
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
      frameworkIds: [...form.querySelectorAll('input[name="fw"]:checked')].map((x) => x.value),
      status,
      closedAt: status === 'active' ? null : (p?.status === status ? p.closedAt : Date.now()),
    };
    const problem = planError(draft);
    if (problem) return showError(form, problem);
    const picked = new Set([...form.querySelectorAll('input[name="link"]:checked')].map((x) => x.value));
    await withUndo(async () => {
      const saved = await save('life', { ...(p || { kind: 'plan' }), ...draft, checkedAt: Date.now() });
      const changedTasks = tasks.filter((t) => has(t) !== picked.has(`t:${t.id}`) || (!p && picked.has(`t:${t.id}`)))
        .map((t) => withPlan(t, saved.id, picked.has(`t:${t.id}`)));
      const changedMoney = money.filter((m) => has(m) !== picked.has(`m:${m.id}`) || (!p && picked.has(`m:${m.id}`)))
        .map((m) => withPlan(m, saved.id, picked.has(`m:${m.id}`)));
      if (changedTasks.length) await saveMany('tasks', changedTasks);
      if (changedMoney.length) await saveMany('moneyPlans', changedMoney);
      closeDialog();
      return p ? `Saved ${draft.title}` : `Added ${draft.title}`;
    });
  });
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async () => {
      await save('life', { ...p, deleted: true });
      closeDialog();
      return `Deleted ${p.title}`;
    });
  });
}
