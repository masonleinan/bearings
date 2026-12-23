// Magnetism: how Bearings guides you. About me (where you are now), the pieces (what you stand
// for), and plans at 5 years, 1 year and 1 month built from them, linked to tasks and money goals.

import { state, save, saveMany, stableId, uid } from '../store.js';
import {
  ABOUT, LAYERS, STATUSES, RETIRE_REASONS, LIMITS, aboutSection, aboutBySection, magnetism, linksOf, cleanLinks, withHidden, livePieces, activePieces,
  layerOf, layerByKey, statusOf, frameworkError, cleanText, cleanName, updatedWord,
  VERDICTS, cleanMarks, testsFor, fitSummary, testError,
  HORIZONS, LIMITS_PLAN, horizonOf, above, periodLabel, periodChoices, periodEnded, carriedPeriod, livePlans, activePlans, plansAt,
  planError, planGaps, plansOnFramework, taskProgress, withPlan, frameworkChanged, changedUnder,
} from '../life.js';
import { ruleOf } from '../repeat.js';
import { weeklyQuestion, notesFor, cleanNote, routinesFor, drift, readPiecesImport, planPiecesImport, IMPORT_MAX } from '../magnetism.js';
import { moneyCategories } from '../budget.js';
import { fmtMoney } from '../money.js';
import { goalShares, goalSaved, plannedHeld } from '../plans.js';
import { currentBalance } from '../budget.js';
import { todayKey, fmtShortDate } from '../dates.js';
import { esc, onAction, openDialog, closeDialog, readFile, toast, errorText } from '../ui.js';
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

