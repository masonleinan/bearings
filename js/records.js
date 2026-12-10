// Records: personal information kept for reference and for filling in forms. No screen here
// (views/records.js draws it). Kept in the life store as { kind: 'record', group, fields, notes },
// encrypted and synced like everything else. `fields` maps a field's key to what you typed.
// Some groups hold one record (your personal details); the rest hold a list, and the dated
// ones (addresses, schools, jobs) are checked for gaps, since forms ask for a full history.

export const LIMITS = { field: 300, notes: 2000 };

// type: text | month (YYYY-MM) | date (YYYY-MM-DD) | secret (hidden until shown) | long
export const GROUPS = [
  {
    key: 'personal', title: 'Personal details', single: true,
    hint: 'What most forms ask first.',
    fields: [
      { key: 'name', label: 'Full legal name' }, { key: 'other', label: 'Other names used' },
      { key: 'dob', label: 'Date of birth', type: 'date' }, { key: 'pob', label: 'Place of birth', hint: 'City, state, country' },
      { key: 'citizen', label: 'Citizenship' }, { key: 'height', label: 'Height' }, { key: 'weight', label: 'Weight' },
      { key: 'eyes', label: 'Eye color' }, { key: 'hair', label: 'Hair color' },
    ],
  },
  {
    key: 'contact', title: 'Contact', single: true,
    hint: 'How to reach you, and where you live now.',
    fields: [{ key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'address', label: 'Current address', type: 'long' }],
  },
  {
    key: 'ids', title: 'IDs and documents', one: 'ID or document', main: 'kind',
    hint: 'Numbers stay hidden until you tap Show.',
    fields: [
      { key: 'kind', label: 'What it is', hint: 'Driver\'s license, passport, Social Security card…' },
      { key: 'number', label: 'Number', type: 'secret' }, { key: 'issuer', label: 'Issued by' },
      { key: 'issued', label: 'Issued', type: 'date' }, { key: 'expires', label: 'Expires', type: 'date' },
    ],
  },
  {
    key: 'addresses', title: 'Address history', one: 'address', main: 'address', dated: true,
    hint: 'Every place you\'ve lived. Background and security forms often ask for 7 to 10 years.',
    fields: [{ key: 'address', label: 'Address', type: 'long' }, { key: 'contact', label: 'Landlord or someone who knew you there' }],
  },
  {
    key: 'education', title: 'Education', one: 'school', main: 'school', dated: true,
    hint: 'Schools since high school.',
    fields: [
      { key: 'school', label: 'School' }, { key: 'program', label: 'Degree or program' },
      { key: 'credits', label: 'Credits or GPA' }, { key: 'address', label: 'Address', type: 'long' },
    ],
  },
  {
    key: 'work', title: 'Work history', one: 'job', main: 'employer', dated: true,
    hint: 'Every job, with a supervisor to list.',
    fields: [
      { key: 'employer', label: 'Employer' }, { key: 'title', label: 'Job title' }, { key: 'supervisor', label: 'Supervisor' },
      { key: 'phone', label: 'Phone' }, { key: 'address', label: 'Address', type: 'long' }, { key: 'left', label: 'Reason for leaving' },
    ],
  },
  {
    key: 'people', title: 'Family, contacts and references', one: 'person', main: 'name',
    hint: 'Family, emergency contacts and references.',
    fields: [
      { key: 'name', label: 'Name' }, { key: 'relation', label: 'Relationship', hint: 'Mother, friend, reference…' },
      { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'address', label: 'Address', type: 'long' },
      { key: 'dob', label: 'Date of birth', type: 'date' }, { key: 'known', label: 'Known since', type: 'month' },
    ],
  },
  {
    key: 'health', title: 'Health', one: 'health item', main: 'item',
    hint: 'Conditions, medications, allergies, doctors and shots: what medical forms ask about.',
    fields: [
      { key: 'item', label: 'What it is', hint: 'An allergy, a medication, a doctor…' },
      { key: 'details', label: 'Details', type: 'long' }, { key: 'when', label: 'When', type: 'month' },
    ],
  },
  {
    key: 'vehicles', title: 'Vehicles', one: 'vehicle', main: 'vehicle',
    hint: 'For registration, insurance and parking forms.',
    fields: [
      { key: 'vehicle', label: 'Year, make and model' }, { key: 'plate', label: 'Plate' }, { key: 'vin', label: 'VIN', type: 'secret' },
      { key: 'insurer', label: 'Insurance company' }, { key: 'policy', label: 'Policy number', type: 'secret' },
    ],
  },
];

