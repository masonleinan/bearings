// Runs the checks in this folder and shows how they went. Open checks/ on the laptop's own copy, or
// run python tools/check.py, which opens it by itself along with the rest.
//   ?only=words   only the checks with those words in their name or group
//   ?at=6         how many to run at a time

import { LOCAL, all, inGroup, runOne, sweep } from './kit.js';

const GROUPS = { unlock: 'Unlocking', backup: 'Backups', link: 'Linking', sync: 'Sync', older: 'Older versions', newer: 'A newer version' };

const q = new URLSearchParams(location.search);
const summary = document.getElementById('summary');
const listEl = document.getElementById('list');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const short = (s) => (String(s).length > 600 ? `${String(s).slice(0, 600)}...` : String(s));
const results = [];

function show(r) {
  const li = document.createElement('li');
  li.className = r.result;
  const word = { pass: 'Pass', gap: `Known gap (${r.step})`, fail: 'Fail' }[r.result];
  li.innerHTML = `${word}: ${esc(r.group)}: ${esc(r.name)} <small>${r.checked} checked, ${r.ms} ms</small>${r.result === 'pass' ? '' : r.bad.map((b) => `<br><small>${esc(b.name)}: got ${esc(short(b.got))}, expected ${esc(short(b.want))}</small>`).join('')}`;
  listEl.append(li);
}

async function main() {
  if (!LOCAL) {
    summary.textContent = "These checks only run on the laptop's own copy of Bearings.";
    document.title = 'NOT HERE';
    return;
  }
  await sweep();
  for (const [file, name] of Object.entries(GROUPS)) {
    try {
      await inGroup(name, () => import(`./${file}.js`));
    } catch (err) {
      results.push({ name: `${file}.js loads`, group: name, checked: 1, ms: 0, result: 'fail', bad: [{ name: 'it loads', got: String(err?.stack || err), want: 'no error' }] });
      show(results.at(-1));
    }
  }
  const only = (q.get('only') || '').toLowerCase();
  const todo = all().filter((c) => `${c.group}: ${c.name}`.toLowerCase().includes(only));
  const queue = [...todo];
  const lanes = Number(q.get('at')) || 6;
  await Promise.all(Array.from({ length: lanes }, async () => {
    while (queue.length) {
      const r = await runOne(queue.shift());
      results.push(r);
      show(r);
      summary.textContent = `Running... ${results.length} of ${todo.length}`;
    }
  }));
  const count = (k) => results.filter((r) => r.result === k).length;
  const things = results.reduce((n, r) => n + r.checked, 0);
  const gaps = count('gap') ? `, ${count('gap')} known gap${count('gap') === 1 ? '' : 's'}` : '';
  window.report = { pass: count('pass'), fail: count('fail'), gap: count('gap'), things, only, results };
  summary.className = count('fail') || !count('pass') ? 'fail' : 'pass';
  summary.textContent = count('fail') ? `${count('fail')} of ${results.length} checks failed${gaps}` : `All ${count('pass')} checks passed (${things} things looked at)${gaps}`;
  document.title = count('fail') || !count('pass') ? `FAIL ${count('fail')} of ${results.length}` : `PASS ${count('pass')}${gaps}`;
}

main().catch((err) => {
  summary.className = 'fail';
  summary.textContent = `The checks couldn't run: ${err?.message || err}`;
  document.title = 'FAIL to run';
  console.error(err);
});