const names = (list) => list.map((r) => esc(statusOf(r) === 'retired' ? `${r.name} (taken out)` : r.name)).join(', ');
const shortDate = (at) => (at ? new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const statusTitle = (r) => STATUSES.find((x) => x.key === statusOf(r))?.title || '';

function pieceItem(f) {
  const l = linksOf(state.life, f.id);
  const source = layerOf(f).source;
  const n = plansOnFramework(state.life, f.id).length;
  const routines = linkedRoutines(f.id);
  const cats = strainCatNames(f);
  const bits = [
    l.restsOn.length ? `Rests on ${names(l.restsOn)}` : '',
    routines.length ? `Lived out through ${routines.map(esc).join(', ')}` : '',
    cats.length ? `Strained by spending on ${cats.map(esc).join(', ')}` : '',
    l.sources.length ? `Comes from ${names(l.sources)}` : '',
    l.supports.length ? `Supports ${names(l.supports)}` : '',
    source && l.feeds.length ? `Behind ${names(l.feeds)}` : '',
  ].filter(Boolean);
  const status = statusOf(f);
  return `<li class="fw-item">
    <div class="fw-body">
      <h4>${esc(f.name)}${status !== 'adopted' ? ` <span class="fw-status is-${status}">${esc(statusTitle(f))}</span>` : ''}</h4>
      ${f.meaning ? `<div class="life-text">${paras(f.meaning)}</div>` : ''}
      ${f.why ? `<div class="fw-life"><span class="label">Why I hold it</span><div class="life-text">${paras(f.why)}</div></div>` : ''}
      ${f.inLife ? `<div class="fw-life"><span class="label">How it shows up</span><div class="life-text">${paras(f.inLife)}</div></div>` : ''}
      ${bits.length ? `<p class="fw-links">${bits.join(' · ')}</p>` : ''}
      ${l.conflicts.length ? `<p class="fw-conflict">Conflicts with ${names(l.conflicts)}</p>` : ''}
      ${source ? '' : `<p class="hint">${n ? `Used by ${n} plan${n === 1 ? '' : 's'}` : 'No plan uses this yet'}</p>`}
      ${notesBlock(f)}
      ${testsBlock(f)}
    </div>
    <button class="btn small ghost" data-action="fw-edit" data-id="${esc(f.id)}" aria-label="${esc(`Edit ${f.name}`)}">Edit</button>
  </li>`;
}

const spendCats = () => moneyCategories(state.moneyCats).filter((c) => c.kind === 'spend');
const strainCatNames = (f) => spendCats().filter((c) => (f.strainCats || []).includes(c.id)).map((c) => c.name);
// The routines (repeating tasks, by title) a piece is lived out through.
const linkedRoutines = (id) => [...new Set(state.tasks.filter((t) => !t.deleted && !t.doneAt && ruleOf(t) && (t.pieceIds || []).includes(id)).map((t) => t.title))];
// Repeating tasks to pick from: one open copy per title.
const routineChoices = () => {
  const seen = new Set();
  return state.tasks.filter((t) => !t.deleted && !t.doneAt && ruleOf(t)).sort((a, b) => a.title.localeCompare(b.title))
    .filter((t) => (seen.has(t.title) ? false : seen.add(t.title)));
};

// Notes from weekly reflections on a piece.
function notesBlock(f) {
  const notes = notesFor(state.life, f.id);
  if (!notes.length) return '';
  return `<details class="fw-tests">
    <summary>${notes.length === 1 ? '1 reflection' : `${notes.length} reflections`}</summary>
    <ul class="fw-test-list">${notes.map((r) => `<li class="fw-test"><div class="fw-test-body">
      <span class="fw-verdict">Week of ${esc(fmtShortDate(r.week))}</span><div class="life-text">${paras(r.note)}</div></div>
      <button class="btn small ghost" data-action="reflect-edit" data-id="${esc(r.id)}" aria-label="Edit this reflection">Edit</button></li>`).join('')}</ul>
  </details>`;
}

// A piece's test cases: how often it held up or strained, and each situation.
function testsBlock(f) {
  const tests = testsFor(state.life, f.id);
  const add = `<button class="btn small ghost" data-action="fw-test-add" data-id="${esc(f.id)}">${icon('plus')}Add a test case</button>`;
  if (!tests.length) return `<div class="fw-tests-empty">${add}</div>`;
  const strained = tests.filter((t) => t.verdict === 'strains').length;
  return `<details class="fw-tests">
    <summary>Tested ${tests.length === 1 ? 'once' : `${tests.length} times`}${strained ? `, <span class="fw-strained">strained ${strained === 1 ? 'once' : `${strained} times`}</span>` : ''}</summary>
    <ul class="fw-test-list">${tests.map(({ test, verdict }) => `<li class="fw-test is-${verdict}">
      <div class="fw-test-body">
        <span class="fw-verdict">${esc(VERDICTS.find((v) => v.key === verdict).held)}</span>
        <div class="life-text">${paras(test.situation)}</div>
        ${test.decision ? `<p class="hint">${esc(test.decision)}</p>` : ''}
      </div>
      <button class="btn small ghost" data-action="fw-test-edit" data-id="${esc(test.id)}" aria-label="Edit this test case">Edit</button>
    </li>`).join('')}</ul>
    ${add}
  </details>`;
}

// "Gym was missed 5 of the last 28 times", with the ones you skipped on purpose said apart.
const routineWords = (r) => (r.skipped
  ? `${r.title} was missed ${r.skipped} of the last ${r.expected} times${r.onPurpose ? `, and you skipped ${r.onPurpose} on purpose` : ''}.`
  : `you skipped ${r.title} on purpose ${r.onPurpose} of the last ${r.expected} times. Does it still fit?`);

// What's drifting: routines slipping, plans stalled, spending rising against a piece.
function driftNotes(today) {
  const list = drift(state, moneyCategories(state.moneyCats), today);
  if (!list.length) return '';
  const lines = [];
  for (const d of list) {
    for (const r of d.routines) lines.push(r.expected == null
      ? `${d.piece.name}: ${r.title} is ${r.lateDays} days past its day.`
      : `${d.piece.name}: ${routineWords(r)}`);
    for (const p of d.plans) lines.push(`${d.piece.name}: "${p.title}" hasn't moved in a month.`);
    if (d.spending) lines.push(`${d.piece.name}: spending against it is ${fmtMoney(d.spending.recent)} in the last 30 days, against about ${fmtMoney(d.spending.usual)} a month before.`);
  }
  return `<div class="plan-notes fw-drift" role="note"><b>Drifting</b><ul>${lines.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>`;
}

// This week's open question, in Magnetism.
function weeklyLine(today) {
  const q = weeklyQuestion(state.life, today);
  if (!q) return '';
  const state_ = q.done ? (q.done.skipped ? 'Skipped this week' : 'Noted this week') : '';
  return `<div class="fw-weekly">
    <div><span class="label">This week's question</span> <b>${esc(q.piece.name)}</b>${state_ ? ` <span class="hint">${state_}</span>` : ''}</div>
    <button class="btn small${q.done ? ' ghost' : ''}" data-action="reflect-open">${q.done && !q.done.skipped ? 'Edit note' : 'Write a note'}</button>
  </div>`;
}

// The weekly question on Today, until it's noted or skipped that week.
export function weeklyCard(today) {
  const q = weeklyQuestion(state.life, today);
  if (!q || q.done) return '';
  return `<section class="weekly-card" aria-labelledby="h-weekly">
    <div><h2 id="h-weekly">This week's question</h2><p>${esc(q.piece.name)}</p></div>
    <div class="weekly-actions">
      <button class="btn small" data-action="reflect-open">Write a note</button>
      <button class="btn small ghost" data-action="reflect-skip">Not this week</button>
    </div>
  </section>`;
}

function magnetismBlock() {
  const m = magnetism(state.life);
  const core = m.layers.filter((g) => !g.layer.source);
  const sources = m.layers.filter((g) => g.layer.source);
  const group = (g) => `<section class="fw-group" aria-label="${esc(g.layer.title)}">
      <h3>${esc(g.layer.title)}</h3>
      <ul class="fw-list">${g.items.map(pieceItem).join('')}</ul>
    </section>`;
  const empty = !core.length && !sources.length && !m.open.length && !m.retired.length;
  return `<section class="block" aria-labelledby="h-fw">
      <div class="block-head">
        <h2 id="h-fw">Pieces</h2>
        <span class="block-actions">
          ${activePieces(state.life).some((r) => statusOf(r) !== 'open') ? '<button class="btn small" data-action="fw-fit">Does this fit?</button>' : ''}
          <button class="btn small ghost" data-action="fw-import">Import pieces</button>
          <button class="btn primary small" data-action="fw-add">${icon('plus')}Add a piece</button>
        </span>
        <input type="file" id="fw-file" accept=".json,application/json" hidden data-change="fw-import-file">
      </div>
      <p class="hint">Your root, theology, center, principles and practices, each resting on the one above, with the isms and perspectives behind them. Your plans are built from these.</p>
      ${empty ? '<div class="empty"><p>No pieces yet. Work them out with Claude, then add them here.</p></div>' : ''}
      ${weeklyLine(todayKey())}
      ${driftNotes(todayKey())}
      ${core.map(group).join('')}
      ${m.open.length ? `<section class="fw-group" aria-label="Open questions">
        <h3>Open questions</h3>
        <ul class="fw-list">${m.open.map((f) => `<li class="fw-item">
          <div class="fw-body"><h4>${esc(f.name)}</h4>
            ${f.meaning ? `<div class="life-text">${paras(f.meaning)}</div>` : ''}
            <p class="hint">${esc(layerOf(f).title)}</p>
            ${notesBlock(f)}</div>
          <button class="btn small ghost" data-action="fw-edit" data-id="${esc(f.id)}" aria-label="${esc(`Edit ${f.name}`)}">Edit</button>
        </li>`).join('')}</ul>
      </section>` : ''}
      ${sources.length ? `<section class="fw-sources" aria-label="Sources"><h3 class="fw-sources-head">Sources</h3>${sources.map(group).join('')}</section>` : ''}
      ${m.retired.length ? `<details class="plan-finished"><summary>Taken out (${m.retired.length})</summary>
        <ul class="plan-links">${m.retired.map((f) => `<li><span>${esc(f.name)} <span class="hint">${esc(layerOf(f).one)}, ${esc(shortDate(f.retiredAt))}${f.retiredReason ? `: ${esc(f.retiredReason)}` : ''}</span></span>
          <span class="hint"><button class="btn small ghost" data-action="fw-restore" data-id="${esc(f.id)}">Bring back</button></span></li>`).join('')}</ul>
      </details>` : ''}
    </section>`;
}

export function render(ctx) {
  const about = aboutBySection(state.life);
  return `<section class="page page-life">
    <header class="page-head">
      <div>
        <h1>Magnetism</h1>
        <p class="lede">How Bearings guides you: where you stand, what you stand for, and the plans built from them.</p>
      </div>
    </header>

    <section class="block" aria-labelledby="h-about">
      <h2 id="h-about">About me</h2>
      <p class="hint">Where things stand. Update it when life changes.</p>
      <div class="life-grid">${ABOUT.map((a) => aboutCard(a, about.get(a.key), ctx.today)).join('')}</div>
    </section>

    ${magnetismBlock()}

    ${plansBlock(ctx)}
  </section>`;
}

/* ---------- Plans ---------- */

const fwName = (id) => {
  const f = state.life.find((r) => r.id === id && !r.deleted && r.kind === 'framework');
  return f ? (statusOf(f) === 'retired' ? `${f.name} (taken out)` : f.name) : null;
};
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
      <button class="btn small ghost" data-action="lifeplan-edit" data-id="${esc(p.id)}" aria-label="${esc(`Edit ${p.title}`)}">Edit</button>
    </header>
    ${p.done ? `<div class="plan-done"><span class="label">Done looks like</span><div class="life-text">${paras(p.done)}</div></div>` : ''}
    ${parent ? `<p class="plan-meta"><span class="label">Serves</span> ${esc(parent)}</p>` : ''}
    <p class="plan-meta">${fws.length ? `<span class="label">From</span> ${fws.map(esc).join(' · ')}` : '<span class="plan-warn">Not built on a Magnetism piece yet</span>'}</p>
    ${linkedList(p, today.slice(0, 7))}
    ${changed.length ? `<div class="plan-review" role="group" aria-label="${esc(`Check it still fits: ${p.title}`)}">
      <span>${changed.every((f) => statusOf(f) === 'retired') ? 'You took out' : 'You changed'} ${esc(changed.map((f) => f.name).join(' and '))}. Does this plan still fit?</span>
      <button class="btn small" data-action="plan-fits" data-id="${esc(p.id)}">Still fits</button>
      <button class="btn small ghost" data-action="lifeplan-edit" data-id="${esc(p.id)}">Edit it</button>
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
  if (gaps.noFramework.length) notes.push(`${gaps.noFramework.length} plan${gaps.noFramework.length === 1 ? ' isn\'t' : 's aren\'t'} built on a Magnetism piece yet.`);
  if (gaps.recheck.length) notes.push(`${gaps.recheck.length} plan${gaps.recheck.length === 1 ? ' is' : 's are'} built on a piece you changed: check ${gaps.recheck.length === 1 ? 'it still fits' : 'each still fits'}.`);
  if (gaps.unused.length && activePlans(state.life).length) notes.push(`No plan uses ${gaps.unused.map((f) => f.name).join(', ')} yet.`);
  return `<section class="block" aria-labelledby="h-plans">
    <div class="block-head">
      <h2 id="h-plans">Plans</h2>
      <button class="btn primary small" data-action="lifeplan-add">${icon('plus')}Add a plan</button>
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
        <span class="hint">${p.status === 'done' ? 'Done' : 'Dropped'} <button class="btn small ghost" data-action="lifeplan-edit" data-id="${esc(p.id)}">Edit</button></span></li>`).join('')}</ul>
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

/* ---------- Magnetism pieces ---------- */

onAction('fw-add', () => pieceDialog(null));
onAction('fw-edit', (el) => {
  const f = findLife(el.dataset.id);
  if (f) pieceDialog(f);
});

const plainPick = (name, title, hint, list, chosen) => `<details class="field fw-pick" ${chosen.length ? 'open' : ''}>
      <summary><span class="label">${title}</span> <span class="hint" data-count="${name}">${chosen.length ? `${chosen.length} chosen` : ''}</span></summary>
      <p class="hint">${hint}</p>
      ${list.length ? `<div class="check-list">${list.map((x) => `<label class="opt"><input type="checkbox" name="${name}" value="${esc(x.id)}" ${chosen.includes(x.id) ? 'checked' : ''}><span>${esc(x.name)}</span></label>`).join('')}</div>` : '<p class="hint">Nothing to pick yet.</p>'}
    </details>`;
const radios = (name, list, chosen) => `<div class="day-chips">${list.map((x) => `<label class="day-chip fw-chip"><input type="radio" name="${name}" value="${x.key}" ${x.key === chosen ? 'checked' : ''}><span>${esc(x.one || x.title)}</span></label>`).join('')}</div>`;
const pickList = (name, list, chosen) => `<div class="check-list">${list.map((r) => `<label class="opt"><input type="checkbox" name="${name}" value="${esc(r.id)}" ${chosen.includes(r.id) ? 'checked' : ''}><span>${esc(r.name)} <span class="hint">${esc(layerOf(r).one)}</span></span></label>`).join('')}</div>`;

function pieceDialog(f) {
  const layer = layerOf(f || { layer: 'principles' }).key;
  const status = f ? statusOf(f) : 'trying';
  const others = activePieces(state.life).filter((r) => r.id !== f?.id);
  const core = others.filter((r) => !layerOf(r).source);
  const sources = others.filter((r) => layerOf(r).source);
  const l = f ? linksOf(state.life, f.id) : { conflicts: [] };
  const conflictIds = l.conflicts.map((r) => r.id);
  const linkBlock = (name, title, hint, list, chosen, extra = '') => `<details class="field fw-pick" ${extra} ${chosen.length ? 'open' : ''}>
      <summary><span class="label">${title}</span> <span class="hint" data-count="${name}">${chosen.length ? `${chosen.length} chosen` : ''}</span></summary>
      <p class="hint">${hint}</p>
      ${list.length ? pickList(name, list, chosen) : '<p class="hint">Nothing to pick yet.</p>'}
    </details>`;
  const d = openDialog(`<form class="editor life-editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${f ? 'Edit piece' : 'Add a piece'}</h2>${closeButton}</header>
    <div class="fw-step" data-step="edit">
      <fieldset class="field fw-types"><legend class="label">Layer</legend>
        ${radios('layer', LAYERS, layer)}
        <p class="hint fw-type-hint">${esc(layerByKey(layer).hint)}</p>
      </fieldset>
      ${status === 'retired' ? '' : `<fieldset class="field fw-types"><legend class="label">Status</legend>
        ${radios('status', STATUSES, status)}
        <p class="hint fw-status-hint">${esc(STATUSES.find((x) => x.key === status).hint)}</p>
      </fieldset>`}
      <label class="field"><span class="label">Name</span>
        <input name="name" class="title-input" value="${esc(f?.name || '')}" placeholder="Keep my word" maxlength="${LIMITS.name}" autocomplete="off" ${f ? '' : 'autofocus'}></label>
      <label class="field"><span class="label" data-role="meaning-label">${layerByKey(layer).source ? 'What it means to me, and my variation' : 'What it says'}</span>
        <textarea name="meaning" rows="3" maxlength="${LIMITS.meaning}">${esc(f?.meaning || '')}</textarea></label>
      <label class="field"><span class="label">Why I hold it <span class="opt-tag">optional</span></span>
        <textarea name="why" rows="3" maxlength="${LIMITS.why}" placeholder="The reasoning behind it">${esc(f?.why || '')}</textarea></label>
      <label class="field"><span class="label">How it shows up in my life <span class="opt-tag">optional</span></span>
        <textarea name="inLife" rows="2" maxlength="${LIMITS.inLife}">${esc(f?.inLife || '')}</textarea></label>
      ${linkBlock('restsOn', 'Rests on', 'The pieces this one depends on.', core, f?.restsOn || [])}
      ${linkBlock('sourceIds', 'Comes from', 'The isms and perspectives behind it.', sources, f?.sourceIds || [], `data-role="sources" ${layerByKey(layer).source ? 'hidden' : ''}`)}
      ${linkBlock('conflictsWith', 'Conflicts with', 'Pieces it pulls against. Marking it here shows on both.', others, conflictIds)}
      <div data-role="core-links" class="fw-step" ${layerByKey(layer).source ? 'hidden' : ''}>
        ${plainPick('routines', 'Lived out through', 'Routines that carry it out. Skipping them shows as drift.', routineChoices().map((t) => ({ id: t.id, name: t.title })), f ? routineChoices().filter((t) => (t.pieceIds || []).includes(f.id)).map((t) => t.id) : [])}
        ${plainPick('strainCats', 'Spending that strains it', 'Money categories that pull against it. Spending in them rising shows as drift.', spendCats().map((c) => ({ id: c.id, name: c.name })), f?.strainCats || [])}
      </div>
      ${f ? (() => {
        const on = plansOnFramework(state.life, f.id);
        return on.length ? `<div class="field"><span class="label">Plans built on this</span>
          <p class="hint">If you change it, these show under Needs a look so you can check each still fits.</p>
          <ul class="plan-links">${on.map((p) => `<li><span>${esc(p.title)}</span><span class="hint">${esc(periodLabel(p))}</span></li>`).join('')}</ul></div>` : '';
      })() : ''}
    </div>
    <div class="fw-step fw-confirm" data-step="confirm" hidden></div>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${f && status !== 'retired' ? '<button type="button" class="btn ghost" data-role="retire">Take it out</button>' : ''}
      ${f ? '<button type="button" class="btn ghost danger" data-role="delete">Delete</button>' : ''}
      <span class="spacer"></span>
      <button type="button" class="btn" data-role="back" hidden>Back</button>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary" data-role="go">Next</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const el = form.elements;
  const editStep = form.querySelector('[data-step="edit"]');
  const confirmStep = form.querySelector('[data-step="confirm"]');
  const go = form.querySelector('[data-role="go"]');
  const back = form.querySelector('[data-role="back"]');
  const checked = (name) => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map((x) => x.value);
  wireClose(d);
  form.addEventListener('change', (e) => {
    if (e.target.name === 'layer') {
      const lay = layerByKey(e.target.value);
      form.querySelector('.fw-type-hint').textContent = lay.hint;
      form.querySelector('[data-role="sources"]').hidden = !!lay.source;
      form.querySelector('[data-role="core-links"]').hidden = !!lay.source;
      form.querySelector('[data-role="meaning-label"]').textContent = lay.source ? 'What it means to me, and my variation' : 'What it says';
    }
    if (e.target.name === 'status') form.querySelector('.fw-status-hint').textContent = STATUSES.find((x) => x.key === e.target.value).hint;
    const count = form.querySelector(`[data-count="${e.target.name}"]`);
    if (count) { const n = checked(e.target.name).length; count.textContent = n ? `${n} chosen` : ''; }
  });
  const showStep = (confirming) => {
    editStep.hidden = confirming;
    confirmStep.hidden = !confirming;
    back.hidden = !confirming;
    go.textContent = confirming ? (f ? 'Save' : 'Add') : 'Next';
    form.querySelectorAll('[data-role="retire"], [data-role="delete"]').forEach((b) => { b.hidden = confirming; });
    showError(form, '');
  };
  back.addEventListener('click', () => showStep(false));
  let draft = null;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (confirmStep.hidden) {
      const lay = form.querySelector('input[name="layer"]:checked')?.value || layer;
      const next = {
        layer: lay,
        status: status === 'retired' ? 'retired' : (form.querySelector('input[name="status"]:checked')?.value || 'trying'),
        name: cleanName(el.name.value),
        meaning: cleanText(el.meaning.value, LIMITS.meaning),
        why: cleanText(el.why.value, LIMITS.why),
        inLife: cleanText(el.inLife.value, LIMITS.inLife),
      };
      const problem = frameworkError(next);
      if (problem) return showError(form, problem);
      const offered = new Set(others.map((r) => r.id));
      const conflictsWith = withHidden(checked('conflictsWith'), [...conflictIds, ...(f?.conflictsWith || [])], offered);
      Object.assign(next, cleanLinks(state.life, f?.id, {
        ...next, restsOn: withHidden(checked('restsOn'), f?.restsOn, offered), conflictsWith, sourceIds: withHidden(checked('sourceIds'), f?.sourceIds, offered),
      }));
      next.strainCats = layerByKey(next.layer).source ? [] : checked('strainCats').filter((id) => spendCats().some((c) => c.id === id));
      next.routineIds = layerByKey(next.layer).source ? [] : checked('routines');
      draft = next;
      const byId = new Map(livePieces(state.life).map((r) => [r.id, r]));
      const list = (ids) => ids.map((x) => byId.get(x)).filter(Boolean);
      const supports = f ? linksOf(state.life, f.id).supports : [];
      const changed = f && frameworkChanged(f, next);
      const plans = f ? plansOnFramework(state.life, f.id).length : 0;
      const row = (label, items, cls = '') => `<li class="${cls}"><span class="label">${label}</span> ${items.length ? names(items) : '<span class="hint">nothing</span>'}</li>`;
      confirmStep.innerHTML = `<p><b>${esc(next.name)}</b> <span class="hint">${esc(layerByKey(next.layer).one)}${next.status !== 'retired' ? `, ${esc(STATUSES.find((x) => x.key === next.status).title.toLowerCase())}` : ''}</span></p>
        <p class="hint">Check what it links to before it's saved.</p>
        <ul class="fw-confirm-list">
          ${row('Rests on', list(next.restsOn))}
          ${layerByKey(next.layer).source ? '' : row('Comes from', list(next.sourceIds))}
          ${row('Conflicts with', list(next.conflictsWith), next.conflictsWith.length ? 'fw-conflict' : '')}
          ${f ? row('Supports', supports) : ''}
          ${layerByKey(next.layer).source ? '' : `<li><span class="label">Lived out through</span> ${next.routineIds.length ? routineChoices().filter((t) => next.routineIds.includes(t.id)).map((t) => esc(t.title)).join(', ') : '<span class="hint">nothing</span>'}</li>
          <li><span class="label">Strained by</span> ${next.strainCats.length ? spendCats().filter((c) => next.strainCats.includes(c.id)).map((c) => esc(c.name)).join(', ') : '<span class="hint">nothing</span>'}</li>`}
        </ul>
        ${changed && plans ? `<p class="hint">${plans === 1 ? '1 plan is' : `${plans} plans are`} built on it and will show under Needs a look.</p>` : ''}`;
      return showStep(true);
    }
    const { routineIds, ...next } = draft;
    // A conflict unmarked here may have been marked on the other piece: clear it there too.
    const unmarked = f ? linksOf(state.life, f.id).conflicts.filter((r) => !next.conflictsWith.includes(r.id) && (r.conflictsWith || []).includes(f.id)) : [];
    const changed = f && frameworkChanged(f, next);
    const toCheck = changed ? plansOnFramework(state.life, f.id).length : 0;
    await withUndo(async () => {
      for (const r of unmarked) await save('life', { ...r, conflictsWith: (r.conflictsWith || []).filter((x) => x !== f.id) }, { quiet: true });
      const { type, ...base } = f || { kind: 'framework' };
      const rec = await save('life', { ...base, ...next, ...(changed ? { changedAt: Date.now() } : {}) }, { quiet: true });
      // Routines: every open copy of a chosen title carries the piece; the rest don't.
      const titles = new Set(routineChoices().filter((t) => routineIds.includes(t.id)).map((t) => t.title));
      const open = state.tasks.filter((t) => !t.deleted && !t.doneAt && ruleOf(t));
      const moved = open.filter((t) => titles.has(t.title) !== (t.pieceIds || []).includes(rec.id))
        .map((t) => ({ ...t, pieceIds: titles.has(t.title) ? [...(t.pieceIds || []), rec.id] : (t.pieceIds || []).filter((x) => x !== rec.id) }));
      if (moved.length) await saveMany('tasks', moved);
      else await save('life', rec);
      closeDialog();
      if (!f) return `Added ${next.name}`;
      return toCheck ? `Saved ${next.name}. ${toCheck === 1 ? '1 plan' : `${toCheck} plans`} built on it to check, under My plans` : `Saved ${next.name}`;
    });
  });
  form.querySelector('[data-role="retire"]')?.addEventListener('click', () => retireDialog(f));
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async () => {
      await save('life', { ...f, deleted: true });
      closeDialog();
      return `Deleted ${f.name}`;
    });
  });
}

