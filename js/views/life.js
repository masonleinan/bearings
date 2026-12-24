// Magnetism: how Bearings guides you. About me (where you are now), and the pieces (what you believe).
// Practices are pieces too, but they're listed with your plans on Tasks & Planning (tree.js), which is
// where the weekly question, drift and the plans themselves are.

import { state, save, saveMany, stableId, uid, onTopOf } from '../store.js';
import {
  ABOUT, LAYERS, STATUSES, RETIRE_REASONS, LIMITS, aboutSection, aboutBySection, magnetism, linksOf, cleanLinks, withHidden, livePieces, activePieces,
  layerOf, layerByKey, statusOf, frameworkError, cleanText, cleanName, updatedWord,
  VERDICTS, cleanMarks, testsFor, fitSummary, testError,
  plansOnFramework, frameworkChanged, isPractice, pieceHome,
} from '../life.js';
import { ruleOf } from '../repeat.js';
import { weeklyQuestion, notesFor, cleanNote, readPiecesImport, planPiecesImport, IMPORT_MAX } from '../magnetism.js';
import { moneyCategories } from '../budget.js';
import { todayKey, fmtShortDate } from '../dates.js';
import { esc, onAction, openDialog, closeDialog, readFile, toast, errorText } from '../ui.js';
import { icon } from '../icons.js';
import { withUndo } from '../undo.js';
import { origins, travel } from '../jump.js';
import { bringBack } from '../aside.js';
import { closeButton, wireClose, showError, wireDelete } from './money-bits.js';

const findLife = (id) => state.life.find((r) => r.id === id && !r.deleted) || null;
// A long name in a message, cut short so the rest of it can be read on a phone.
const short = (name) => (name.length > 60 ? `${name.slice(0, 57).trimEnd()}...` : name);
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
  const practice = isPractice(f); // what it rests on and comes from are links there
  const routines = linkedRoutines(f.id);
  const cats = strainCatNames(f);
  const bits = [
    !practice && l.restsOn.length ? `Rests on ${names(l.restsOn)}` : '',
    routines.length ? `Lived out through ${routines.map(esc).join(', ')}` : '',
    cats.length ? `Strained by spending on ${cats.map(esc).join(', ')}` : '',
    !practice && l.sources.length ? `Comes from ${names(l.sources)}` : '',
    l.supports.length ? `Supports ${names(l.supports)}` : '',
    source && l.feeds.length ? `Behind ${names(l.feeds)}` : '',
  ].filter(Boolean);
  const status = statusOf(f);
  return `<li class="fw-item">
    <div class="fw-body">
      <h4 id="p-${esc(f.id)}" tabindex="-1">${esc(f.name)}${status !== 'adopted' ? ` <span class="fw-status is-${status}">${esc(statusTitle(f))}</span>` : ''}</h4>
      ${f.meaning ? `<div class="life-text">${paras(f.meaning)}</div>` : ''}
      ${f.why ? `<div class="fw-life"><span class="label">Why I hold it</span><div class="life-text">${paras(f.why)}</div></div>` : ''}
      ${f.inLife ? `<div class="fw-life"><span class="label">How it shows up</span><div class="life-text">${paras(f.inLife)}</div></div>` : ''}
      ${practice ? origins('piece', f) : ''}
      ${bits.length ? `<p class="fw-links">${bits.join(' · ')}</p>` : ''}
      ${l.conflicts.length ? `<p class="fw-conflict">Conflicts with ${names(l.conflicts)}</p>` : ''}
      ${notesBlock(f)}
      ${testsBlock(f)}
    </div>
    <button class="btn small ghost" id="e-${esc(f.id)}" data-action="fw-edit" data-id="${esc(f.id)}" aria-label="${esc(`Edit ${f.name}`)}">Edit</button>
  </li>`;
}

