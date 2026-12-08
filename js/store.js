// In-memory state backed by IndexedDB. Every change goes through save(),
// which updates memory, tells the screen to redraw, then writes to disk.

import * as db from './db.js';

export const state = {
  categories: [],
  tasks: [],
  events: [],
  settings: { id: 'settings', checkIn: 6 * 60 },
};

const listeners = new Set();
export const subscribe = (fn) => listeners.add(fn);
const emit = () => listeners.forEach((fn) => fn());

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const STARTERS = [
  ['Work', 'teal'],
  ['Errands', 'blue'],
  ['Home', 'purple'],
  ['Bills', 'red'],
  ['Health', 'green'],
  ['Social', 'orange'],
];

export async function load() {
  const [categories, tasks, events, settings] = await Promise.all(db.STORES.map((s) => db.getAll(s)));
  state.categories = categories;
  state.tasks = tasks;
  state.events = events;
  if (settings[0]) {
    state.settings = settings[0];
  } else {
    // Distinct times keep the starters in this order (they sort by when they were made).
    const now = Date.now();
    for (const [i, [name, color]] of STARTERS.entries()) {
      await save('categories', { name, color, createdAt: now + i }, { quiet: true });
    }
    await db.put('settings', state.settings);
  }
}

export async function save(store, record, { quiet = false } = {}) {
  const now = Date.now();
  const rec = { ...record, id: record.id || uid(), createdAt: record.createdAt || now, updatedAt: now };
  const list = state[store];
  const i = list.findIndex((x) => x.id === rec.id);
  if (i >= 0) list[i] = rec;
  else list.push(rec);
  if (!quiet) emit();
  await db.put(store, rec);
  return rec;
}

export async function remove(store, id) {
  const rec = state[store].find((x) => x.id === id);
  if (rec) await save(store, { ...rec, deleted: true });
}

export const live = (store) =>
  state[store].filter((r) => !r.deleted).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

export const category = (id) => (id ? state.categories.find((c) => c.id === id && !c.deleted) || null : null);
export const findTask = (id) => state.tasks.find((t) => t.id === id) || null;
export const findEvent = (id) => state.events.find((e) => e.id === id) || null;