// Taking a piece out keeps it, with why and when, so you can see how your magnetism changed.
function retireDialog(f) {
  const d = openDialog(`<form class="editor life-editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">Take out ${esc(f.name)}</h2>${closeButton}</header>
    <p class="hint">It moves to Taken out with the reason and date. You can bring it back.</p>
    <fieldset class="field"><legend class="label">Why</legend>
      ${RETIRE_REASONS.map((r, i) => `<label class="opt"><input type="radio" name="reason" value="${r.key}" ${i === 0 ? 'checked' : ''}><span>${esc(r.title)}</span></label>`).join('')}
    </fieldset>
    <label class="field"><span class="label">In a line <span class="opt-tag">optional</span></span>
      <input name="note" maxlength="${LIMITS.reason}" placeholder="What it conflicted with, or what was missing" autocomplete="off"></label>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">Take it out</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  wireClose(d);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = form.querySelector('input[name="reason"]:checked')?.value || 'other';
    const note = cleanName(form.elements.note.value).slice(0, LIMITS.reason);
    const title = RETIRE_REASONS.find((r) => r.key === key).title;
    const reason = key === 'other' ? (note || title) : (note ? `${title}: ${note}` : title);
    const n = plansOnFramework(state.life, f.id).length;
    await withUndo(async () => {
      await save('life', { ...f, status: 'retired', retiredFrom: statusOf(f), retiredReason: reason, retiredAt: Date.now(), changedAt: Date.now() });
      closeDialog();
      return n ? `Took out ${f.name}. ${n === 1 ? '1 plan' : `${n} plans`} built on it to check` : `Took out ${f.name}`;
    });
  });
}

onAction('fw-restore', async (el) => {
  const f = findLife(el.dataset.id);
  if (!f) return;
  const { retiredReason, retiredAt, retiredFrom, ...rest } = f;
  await withUndo(async () => {
    await save('life', { ...rest, status: retiredFrom || 'trying', changedAt: Date.now() });
    return `Brought back ${f.name}`;
  });
});

/* ---------- Importing pieces ---------- */

onAction('fw-import', () => {
  const input = document.getElementById('fw-file');
  if (!input) return;
  input.value = '';
  input.click();
});

onAction('change:fw-import-file', async (input) => {
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > IMPORT_MAX) return toast('That file is too big to be a Magnetism file.');
  let text;
  try {
    text = await readFile(file);
  } catch (err) {
    return toast(errorText(err));
  }
  const read = readPiecesImport(text);
  if (read.error) return toast(read.error);
  importDialog(planPiecesImport(state.life, read.data, uid));
});

function importDialog(plan) {
  const pieces = [...plan.add.map((r) => ({ r, isNew: true })), ...plan.update.map((r) => ({ r, isNew: false }))];
  const byLayer = LAYERS.map((l) => ({ l, items: pieces.filter((x) => x.r.layer === l.key) })).filter((g) => g.items.length);
  const changed = plan.update.filter((r) => r.changedAt && plansOnFramework(state.life, r.id).length);
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const tag = (x) => {
    const st = statusOf(x.r);
    const bits = [x.isNew ? 'new' : 'updates yours', st === 'trying' ? 'trying out' : st === 'open' ? 'open question' : st === 'retired' ? 'taken out' : ''].filter(Boolean);
    return `<span class="hint">${esc(bits.join(', '))}</span>`;
  };
  const d = openDialog(`<form class="editor life-editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">Import pieces</h2>${closeButton}</header>
    ${plan.problems.length ? `<div class="plan-notes fw-drift" role="alert"><b>This file can't be imported yet</b><ul>${plan.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>`
      : `<p>${esc([count(plan.add.length, 'new piece', 'new pieces'), plan.update.length ? `${count(plan.update.length, 'update', 'updates')} to pieces you have (matched by name)` : '', plan.tests.length ? count(plan.tests.length, 'test case', 'test cases') : ''].filter(Boolean).join(', '))}.</p>
      ${plan.skippedTests ? `<p class="hint">${count(plan.skippedTests, 'test case is', 'test cases are')} already here and will be skipped.</p>` : ''}
      ${changed.length ? `<p class="hint">${count(changed.length, 'changed piece has', 'changed pieces have')} plans built on ${changed.length === 1 ? 'it' : 'them'}. Those plans will show under Needs a look.</p>` : ''}
      <div class="fit-list">${byLayer.map((g) => `<div class="fit-group"><h3>${esc(g.l.title)}</h3>${g.items.map((x) => `<div class="fit-row"><span class="fit-name">${esc(x.r.name)} ${tag(x)}</span></div>`).join('')}</div>`).join('')}</div>
      ${plan.warnings.length ? `<details class="fw-tests"><summary>${count(plan.warnings.length, 'thing', 'things')} left out</summary><ul>${plan.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}`}
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      ${plan.problems.length ? '' : '<button type="submit" class="btn primary">Import</button>'}
    </footer>
  </form>`);
  const form = d.querySelector('form');
  wireClose(d);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (plan.problems.length) return;
    const all = [...plan.add, ...plan.update, ...plan.tests];
    if (!all.length) return closeDialog();
    await withUndo(async () => {
      await saveMany('life', all);
      closeDialog();
      return `Imported ${count(plan.add.length + plan.update.length, 'piece', 'pieces')}${plan.tests.length ? ` and ${count(plan.tests.length, 'test case', 'test cases')}` : ''}`;
    });
  });
}

