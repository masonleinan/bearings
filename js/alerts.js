// Bank alerts: the emails a bank sends for each card purchase, read as transactions, with no
// network or screen here (google.js fetches them from Gmail).
//
// The wording it reads, which several banks share:
//   "Posted charge for $50.00 on 12/08 12:00 UTC at Example Store, Springfield, IL 62701 for your Debit card ending in *1234."
// Posted charges and credits become transactions; denied ones are skipped. The card's digits
// aren't kept. When a bank file later brings the same purchase, the file's copy replaces the
// alert's, keeping the category you gave it.

import { addDays, diffDays, toKey, fromKey } from './dates.js';
import { maskNumbers } from './money.js';

// Which banks to read is up to the user: their email domains are the keys of `accounts` in the
// encrypted alert settings, so no bank is named in this code.
const FREE_MAIL = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|aol|icloud|me|mac|proton|protonmail|gmx|mail|zoho)\.(com|net|me|co\.[a-z]{2}|[a-z]{2})$/;

// What someone types for their bank -> its email domain, or '' when it isn't one. Takes an
// address, "Name <address>", a web address or just the part after the @. Free mail services
// aren't banks: anyone can have an address there. Two addresses at once aren't taken either.
export function cleanDomain(typed) {
  const s = String(typed || '').trim().toLowerCase();
  const inside = /<([^<>]*)>\s*$/.exec(s);
  const d = (inside ? inside[1] : s).replace(/^mailto:/, '').replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '')
    .replace(/^[^@\s,;]*@/, '').replace(/:\d+$/, '').replace(/^www\./, '').replace(/\.+$/, '');
  const ok = s.split('<').length <= 2 && d.length <= 100 && /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])$/.test(d);
  return ok && !FREE_MAIL.test(d) ? d : '';
}

export const bankDomains = (accounts) => Object.keys(accounts || {}).sort();

// The one of `domains` an email came from (its own, or the domain above it), or null. Only the
// address counts: the name in front of it can say anything.
export function bankOf(from, domains) {
  const s = String(from || '').slice(0, 1000).trim().replace(/\s*\([^()]*\)$/, ''); // "address (Name)", the older way
  const inside = /<([^<>]*)>\s*$/.exec(s);
  const host = /^[^\s@()<>,;:"]+@([a-z0-9.-]+)$/i.exec((inside ? inside[1] : s).trim())?.[1].toLowerCase(); // one plain address
  if (!host) return null;
  return domains.filter((d) => within(host, d)).sort((a, b) => b.length - a.length)[0] || null;
}

const within = (host, domain) => host === domain || host.endsWith(`.${domain}`);

// Whether Gmail found that an email really came from the bank's domain. Anyone can write any From
// address, but Gmail checks each email's signature and says so in the first Authentication-Results
// header; any further down came with the email, so they prove nothing. Quoted text and comments go
// first, since the sender picks some of what's in them.
export function vouched(headers, bank) {
  const first = (headers || []).find((h) => /^authentication-results$/i.test(h.name))?.value;
  let s = String(first || '').slice(0, 8000).replace(/"(?:[^"\\]|\\.)*"/g, ' ');
  for (let was = ''; was !== s;) { was = s; s = s.replace(/\([^()]*\)/g, ' '); }
  const [by, ...parts] = s.toLowerCase().split(';').map((x) => x.trim());
  if (by.split(/\s/)[0] !== 'mx.google.com') return false;
  return parts.some((p) => {
    const m = /^dmarc=pass\s(?:.*\s)?header\.from=([a-z0-9.-]+)(?:\s|$)/.exec(p) || /^dkim=pass\s(?:.*\s)?header\.(?:i=[^\s@]*@|d=)([a-z0-9.-]+)(?:\s|$)/.exec(p);
    // Banks often sign as example.com for mail from alerts.example.com.
    return !!m && (within(m[1], bank) || (m[1].includes('.') && within(bank, m[1])));
  });
}

// The Gmail label Bearings reads (a Gmail filter puts it on the banks' mail), and what goes in
// that filter's From box.
export const LABEL = 'Bearings';
export const filterFrom = (domains) => domains.join(' OR ');

