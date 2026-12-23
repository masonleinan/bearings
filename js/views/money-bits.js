// Small pieces the Money screen and its budget share.

import { state, live } from '../store.js';
import { closeFor, setError, roomFor } from '../ui.js';
import { icon } from '../icons.js';
import { fmtShortDate } from '../dates.js';

export const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
export const account = (id) => state.accounts.find((a) => a.id === id && !a.deleted) || null;
export const txnsOf = (id) => live('transactions').filter((t) => t.accountId === id);
export const shortDate = (key, today) => `${fmtShortDate(key)}${key.slice(0, 4) === today.slice(0, 4) ? '' : `, ${key.slice(0, 4)}`}`;
export const amountValue = (cents) => (cents == null ? '' : (Math.abs(cents) / 100).toFixed(2));

export const closeButton = `<button type="button" class="btn icon ghost" data-role="close" aria-label="Close">${icon('x')}</button>`;

export function wireClose(d) {
  d.querySelectorAll('[data-role="close"]').forEach((b) => b.addEventListener('click', () => closeFor(b)()));
}

export function showError(form, message) {
  setError(form, message);
}

// Two clicks to delete: the first asks.
export function wireDelete(button, run, label = 'Confirm delete') {
  if (!button) return;
  let armed = false;
  roomFor(button, label);
  button.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      button.textContent = label;
      button.classList.add('danger-solid');
      return;
    }
    run();
  });
}