// Pieces taken out, with when and why.
const takenOut = (list) => (list.length ? `<details class="plan-finished"><summary>Taken out (${list.length})</summary>
        <ul class="plan-links">${list.map((f) => `<li><span id="p-${esc(f.id)}" tabindex="-1">${esc(f.name)} <span class="hint">${esc(layerOf(f).one)}, ${esc(shortDate(f.retiredAt))}${f.retiredReason ? `: ${esc(f.retiredReason)}` : ''}</span></span>
          <span class="hint"><button class="btn small ghost" data-action="fw-restore" data-id="${esc(f.id)}">Bring back</button></span></li>`).join('')}</ul>
      </details>` : '');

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
  const core = m.layers.filter((g) => !g.layer.source && g.layer.key !== 'practices');
  const sources = m.layers.filter((g) => g.layer.source);
  const group = (g) => `<section class="fw-group" aria-label="${esc(g.layer.title)}">
      <h3>${esc(g.layer.title)}</h3>
      <ul class="fw-list">${g.items.map(pieceItem).join('')}</ul>
    </section>`;
  const retired = m.retired.filter((r) => !isPractice(r));
  const empty = !core.length && !sources.length && !m.open.length && !retired.length;
  const practices = livePieces(state.life).some(isPractice);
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
      <p class="hint">What you believe: your root, theology, center and principles, each resting on the one above, with the isms and perspectives behind them. The practices and plans that come from these are on Tasks &amp; Planning.</p>
      ${empty ? `<div class="empty"><p>${practices ? 'No beliefs yet.' : 'No pieces yet.'} Work them out with Claude, then add them here.${practices ? ' Your practices are on Tasks &amp; Planning.' : ''}</p></div>` : ''}
      ${core.map(group).join('')}
      ${m.open.length ? `<section class="fw-group" aria-label="Open questions">
        <h3>Open questions</h3>
        <ul class="fw-list">${m.open.map((f) => `<li class="fw-item">
          <div class="fw-body"><h4 id="p-${esc(f.id)}" tabindex="-1">${esc(f.name)}</h4>
            ${f.meaning ? `<div class="life-text">${paras(f.meaning)}</div>` : ''}
            <p class="hint">${esc(layerOf(f).title)}</p>
            ${notesBlock(f)}</div>
          <button class="btn small ghost" id="e-${esc(f.id)}" data-action="fw-edit" data-id="${esc(f.id)}" aria-label="${esc(`Edit ${f.name}`)}">Edit</button>
        </li>`).join('')}</ul>
      </section>` : ''}
      ${sources.length ? `<section class="fw-sources" aria-label="Sources"><h3 class="fw-sources-head">Sources</h3>${sources.map(group).join('')}</section>` : ''}
      ${takenOut(retired)}
    </section>`;
}

// The practices, for Tasks & Planning: what you do day to day, each with the beliefs it comes from. Shown
// before there are any too, since Magnetism says they're here.
export function practicesBlock() {
  const m = magnetism(state.life);
  const held = m.layers.find((g) => g.layer.key === 'practices')?.items || [];
  const retired = m.retired.filter(isPractice);
  return `<section class="block" aria-labelledby="h-practices">
    <div class="block-head">
      <h2 id="h-practices">Practices${held.length ? ` <span class="count">${held.length}</span>` : ''}</h2>
      <span class="block-actions"><button type="button" class="btn" data-action="fw-add" data-value="practices">${icon('plus')}Add a practice</button></span>
    </div>
    <p class="hint">What you do day to day to live out what you believe.</p>
    ${held.length ? `<ul class="fw-list">${held.map(pieceItem).join('')}</ul>` : ''}
    ${takenOut(retired)}
  </section>`;
}

export function render(ctx) {
  const about = aboutBySection(state.life);
  return `<section class="page page-life">
    <header class="page-head">
      <div>
        <h1>Magnetism</h1>
        <p class="lede">How Bearings guides you: where you are now, and what you believe.</p>
      </div>
    </header>

    <section class="block" aria-labelledby="h-about">
      <h2 id="h-about">About me</h2>
      <p class="hint">Where things stand. Update it when life changes.</p>
      <div class="life-grid">${ABOUT.map((a) => aboutCard(a, about.get(a.key), ctx.today)).join('')}</div>
    </section>

    ${magnetismBlock()}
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
    await withUndo(async (close) => {
      const base = rec || { id: await stableId('about', a.key) };
      if (rec && !text) await save('life', onTopOf('life', rec, { ...rec, deleted: true }));
      else await save('life', onTopOf('life', base, { ...base, kind: 'about', section: a.key, text, deleted: false }));
      close();
      return `${a.title}: ${text ? 'saved' : 'cleared'}`;
    });
  });
});

/* ---------- Magnetism pieces ---------- */

onAction('fw-add', (el) => pieceDialog(null, el.dataset.value));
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