export const groupOf = (key) => GROUPS.find((g) => g.key === key) || null;

const isMonth = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthWord = (m) => (isMonth(m) ? `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : '');
const mIndex = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const mKey = (i) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;

// Tidy what was typed: trimmed, spaces inside a line squeezed, short fields on one line.
export function cleanField(value, type) {
  const s = String(value ?? '');
  if (type === 'long') return s.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n').slice(0, LIMITS.field);
  return s.replace(/\s+/g, ' ').trim().slice(0, LIMITS.field);
}

// A record's name in lists: its main field, or the group's name for a one-record group.
export function recordTitle(rec) {
  const g = groupOf(rec.group);
  if (!g) return 'Record';
  if (g.single) return g.title;
  return rec.fields?.[g.main] || `Unnamed ${g.one}`;
}

// When a dated record runs: "Aug 2023 to now", "Jan 2020 to Jul 2023".
export function spanWord(rec) {
  if (!isMonth(rec.from || '')) return '';
  return `${monthWord(rec.from)} to ${isMonth(rec.to || '') ? monthWord(rec.to) : 'now'}`;
}

export function recordError(g, fields, from, to) {
  if (!g) return 'Pick a kind of record.';
  if (g.single) return Object.values(fields).some(Boolean) ? '' : 'Fill in at least one thing.';
  if (!fields[g.main]) return `Fill in ${g.fields.find((f) => f.key === g.main).label.toLowerCase()}.`;
  if (g.dated) {
    if (!isMonth(from || '')) return 'Pick the month it started.';
    if (to && !isMonth(to)) return 'Pick the month it ended, or leave it empty if it still goes on.';
    if (to && to < from) return 'It can\'t end before it starts.';
  }
  return '';
}

export const liveRecords = (records) => records.filter((r) => !r.deleted && r.kind === 'record' && groupOf(r.group));

// The records of one group: dated ones newest first (ongoing first of all), others oldest first.
export function recordsIn(records, groupKey) {
  const g = groupOf(groupKey);
  const list = liveRecords(records).filter((r) => r.group === groupKey);
  if (!g?.dated) return list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const end = (r) => (isMonth(r.to || '') ? r.to : '9999-12');
  return list.sort((a, b) => end(b).localeCompare(end(a)) || String(b.from || '').localeCompare(String(a.from || '')));
}

// Months not covered by any dated record, from `since` (YYYY-MM) to this month, as
// [{ from, to }] runs. A month counts as covered if any record runs through it.
export function historyGaps(list, since, today) {
  const now = mIndex(today.slice(0, 7));
  const start = mIndex(since);
  if (start > now) return [];
  const covered = new Set();
  for (const r of list) {
    if (!isMonth(r.from || '')) continue;
    const a = Math.max(mIndex(r.from), start);
    const b = Math.min(isMonth(r.to || '') ? mIndex(r.to) : now, now);
    for (let i = a; i <= b; i++) covered.add(i);
  }
  const gaps = [];
  for (let i = start; i <= now; i++) {
    if (covered.has(i)) continue;
    const last = gaps[gaps.length - 1];
    if (last && mIndex(last.to) === i - 1) last.to = mKey(i);
    else gaps.push({ from: mKey(i), to: mKey(i) });
  }
  return gaps;
}

// How far back a dated history goes, and the gaps since then (the gaps before the first
// record don't count: that's just how far back you've filled it in).
export function historyCheck(list, today) {
  const froms = list.map((r) => r.from).filter((m) => isMonth(m || '')).sort();
  if (!froms.length) return { since: null, years: 0, gaps: [] };
  const since = froms[0];
  const years = Math.floor((mIndex(today.slice(0, 7)) - mIndex(since) + 1) / 12);
  return { since, years, gaps: historyGaps(list, since, today) };
}

export const gapWord = (g) => (g.from === g.to ? monthWord(g.from) : `${monthWord(g.from)} to ${monthWord(g.to)}`);

// How a value is copied: dates the way forms usually want them, 03/05/2001 and 07/2020.
export function copied(f, v) {
  if (f.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return `${v.slice(5, 7)}/${v.slice(8)}/${v.slice(0, 4)}`;
  if (f.type === 'month' && /^\d{4}-\d{2}$/.test(v)) return `${v.slice(5, 7)}/${v.slice(0, 4)}`;
  return v;
}

// A hidden value shown as dots, keeping only its length short.
export const masked = (v) => (v ? '•'.repeat(Math.min(8, Math.max(4, v.length))) : '');
