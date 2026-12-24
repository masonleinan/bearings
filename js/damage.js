// What Bearings says when something saved on this device can't be opened. That's rare (a write cut
// off partway, a disk going bad), and one bad record shouldn't keep you out of everything else.
// Plain values in, a line out. Records are named as "store:id", like in sync.js.

const KINDS = {
  categories: ['category', 'categories'],
  tasks: ['task', 'tasks'],
  events: ['event', 'events'],
  accounts: ['bank account', 'bank accounts'],
  transactions: ['transaction', 'transactions'],
  moneyCats: ['money category', 'money categories'],
  moneyRules: ['money sorting rule', 'money sorting rules'],
  moneyPlans: ['bill, goal or planned expense', 'bills, goals or planned expenses'],
  life: ['Magnetism, Plans or Records item', 'Magnetism, Plans or Records items'],
};

const join = (xs) => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

function counts(keys) {
  const n = new Map();
  for (const k of keys) {
    const s = k.slice(0, k.indexOf(':'));
    n.set(s, (n.get(s) || 0) + 1);
  }
  return n;
}

// "1 task and 2 transactions", with "your settings" last.
export function damagedWords(keys) {
  const n = counts(keys);
  const out = Object.keys(KINDS).filter((s) => n.has(s)).map((s) => `${n.get(s)} ${KINDS[s][n.get(s) === 1 ? 0 : 1]}`);
  if (n.has('settings')) out.push('your settings');
  return join(out);
}

// mending: sync is on and hasn't finished looking for a good copy. stuck: sync isn't working now.
// paused: what waits meanwhile, so nothing is changed because of the gap.
export function damagedLine(keys, { mending = false, stuck = false, paused = [] } = {}) {
  if (!keys.length) return '';
  const words = damagedWords(keys);
  const rest = keys.filter((k) => !k.startsWith('settings:')).length;
  const lost = !rest ? "so they're back to how they started" : keys.length === 1 ? "so it isn't shown" : "so they aren't shown";
  const next = mending
    ? stuck ? ' Bearings will look for a good copy once sync works again.' : ' Bearings is getting a good copy from your sync server.'
    : ' An older backup may still have a good copy.';
  const wait = paused.length ? ` ${join(paused).replace(/^./, (c) => c.toUpperCase())} ${paused.length === 1 && !/s$/.test(paused[0]) ? 'is' : 'are'} paused until ${mending ? 'then' : 'you choose what to do'}.` : '';
  return `${words.replace(/^./, (c) => c.toUpperCase())} couldn't be opened on this device, ${lost}.${next}${wait}`;
}
