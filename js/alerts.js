// Bank alerts: the emails a bank sends for each card purchase, read as transactions, with no
// network or screen here (google.js fetches them from Gmail).
//
// ICCU and First Fed word their alerts the same way:
//   "Posted charge for $53.00 on 12/08 15:59 CST at Venmo, New York, NY 10014 for your Debit card ending in *3128."
// Posted charges and credits become transactions; denied ones are skipped. The card's digits
// aren't kept. When a bank file later brings the same purchase, the file's copy replaces the
// alert's, keeping the category you gave it.

import { addDays, diffDays } from './dates.js';
import { maskNumbers } from './money.js';

// Banks whose alerts Bearings reads, by the domain they send from.
export const BANKS = [
  { domain: 'ourfirstfed.com', name: 'First Fed', guess: /first\s*fed/i },
  { domain: 'iccu.com', name: 'ICCU', guess: /iccu|idaho central/i },
];
export const bankOf = (from) => {
  const m = /@([a-z0-9.-]+)/i.exec(String(from || ''));
  const host = (m ? m[1] : String(from || '')).toLowerCase();
  return BANKS.find((b) => host === b.domain || host.endsWith(`.${b.domain}`)) || null;
};
// The Gmail label Bearings reads (a Gmail filter puts it on the banks' mail), and that filter.
export const LABEL = 'Bearings';
export const filterSearch = () => `from:(${BANKS.map((b) => b.domain).join(' OR ')})`;

// Gmail's preview line has HTML entities in it.
export const unentity = (s) => String(s || '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

const pad = (n) => String(n).padStart(2, '0');
const RE = /\b(Posted|Denied)\s+(charge|credit)\s+for\s+\$([\d,]+\.\d{2})\s+on\s+(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?:\s+\d{1,2}:\d{2}(?:\s*[AP]M)?(?:\s+[A-Z]{2,4})?)?\s+at\s+(.+?)(?:\s+for\s+(?:your\s+)?(?:debit|credit|check|atm|card)\b|\.\s+(?:Denied|Thank|Please|If|To|Call)\b|\s*$)/i;

// "Venmo, New York City, NY 10014" -> "Venmo, New York City, NY"; long numbers masked.
function place(text) {
  return maskNumbers(String(text).replace(/\s+/g, ' ').replace(/,?\s*\+?\d[\d\s-]{6,}\d\s*(?=,|$)/g, '').replace(/\s+\d{5}(-\d{4})?\s*$/, '').replace(/[,.\s]+$/, '').trim());
}

// An alert's text -> { posted, amount (cents, minus for a charge), date, description }, or null.
// The text can be an email's body or Gmail's preview line, which may stop partway. `received` (YYYY-MM-DD) gives the year: an alert for 12/31 read on Jan 2 is last year's.
export function parseAlert(text, received) {
  const m = RE.exec(String(text || '').replace(/\s+/g, ' '));
  if (!m) return null;
  const cents = Math.round(Number(m[3].replace(/,/g, '')) * 100);
  if (!cents) return null;
  const month = Number(m[4]);
  const day = Number(m[5]);
  let year = m[6] ? Number(m[6].length === 2 ? `20${m[6]}` : m[6]) : Number(received.slice(0, 4));
  let date = `${year}-${pad(month)}-${pad(day)}`;
  if (!m[6] && date > addDays(received, 2)) date = `${--year}-${pad(month)}-${pad(day)}`;
  return {
    posted: /posted/i.test(m[1]),
    amount: /credit/i.test(m[2]) ? cents : -cents,
    date,
    description: place(m[7]) || 'Card purchase',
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
    const keep = a.sortedBy === 'hand' && a.categoryId && f.sortedBy !== 'hand';
    update.push({ ...f, replacedAlert: a.id, ...(keep ? { categoryId: a.categoryId, sortedBy: 'hand', otherAccountId: a.otherAccountId || null } : {}), ...(a.note && !f.note ? { note: a.note } : {}) });
  }
  return { remove, update };
}

// Whether a new alert's purchase is already in Bearings from a bank file (so it's skipped).
export const alreadyThere = (alert, txns) =>
  txns.some((t) => !t.deleted && t.source !== 'alert' && t.source !== 'auto' && t.source !== 'hand' && sameBuy(alert, t));
