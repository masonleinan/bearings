// Checking a task off, or putting it back. Checking off a repeating task brings up its next
// copy; putting it back takes that copy away again, unless it's been checked off too.

import { save, remove, findTask } from './store.js';
import { ruleOf, nextTask } from './repeat.js';
import { todayKey, dayWord } from './dates.js';
import { withUndo } from './undo.js';

export function toggleDone(t) {
  return withUndo(async () => {
    if (t.doneAt) {
      const next = t.nextId ? findTask(t.nextId) : null;
      if (next && !next.doneAt && !next.deleted) await remove('tasks', next.id);
      await save('tasks', { ...t, doneAt: null, nextId: null });
      return `Back on the list: ${t.title}`;
    }
    const today = todayKey();
    const copy = nextTask(t, today, today);
    const made = copy ? await save('tasks', copy) : null;
    await save('tasks', { ...t, doneAt: Date.now(), nextId: made?.id ?? null });
    if (!ruleOf(t)) return `Checked off: ${t.title}`;
    if (!made) return `Checked off: ${t.title}. That was the last one.`;
    return `Checked off. The next one comes up ${made.on === today ? 'today' : dayWord(made.on, today)}.`;
  });
}