// What to say once a piece is saved, and the button that leads on: to its plans when it changed under
// them, or to the piece itself when it's listed on the other screen.
function savedPiece(message, rec, toCheck = 0) {
  const said = message.endsWith('...') ? message : `${message}.`; // a long name was cut short
  if (toCheck) return { message: `${said} ${toCheck === 1 ? '1 plan' : `${toCheck} plans`} built on it to check`, go: checkPlans({ kind: 'piece', id: rec.id }, `#e-${CSS.escape(rec.id)}`) };
  const home = pieceHome(rec);
  if (location.hash === `#${home}`) return message;
  return { message: `${said} It's on ${home === 'plans' ? 'Tasks & Planning, under Practices' : 'Magnetism'}`, go: { label: 'Show', run: () => travel({ page: home, el: `p-${rec.id}` }, { kind: 'page', id: location.hash.slice(1) }) } };
}
const checkPlans = (from, link) => ({ label: 'Check', run: () => travel({ page: 'plans', needs: true, el: 'tree-look-s' }, from, link) });

function pieceDialog(f, startIn = 'principles') {
  if (f && bringBack('piece', f, () => pieceDialog(f))) return;
  const layer = layerOf(f || { layer: startIn }).key;
  const what = layer === 'practices' ? 'practice' : 'piece';
  const status = f ? statusOf(f) : 'trying';
  const others = activePieces(state.life).filter((r) => r.id !== f?.id);
  const core = others.filter((r) => !layerOf(r).source);
  const sources = others.filter((r) => layerOf(r).source);
  const l = f ? linksOf(state.life, f.id) : { conflicts: [] };
  const conflictIds = l.conflicts.map((r) => r.id);
  const routineIdsWas = f ? routineChoices().filter((t) => (t.pieceIds || []).includes(f.id)).map((t) => t.id) : [];
  const linkBlock = (name, title, hint, list, chosen, extra = '') => `<details class="field fw-pick" ${extra} ${chosen.length ? 'open' : ''}>
      <summary><span class="label">${title}</span> <span class="hint" data-count="${name}">${chosen.length ? `${chosen.length} chosen` : ''}</span></summary>
      <p class="hint">${hint}</p>
      ${list.length ? pickList(name, list, chosen) : '<p class="hint">Nothing to pick yet.</p>'}
    </details>`;
  const d = openDialog(`<form class="editor life-editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${f ? `Edit ${what}` : `Add a ${what}`}</h2>${closeButton}</header>
    <div class="fw-step" data-step="edit">
      ${f && isPractice(f) ? origins('piece', f) : ''}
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
        ${plainPick('routines', 'Lived out through', 'Routines that carry it out. Skipping them shows as drift.', routineChoices().map((t) => ({ id: t.id, name: t.title })), routineIdsWas)}
        ${plainPick('strainCats', 'Spending that strains it', 'Money categories that pull against it. Spending in them rising shows as drift.', spendCats().map((c) => ({ id: c.id, name: c.name })), f?.strainCats || [])}
      </div>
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
      // A conflict marked on the other piece since this was opened has no tick here to take off: it stays.
      const since = f ? linksOf(state.life, f.id).conflicts.map((r) => r.id).filter((x) => !conflictIds.includes(x)) : [];
      const conflictsWith = [...since, ...withHidden(checked('conflictsWith'), [...conflictIds, ...(f?.conflictsWith || [])], offered)];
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
        ${changed && plans ? `<p class="hint">${plans === 1 ? '1 plan is' : `${plans} plans are`} built on it, to check under What needs you on Tasks &amp; Planning.</p>` : ''}`;
      return showStep(true);
    }
    const { routineIds, ...next } = draft;
    // Another device may have changed it while this was open: what wasn't changed here stays as it is there.
    const live = (f && findLife(f.id)) || f;
    if (live !== f) {
      const said = (r) => ({ ...r, layer: layerOf(r).key, status: statusOf(r) });
      const text = (v) => JSON.stringify(Array.isArray(v) ? [...v].sort() : v || '');
      const [was, now] = [said(f), said(live)];
      for (const k of ['layer', 'status', 'name', 'meaning', 'why', 'inLife']) if (text(next[k]) === text(was[k])) next[k] = now[k] || '';
      for (const k of ['restsOn', 'sourceIds', 'strainCats']) if (text(next[k]) === text(was[k] || [])) next[k] = now[k] || [];
    }
    // A conflict unmarked here may have been marked on the other piece: clear it there too.
    // Only one that was ticked here: another may have been marked there since.
    const unmarked = f ? linksOf(state.life, f.id).conflicts.filter((r) => conflictIds.includes(r.id) && !next.conflictsWith.includes(r.id) && (r.conflictsWith || []).includes(f.id)) : [];
    const changed = f && frameworkChanged(live, next);
    const toCheck = changed ? plansOnFramework(state.life, f.id).length : 0;
    await withUndo(async (close) => {
      for (const r of unmarked) await save('life', { ...r, conflictsWith: (r.conflictsWith || []).filter((x) => x !== f.id) }, { quiet: true });
      const { type, ...base } = live || { kind: 'framework' };
      const rec = await save('life', { ...base, ...next, ...(changed ? { changedAt: Date.now() } : {}) }, { quiet: true });
      // Routines: every open copy of a chosen title carries the piece; the rest don't.
      // One whose tick wasn't touched here may have been linked or let go somewhere else since: it stays so.
      const titlesOf = (ids) => new Set(state.tasks.filter((t) => ids.includes(t.id)).map((t) => t.title));
      const titles = titlesOf(routineIds);
      const before = titlesOf(routineIdsWas);
      const moved = state.tasks.filter((t) => !t.deleted && !t.doneAt && ruleOf(t) && titles.has(t.title) !== before.has(t.title)
        && titles.has(t.title) !== (t.pieceIds || []).includes(rec.id))
        .map((t) => ({ ...t, pieceIds: titles.has(t.title) ? [...(t.pieceIds || []), rec.id] : (t.pieceIds || []).filter((x) => x !== rec.id) }));
      if (moved.length) await saveMany('tasks', moved);
      else await save('life', rec);
      close();
      document.getElementById(`e-${rec.id}`)?.focus();
      return savedPiece(`${f ? 'Saved' : 'Added'} ${short(next.name)}`, rec, toCheck);
    });
  });
  form.querySelector('[data-role="retire"]')?.addEventListener('click', () => retireDialog(f));
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async (close) => {
      await save('life', onTopOf('life', f, { ...f, deleted: true }));
      close();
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
    await withUndo(async (close) => {
      const now = onTopOf('life', f, f);
      const from = statusOf(now) === 'retired' ? now.retiredFrom : statusOf(now); // another device may have taken it out already
      await save('life', { ...now, status: 'retired', retiredFrom: from, retiredReason: reason, retiredAt: Date.now(), changedAt: Date.now() });
      close();
      return n ? savedPiece(`Took out ${short(f.name)}`, f, n) : `Took out ${short(f.name)}`;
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
  const were = new Map(state.life.map((r) => [r.id, r]));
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
      ${changed.length ? `<p class="hint">${count(changed.length, 'changed piece has', 'changed pieces have')} plans built on ${changed.length === 1 ? 'it' : 'them'}. Check those plans afterwards, under What needs you on Tasks &amp; Planning.</p>` : ''}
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
    const all = [...plan.add, ...plan.update.map((r) => onTopOf('life', were.get(r.id), r)), ...plan.tests];
    if (!all.length) return closeDialog();
    await withUndo(async (close) => {
      await saveMany('life', all);
      close();
      const message = `Imported ${count(plan.add.length + plan.update.length, 'piece', 'pieces')}${plan.tests.length ? ` and ${count(plan.tests.length, 'test case', 'test cases')}` : ''}`;
      const practices = [...plan.add, ...plan.update].filter((r) => pieceHome(r) === 'plans');
      const where = practices.length ? `. ${practices.length === 1 ? 'The practice is' : 'Practices are'} on Tasks & Planning` : '';
      if (changed.length) return { message: `${message}${where}. Some plans to check`, go: checkPlans({ kind: 'page', id: 'magnetism' }) };
      return where ? { message: message + where, go: { label: 'Show', run: () => travel({ page: 'plans', el: `p-${practices[0].id}` }, { kind: 'page', id: 'magnetism' }) } } : message;
    });
  });
}

/* ---------- The weekly question ---------- */

// The button that was pressed is gone or drawn anew: on Plans the keyboard goes back to where it was.
const toNeeds = () => document.getElementById('tree-look-s')?.focus({ preventScroll: true });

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
    toNeeds();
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
    await withUndo(async (close) => {
      const base = rec || skippedRec || { kind: 'reflection', week, pieceId: piece.id };
      await save('life', onTopOf('life', base, { ...base, note, skipped: false }));
      close();
      toNeeds();
      return 'Saved your note';
    });
  });
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async (close) => {
      await save('life', onTopOf('life', rec, { ...rec, deleted: true }));
      close();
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
    await withUndo(async (close) => {
      await save('life', onTopOf('life', test, { ...(test || { kind: 'test' }), ...next }, ['marks']));
      close();
      return test ? 'Saved the test case' : `Saved a test case on ${n === 1 ? '1 piece' : `${n} pieces`}`;
    });
  });
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async (close) => {
      await save('life', onTopOf('life', test, { ...test, deleted: true }));
      close();
      return 'Deleted the test case';
    });
  });
}
