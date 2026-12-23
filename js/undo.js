// Undo for the latest change: an Undo button on its message, and Ctrl+Z (Cmd+Z on a Mac).

import { recordChanges, revert, subscribe, getStatus } from './store.js';
import { toast, errorText, dialog, setError, sayProblem } from './ui.js';

let last = null;

// Runs `work`, which makes one change and returns the message that describes it,
// then shows that message with an Undo button. No message means nothing to show.
// undone: runs after it's been undone. If the work fails, it says why: in the open form, or as a message.
export async function withUndo(work, { undone } = {}) {
  let done;
  if (dialog().open) setError(dialog(), ''); // what went wrong last time
  try {
    done = await recordChanges(work);
  } catch (err) {
    if (getStatus() === 'open') sayProblem(err);
    throw err;
  }
  const { result: message, changes } = done;
  if (!message || getStatus() !== 'open') return; // locked meanwhile: nothing you wrote goes on the lock screen
  if (!changes.length) {
    toast(message);
    return;
  }
  const entry = { changes, undone };
  last = entry;
  toast(message, { label: 'Undo', run: () => undo(entry) });
}

// Locking forgets it: after unlocking, Ctrl+Z doesn't undo something from before.
subscribe(() => {
  if (getStatus() !== 'open') last = null;
});

async function undo(entry) {
  if (last !== entry) return; // only the latest change can be undone
  last = null;
  try {
    await revert(entry.changes);
    toast('Undone');
    entry.undone?.();
  } catch (err) {
    toast(errorText(err));
  }
}

document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
  // In a field, Ctrl+Z is for what was typed there. The quick add box says when nothing has been (data-undo).
  if (!last || dialog().open || e.target.closest?.('input:not([data-undo]), textarea, select, [contenteditable]')) return;
  e.preventDefault();
  undo(last);
});
