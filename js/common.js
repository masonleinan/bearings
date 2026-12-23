// Actions used on more than one screen.

import { onAction } from './ui.js';
import { findTask, findEvent } from './store.js';
import { toggleDone } from './done.js';
import { openTaskEditor, openEventEditor } from './editors.js';

onAction('toggle-done', async (el) => {
  const t = findTask(el.dataset.id);
  if (t) await toggleDone(t);
});

onAction('edit-task', (el) => {
  const t = findTask(el.dataset.id);
  if (t) openTaskEditor(t);
});

onAction('add-task', (el) => openTaskEditor(null, { categoryId: el.dataset.category || null }));

onAction('add-event', () => openEventEditor(null, {}));

onAction('edit-event', (el) => {
  const ev = findEvent(el.dataset.id);
  if (ev) openEventEditor(ev, { occurrenceDate: el.dataset.date });
});
