// Plans: who you are now and what you stand for, which your life plans come from. No screen
// here (views/life.js draws it). Kept in one store, life, told apart by kind:
//   about      { section, text }               one per section in ABOUT, written in your words
//   framework  { type, name, meaning, inLife }  a belief, moral, ism or other way of seeing things
// Plans at 5 years, 1 year and 1 month come next, built from these.

// What you write about where you are now, each with a prompt.
export const ABOUT = [
  { key: 'now', title: 'Where I am now', prompt: 'Your situation today: work, school, home, money, people, health.' },
  { key: 'strengths', title: 'My strengths', prompt: 'What you are good at, and what has gotten you through before.' },
  { key: 'struggles', title: 'My struggles', prompt: 'What gets in your way, and where you tend to get lost.' },
  { key: 'matters', title: 'What matters most right now', prompt: 'The few things this season is really about.' },
];
export const aboutSection = (key) => ABOUT.find((a) => a.key === key) || null;

// Kinds of frameworks, in the order they're shown.
export const TYPES = [
  { key: 'belief', one: 'Belief', many: 'Beliefs', hint: 'Something you hold to be true about life, people or the world.' },
  { key: 'moral', one: 'Moral', many: 'Morals', hint: 'A rule you live by about what is right and wrong.' },
  { key: 'ism', one: 'Ism', many: 'Isms', hint: 'A school of thought you align with, like stoicism or minimalism.' },
  { key: 'perspective', one: 'Other perspective', many: 'Other perspectives', hint: 'Any other lens you use to see things or make choices.' },
];
export const typeOf = (key) => TYPES.find((t) => t.key === key) || TYPES[TYPES.length - 1];

export const LIMITS = { about: 4000, name: 80, meaning: 1500, inLife: 1500 };

// Text as typed, with line breaks kept, extra blank lines and trailing spaces taken out.
export function cleanText(s, max) {
  const t = String(s ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return t.slice(0, max);
}
export const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.name);

// The newest About record for each section (two devices could each start one), by section key.
export function aboutBySection(records) {
  const out = new Map();
  for (const r of records) {
    if (r.deleted || r.kind !== 'about' || !aboutSection(r.section)) continue;
    const had = out.get(r.section);
    if (!had || (r.updatedAt || 0) > (had.updatedAt || 0)) out.set(r.section, r);
  }
  return out;
}

// Frameworks grouped by type in TYPES order, each group oldest first. Empty groups are left out.
export function frameworkGroups(records) {
  const live = records.filter((r) => !r.deleted && r.kind === 'framework');
  return TYPES.map((t) => ({
    type: t,
    items: live.filter((r) => typeOf(r.type).key === t.key).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)),
  })).filter((g) => g.items.length);
}

// The checks a framework must pass before it's saved: '' when fine.
export function frameworkError(f) {
  if (!cleanName(f.name)) return 'Give it a name, like "Stoicism" or "Keep my word".';
  if (!cleanText(f.meaning, LIMITS.meaning)) return 'Say what it means to you, even in a line.';
  return '';
}

// "Updated Dec 10" style, from a record's updatedAt and today's key.
export function updatedWord(at, today) {
  if (!at) return '';
  const d = new Date(at);
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (key === today) return 'Updated today';
  const opts = { month: 'short', day: 'numeric', ...(key.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) };
  return `Updated ${d.toLocaleDateString('en-US', opts)}`;
}
