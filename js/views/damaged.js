// The line on Today and in Settings when something saved on this device couldn't be opened, and
// going on without it.

import { state, damagedKeys, dropDamaged } from '../store.js';
import { damagedLine, damagedWords } from '../damage.js';
import { esc, onAction, openDialog, closeDialog, busy, toast } from '../ui.js';
import { icon } from '../icons.js';
import * as sync from '../sync.js';
import * as google from '../google.js';

const it = (keys) => (keys.length === 1 && !keys[0].startsWith('settings:') ? 'it' : 'them');

export function damagedNote() {
  const keys = damagedKeys();
  if (!keys.length) return '';
  const s = sync.status();
  const bills = state.moneyPlans.some((p) => !p.deleted && p.kind !== 'goal') || keys.some((k) => k.startsWith('moneyPlans:'));
  const paused = [bills && 'bill reminders', (google.isOn() || google.alertsOn()) && 'Google'].filter(Boolean);
  const text = damagedLine(keys, { mending: s.mending, stuck: !!s.problem, paused });
  return `<div class="link-line" role="status"><span>${esc(text)}</span>
    ${s.mending ? '' : `<button class="btn" data-action="damaged-drop">Go on without ${it(keys)}...</button>`}</div>`;
}

onAction('damaged-drop', () => {
  const keys = damagedKeys();
  if (!keys.length) return;
  openDialog(`<form class="editor" data-form="damaged-drop" novalidate>
    <header class="editor-head">
      <h2 id="dlg-title">Go on without ${it(keys)}?</h2>
      <button type="button" class="btn icon ghost" data-action="dlg-close" aria-label="Close">${icon('x')}</button>
    </header>
    <p class="confirm-text">This deletes the damaged copy of ${esc(damagedWords(keys))} from this device. It can't be read anyway, but it can't be undone either. If you have an older backup, restoring that from Settings is the way to get ${it(keys)} back.</p>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-action="dlg-close">Cancel</button>
      <button type="submit" class="btn danger-solid">Delete the damaged copy</button>
    </footer>
  </form>`);
});

onAction('form:damaged-drop', async (form) => {
  if (!(await busy(form, 'Deleting...', dropDamaged))) return;
  closeDialog();
  toast('Damaged copy deleted');
});