// Gmail's preview line has HTML entities in it.
export const unentity = (s) => String(s || '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

const pad = (n) => String(n).padStart(2, '0');
const RE = /\b(Posted|Denied)\s+(charge|credit)\s+for\s+\$([\d,]+\.\d{2})\s+on\s+(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?:\s+\d{1,2}:\d{2}(?:\s*[AP]M)?(?:\s+[A-Z]{2,4})?)?\s+at\s+(.+?)(?:\s+for\s+(?:your\s+)?(?:debit|credit|check|atm|card)\b|\.\s+(?:Denied|Thank|Please|If|To|Call)\b|\s*$)/i;

// "Example Store, Springfield, IL 62701" -> "Example Store, Springfield, IL"; long numbers masked.
function place(text) {
  return maskNumbers(String(text).replace(/\s+/g, ' ').replace(/,?\s*\+?\d[\d\s-]{6,}\d\s*(?=,|$)/g, '').replace(/\s+\d{5}(-\d{4})?\s*$/, '').replace(/[,.\s]+$/, '').trim());
}

const MOST = 100_000_000; // a million dollars, in cents: anything above isn't a card purchase

// Wording that comes before what someone else wrote in a payment's note: an "alert" after it isn't
// the bank's. Real alerts mention amounts (a balance, your limit) and say things like "We sent you
// this alert" and "Please note:" too, so it has to be about someone's payment.
const PAID = /(?<!\bwe )\bsent you\b(?!\s+(?:this|these|the)\b)(?!\s+an?\s+(?:[\w-]+\s+){0,3}(?:alert|e-?mail|notice|notification)\b)|\bpaid you\b|\byou(?:['\u2019]ve| have)? received (?:a payment|money)|\bmemo\s*:|\b(?:memo|note)\s*[:"'\u201c\u2018 ]*$/i;
const MOVED = /\b(?:sent|paid|got|received|deposits? of)\s+(?:you\s+)?(?:an?\s+)?\$\s?\d[\d,.]*(?!\s+or\b)|\$\s?\d[\d,.]*\s+(?:(?:payment|deposit|transfer)\s+)?(?:from|to you)\b/i;
const PAYMENT = /\b(?:payments?|transfers?|zelle|money|deposits? (?:of|from))\b/i;
const inNote = (before) => PAID.test(before) || MOVED.test(before) || before.split(/\bnote\s*:/i).slice(0, -1).some((x) => PAYMENT.test(x));

// Whether an email has a purchase alert in it that only quotes what someone wrote.
export function onlyQuoted(text) {
  const m = RE.exec(tidyText(text));
  return !!m && inNote(m.input.slice(0, m.index));
}
const tidyText = (text) => String(text || '').slice(0, 50000).replace(/\s+/g, ' ');

// An alert's text -> { posted, amount (cents, minus for a charge), date, description }, or null.
// The text can be an email's body or Gmail's preview line, which may stop partway. `received` (YYYY-MM-DD) gives the year: an alert for 12/31 read on Jan 2 is last year's.
export function parseAlert(text, received) {
  const m = RE.exec(tidyText(text));
  if (!m || inNote(m.input.slice(0, m.index))) return null;
  const cents = Math.round(Number(m[3].replace(/,/g, '')) * 100);
  if (!cents || cents > MOST) return null;
  const month = Number(m[4]);
  const day = Number(m[5]);
  let year = m[6] ? Number(m[6].length === 2 ? `20${m[6]}` : m[6]) : Number(received.slice(0, 4));
  let date = `${year}-${pad(month)}-${pad(day)}`;
  if (!m[6] && date > addDays(received, 2)) date = `${--year}-${pad(month)}-${pad(day)}`;
  // A Jan 1 alert about a New Year's Eve purchase, when the alert's clock is ahead of yours.
  else if (!m[6] && date < addDays(received, -300)) date = `${++year}-${pad(month)}-${pad(day)}`;
  if (toKey(fromKey(date)) !== date) return null; // no such day
  return {
    posted: /posted/i.test(m[1]),
    amount: /credit/i.test(m[2]) ? cents : -cents,
    date,
    description: place(m[7].slice(0, 400)).slice(0, 200) || 'Card purchase',
  };
}

const DAYS = 4; // a purchase can post a few days after the alert

// Whether a transaction from a bank file is the alert's purchase: same account and amount,
// dated the same day or up to a few days after (or a day before).
const sameBuy = (alert, t) =>
  t.accountId === alert.accountId && t.amount === alert.amount && Math.abs(diffDays(alert.date, t.date)) <= DAYS && diffDays(alert.date, t.date) >= -1;

// Alerts already brought into Bearings, matched to bank-file transactions. Returns the alert
// copies to delete and the file copies to give their category to. Each transaction is used once.
export function reconcile(txns) {
  const live = txns.filter((t) => !t.deleted);
  const alerts = live.filter((t) => t.source === 'alert').sort((a, b) => (a.date < b.date ? -1 : 1));
  const files = live.filter((t) => t.source !== 'alert' && t.source !== 'auto' && t.source !== 'hand' && !t.replacedAlert);
  const used = new Set();
  const remove = [];
  const update = [];
  for (const a of alerts) {
    const f = files.filter((t) => !used.has(t.id) && sameBuy(a, t)).sort((x, y) => Math.abs(diffDays(a.date, x.date)) - Math.abs(diffDays(a.date, y.date)))[0];
    if (!f) continue;
    used.add(f.id);
    remove.push({ ...a, deleted: true });
    // Its other side as a transfer: one Bearings made goes with it (the file copy gets its own);
    // a real one is let go so it can pair with the file copy.
    const partner = a.pairId ? live.find((t) => t.id === a.pairId && t.source !== 'alert') : null;
    if (partner?.source === 'auto') remove.push({ ...partner, deleted: true });
    else if (partner) update.push({ ...partner, pairId: null });
    const keep = a.sortedBy === 'hand' && a.categoryId && f.sortedBy !== 'hand';
    update.push({ ...f, replacedAlert: a.id, ...(keep ? { categoryId: a.categoryId, sortedBy: 'hand', otherAccountId: a.otherAccountId || null } : {}), ...(a.note && !f.note ? { note: a.note } : {}) });
  }
  return { remove, update };
}

// Whether a new alert's purchase is already in Bearings from a bank file (so it's skipped).
export const alreadyThere = (alert, txns) =>
  txns.some((t) => !t.deleted && t.source !== 'alert' && t.source !== 'auto' && t.source !== 'hand' && sameBuy(alert, t));