/* ---------- The weekly question ---------- */

onAction('reflect-open', () => {
  const q = weeklyQuestion(state.life, todayKey());
  if (q) reflectDialog(q.piece, q.week, q.done && !q.done.skipped ? q.done : null, q.done?.skipped ? q.done : null);
});
onAction('reflect-edit', (el) => {
  const r = state.life.find((x) => x.id === el.dataset.id && !x.deleted && x.kind === 'reflection');
  const piece = r && findLife(r.pieceId);
  if (piece) reflectDialog(piece, r.week, r, null);
});
onAction('reflect-skip', async () => {
  const q = weeklyQuestion(state.life, todayKey());
  if (!q || q.done) return;
  await withUndo(async () => {
    await save('life', { kind: 'reflection', week: q.week, pieceId: q.piece.id, note: '', skipped: true });
    return 'Skipped this week\'s question';
  });
});

function reflectDialog(piece, week, rec, skippedRec) {
  const past = notesFor(state.life, piece.id).filter((r) => r.id !== rec?.id);
  const d = openDialog(`<form class="editor life-editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${esc(piece.name)}</h2>${closeButton}</header>
    <p class="hint">Week of ${esc(fmtShortDate(week))}. ${esc(layerOf(piece).title)}, open question.</p>
    ${piece.meaning ? `<div class="life-text">${paras(piece.meaning)}</div>` : ''}
    <label class="field"><span class="label">Where your thinking is now</span>
      <textarea name="note" rows="6" maxlength="${LIMITS.reflection}" autofocus>${esc(rec?.note || '')}</textarea></label>
    ${past.length ? `<details class="fw-tests"><summary>Earlier notes (${past.length})</summary>
      <ul class="fw-test-list">${past.map((r) => `<li class="fw-test"><div class="fw-test-body"><span class="fw-verdict">Week of ${esc(fmtShortDate(r.week))}</span><div class="life-text">${paras(r.note)}</div></div></li>`).join('')}</ul></details>` : ''}
    <p class="hint">If it's settled, edit the piece and change it from an open question.</p>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${rec ? '<button type="button" class="btn ghost danger" data-role="delete">Delete</button>' : ''}
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">Save</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  wireClose(d);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const note = cleanNote(form.elements.note.value);
    if (!note) return showError(form, 'Write a line, or use Not this week.');
    await withUndo(async () => {
      await save('life', { ...(rec || skippedRec || { kind: 'reflection', week, pieceId: piece.id }), note, skipped: false });
      closeDialog();
      return 'Saved your note';
    });
  });
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async () => {
      await save('life', { ...rec, deleted: true });
      closeDialog();
      return 'Deleted the note';
    });
  });
}

/* ---------- Test cases and "Does this fit?" ---------- */

onAction('fw-fit', () => fitDialog({}));
onAction('fw-test-add', (el) => {
  const f = findLife(el.dataset.id);
  if (f) fitDialog({ piece: f });
});
onAction('fw-test-edit', (el) => {
  const t = state.life.find((r) => r.id === el.dataset.id && !r.deleted && r.kind === 'test');
  if (t) fitDialog({ test: t });
});

// One dialog for three ways in: "Does this fit?" (weigh a choice, save it if you like), adding
// a test case from a piece (that piece marked to start), and editing a saved case.
function fitDialog({ test = null, piece = null }) {
  const asking = !test && !piece;
  const start = test ? cleanMarks(state.life, test.marks) : {};
  // Pieces to weigh against: those in play and not open questions, plus any already marked.
  const pieces = livePieces(state.life).filter((r) => (statusOf(r) !== 'retired' && statusOf(r) !== 'open') || start[r.id] || r.id === piece?.id);
  const byLayer = LAYERS.map((l) => ({ l, items: pieces.filter((r) => layerOf(r).key === l.key) })).filter((g) => g.items.length);
  const markRow = (r) => {
    const v = start[r.id] || '';
    const name = `m_${r.id}`;
    return `<div class="fit-row" role="radiogroup" aria-label="${esc(r.name)}">
      <span class="fit-name">${esc(r.name)}${statusOf(r) === 'trying' ? ' <span class="hint">trying out</span>' : ''}</span>
      <span class="fit-marks">
        <label class="fit-mark"><input type="radio" name="${esc(name)}" value="" ${v ? '' : 'checked'}><span>Doesn't touch it</span></label>
        ${VERDICTS.map((x) => `<label class="fit-mark is-${x.key}"><input type="radio" name="${esc(name)}" value="${x.key}" ${v === x.key ? 'checked' : ''}><span>${x.title}</span></label>`).join('')}
      </span>
    </div>`;
  };
  const title = test ? 'Test case' : piece ? `Test ${piece.name}` : 'Does this fit?';
  const d = openDialog(`<form class="editor life-editor fit-editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${esc(title)}</h2>${closeButton}</header>
    <label class="field"><span class="label">${asking ? 'The choice you\'re weighing' : 'The situation or choice'}</span>
      <textarea name="situation" rows="3" maxlength="${LIMITS.situation}" placeholder="${asking ? 'Take the job that pays more but has longer hours' : 'A friend asks for my honest opinion'}" ${test ? '' : 'autofocus'}>${esc(test?.situation || '')}</textarea></label>
    <div class="field"><span class="label">Which pieces it fits or strains</span>
      <p class="hint">Mark only the pieces it touches.</p>
      <div class="fit-list">${byLayer.map((g) => `<div class="fit-group"><h3>${esc(g.l.title)}</h3>${g.items.map(markRow).join('')}</div>`).join('')}</div>
    </div>
    <div class="fit-summary" aria-live="polite"></div>
    <label class="field"><span class="label">${asking ? 'What I decided' : 'How it answered'} <span class="opt-tag">optional</span></span>
      <textarea name="decision" rows="2" maxlength="${LIMITS.decision}">${esc(test?.decision || '')}</textarea></label>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${test ? '<button type="button" class="btn ghost danger" data-role="delete">Delete</button>' : ''}
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">${asking ? 'Done' : 'Cancel'}</button>
      <button type="submit" class="btn primary">${asking ? 'Save as a test case' : test ? 'Save' : 'Add'}</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  wireClose(d);
  if (piece) {
    const r = form.querySelector(`input[name="${CSS.escape(`m_${piece.id}`)}"][value="fits"]`);
    if (r) r.checked = true;
  }
  const marks = () => Object.fromEntries([...form.querySelectorAll('.fit-row input:checked')].filter((i) => i.value).map((i) => [i.name.slice(2), i.value]));
  const summary = form.querySelector('.fit-summary');
  const draw = () => {
    const sum = fitSummary(state.life, marks());
    if (!sum.fits.length && !sum.strains.length) { summary.innerHTML = ''; return; }
    summary.innerHTML = `${sum.fits.length ? `<p><span class="label">Fits</span> ${names(sum.fits)}</p>` : ''}
      ${sum.strains.length ? `<p class="fw-strained"><span class="label">Strains</span> ${names(sum.strains)}</p>` : ''}
      ${sum.conflicts.length ? `<p class="hint">${sum.conflicts.map(([a, b]) => `${esc(a.name)} and ${esc(b.name)} already conflict, so this may be a real trade-off between them.`).join(' ')}</p>` : ''}
      ${!sum.strains.length ? '<p class="hint">Nothing it touches pulls against it.</p>'
        : sum.strains.some((r) => statusOf(r) === 'adopted') ? '<p class="hint">It strains something you hold. If you go ahead anyway, saving it as a test case shows where a piece may need another look.</p>'
        : '<p class="hint">It only strains pieces you\'re still trying out.</p>'}`;
  };
  form.addEventListener('change', draw);
  draw();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const next = {
      situation: cleanText(form.elements.situation.value, LIMITS.situation),
      decision: cleanText(form.elements.decision.value, LIMITS.decision),
      marks: cleanMarks(state.life, marks()),
    };
    const problem = testError(next);
    if (problem) return showError(form, problem);
    const n = Object.keys(next.marks).length;
    await withUndo(async () => {
      await save('life', { ...(test || { kind: 'test' }), ...next });
      closeDialog();
      return test ? 'Saved the test case' : `Saved a test case on ${n === 1 ? '1 piece' : `${n} pieces`}`;
    });
  });
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async () => {
      await save('life', { ...test, deleted: true });
      closeDialog();
      return 'Deleted the test case';
    });
  });
}

/* ---------- Adding and editing a plan ---------- */

onAction('lifeplan-add', () => planDialog(null));
onAction('lifeplan-edit', (el) => {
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
  const fws = activePieces(state.life).filter((r) => statusOf(r) !== 'open' || (p?.frameworkIds || []).includes(r.id));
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
    const active = activePlans(state.life).filter((x) => x.horizon === up && x.id !== p?.id);
    // A finished plan it served stays picked, so saving doesn't quietly drop the link.
    const was = chosen && !active.some((x) => x.id === chosen) ? livePlans(state.life).find((x) => x.id === chosen && x.horizon === up) : null;
    const list = was ? [was, ...active] : active;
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
      ${fws.length ? `<div class="check-list">${fws.map((f) => check('fw', f.id, f.name, (p?.frameworkIds || []).includes(f.id), layerOf(f).one)).join('')}</div>`
        : '<p class="hint">No Magnetism pieces yet. Add them above the plans.</p>'}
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
      frameworkIds: withHidden([...form.querySelectorAll('input[name="fw"]:checked')].map((x) => x.value), p?.frameworkIds, new Set(fws.map((x) => x.id))),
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
