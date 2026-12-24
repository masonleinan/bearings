// Checking a task off, or putting it back. Checking off a repeating task brings up its next
// copy; putting it back takes that copy away again, unless it's been checked off or changed.
// Skipping one brings up the next copy the same way, without counting this one as done. The
// skipped one keeps its day (skippedOn), so Magnetism can tell it from one that was missed.
// The next copy's id comes from this one's, so checking it off on two devices, or twice,
// brings up one next copy, not two.

import { save, remove, findTask, stableId } from './store.js';
import { ruleOf, nextTask, untouchedCopy } from './repeat.js';
import { todayKey, dayWord } from './dates.js';
import { withUndo } from './undo.js';

// Each returns what to say. t can have changes that aren't saved yet: they're saved with it, so one Undo
// takes back all of it.
export const toggleDone = (t) => withUndo(() => changeDone(t));

export async function changeDone(t) {
  if (t.doneAt) {
    const next = t.nextId ? findTask(t.nextId) : null;
    const kept = next && !next.doneAt && !next.deleted && !untouchedCopy(next);
    if (untouchedCopy(next)) await remove('tasks', next.id);
    await save('tasks', { ...t, doneAt: null }); // keeps nextId, so it's the same copy next time
    return kept ? `Back on the list: ${t.title}. The next one stays, since you changed it.` : `Back on the list: ${t.title}`;
  }
  const today = todayKey();
  const had = t.nextId ? findTask(t.nextId) : null;
  if (had && !had.deleted) {
    // Its next copy is still there (it was kept when this was put back on the list).
    await save('tasks', { ...t, doneAt: Date.now() });
    return `Checked off: ${t.title}`;
  }
  const copy = nextTask(t, today, today);
  const made = copy ? await save('tasks', { ...copy, id: await nextCopyId(t) }) : null;
  await save('tasks', { ...t, doneAt: Date.now(), nextId: made?.id ?? null });
  if (!ruleOf(t)) return `Checked off: ${t.title}`;
  if (!made) return `Checked off: ${t.title}. That was the last one.`;
  return `Checked off. The next one comes up ${made.on === today ? 'today' : dayWord(made.on, today)}.`;
}

export async function skipTask(t) {
  const today = todayKey();
  const skipped = () => save('tasks', { ...t, deleted: true, skippedOn: t.on || today });
  const had = t.nextId ? findTask(t.nextId) : null;
  if (had && !had.deleted) {
    await skipped();
    return `Skipped: ${t.title}`;
  }
  const copy = nextTask(t, today, today);
  const made = copy ? await save('tasks', { ...copy, id: await nextCopyId(t) }) : null;
  await skipped();
  if (!made) return `Skipped: ${t.title}. That was the last one.`;
  return `Skipped. The next one comes up ${made.on === today ? 'today' : dayWord(made.on, today)}.`;
}

export const nextCopyId = (t) => stableId('task', `${t.id}|next`);
