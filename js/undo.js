// Undo for the latest change: an Undo button on its message, and Ctrl+Z (Cmd+Z on a Mac).

import { recordChanges, revert } from './store.js';
import { toast, errorText, dialog } from './ui.js';

let last = null;

// Runs `work`, which makes one change and returns the message that describes it,
// then shows that message with an Undo button. No message means nothing to show.
export async function withUndo(work) {
  const { result: message, changes } = await recordChanges(work);
  if (!message) return;
  if (!changes.length) {
    toast(message);
    return;
  }
  const entry = { changes };
  last = entry;
  toast(message, { label: 'Undo', run: () => undo(entry) });
}

async function undo(entry) {
  if (last !== entry) return; // only the latest change can be undone
  last = null;
  try {
    await revert(entry.changes);
    toast('Undone');
  } catch (err) {
    toast(errorText(err));
  }
}

document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
  if (!last || dialog().open || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
  e.preventDefault();
  undo(last);
});
