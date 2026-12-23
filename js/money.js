// Money: reading the files banks let you download, and the sums. No screen code here.
//
// Amounts are whole cents (integers), negative for money going out. Dates are day keys
// ("2026-12-08"). Bank files are read on this device; only the date, amount and description
// of each transaction are kept, not account numbers.

import { MONTH_SHORT, pad } from './dates.js';

export const KINDS = [
  { id: 'checking', name: 'Checking' },
  { id: 'savings', name: 'Savings' },
  { id: 'card', name: 'Credit card' },
  { id: 'other', name: 'Other' },
  { id: 'cash', name: 'Cash' },
  { id: 'loan', name: 'Loan' },
];
export const kindName = (id) => (KINDS.find((k) => k.id === id) || KINDS[3]).name;

/* ---------- Amounts ---------- */

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

// "$1,234.56", or "−$12.34" with a true minus sign.
export const fmtMoney = (cents) => (cents < 0 ? `−${usd.format(-cents / 100)}` : usd.format(cents / 100));

// "+$612.00" for money in, "−$42.10" for money out.
export const fmtSigned = (cents) => (cents > 0 ? `+${fmtMoney(cents)}` : fmtMoney(cents));

// "$1,234.56", "-12.34", "(12.34)", "12.34-", "1234.5 DR" and the like, to cents. Null if it isn't an amount.
export function parseMoney(text) {
  let s = String(text ?? '').trim().replace(/[\s$,]/g, '').replace(/[−–]/g, '-');
  if (!s || s.length > 40) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/DR$/i.test(s)) { neg = true; s = s.slice(0, -2); } else if (/CR$/i.test(s)) s = s.slice(0, -2);
  if (s.endsWith('-')) { neg = !neg; s = s.slice(0, -1); }
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); } else if (s.startsWith('+')) s = s.slice(1);
  if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return neg ? -cents : cents;
}

/* ---------- Dates ---------- */

const MONTHS = MONTH_SHORT.map((m) => m.toLowerCase());

function dayKey(y, m, d) {
  if (y < 100) y += 2000;
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

// The dates bank files use: 2026-12-08, 12/08/2026, 12/8/26, 20261208, Dec 8, 2026, 8 Dec 2026.
// Slashed dates are month first, as US banks write them, unless the first number can't be a month.
export function parseDate(text) {
  const s = String(text ?? '').trim();
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/))) return dayKey(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})(?!\d{1,3}[-/.])/))) return dayKey(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/))) {
    const [a, b, y] = [+m[1], +m[2], +m[3]];
    return a > 12 ? dayKey(y, b, a) : dayKey(y, a, b);
  }
  if ((m = s.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/))) {
    const i = MONTHS.indexOf(m[1].toLowerCase());
    return i < 0 ? null : dayKey(+m[3], i + 1, +m[2]);
  }
  if ((m = s.match(/^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -](\d{4})/))) {
    const i = MONTHS.indexOf(m[2].toLowerCase());
    return i < 0 ? null : dayKey(+m[3], i + 1, +m[1]);
  }
  return null;
}

/* ---------- CSV files ---------- */

// A cell that is a date and nothing else, with or without a time.
const WHOLE_DATE = /^(?:\d[\d/.-]{5,9}|[a-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2}[ -][a-z]{3,9}[ -]\d{4})(?:[ T]\d{1,2}:\d{2}.{0,15})?$/i;
const isDateCell = (x) => {
  const t = x.replace(/"/g, '').trim();
  return WHOLE_DATE.test(t) && !!parseDate(t);
};

// Rows of cells. Handles quotes, commas inside quotes, notes in quotes that go on over several
// lines, Windows line ends, and files separated by semicolons or tabs instead of commas.
//
// Some banks leave a quote mark in a description as it is, and one of those could swallow the rows
// after it. So a mark only opens a cell at its start and only closes it at its end, and a cell goes
// on to the next line only when it closes soon and there's no date of another row in what it takes
// in. Otherwise the opening mark was part of the text, and the reader goes on from there.
export function readCsv(text) {
  const src = String(text).replace(/^\uFEFF/, '');
  const lines = src.slice(0, 50000).split(/\r\n?|\n/).slice(0, 30);
  // Lines with an odd number of marks start or end a note of several lines: they'd miscount.
  const whole = lines.filter((l) => l.trim() && l.split('"').length % 2);
  const bare = (l) => l.replace(/"[^"]*"/g, '');
  const most = (s) => [',', ';', '\t'].reduce((best, c) => (s.split(c).length > s.split(best).length ? c : best), ',');
  // The line with the column names says best what's between the cells.
  const names = whole.find((l) => /date/i.test(l) && AMOUNTISH.test(l) && /[,;\t]/.test(bare(l)));
  const sep = most(names ? bare(names) : (whole.length ? whole : lines).slice(0, 10).map(bare).join('\n'));
  // The fewest cells a line with a date has: a line with fewer isn't a whole row.
  const least = whole.filter((l) => l.split(sep).some(isDateCell)).reduce((n, l) => Math.min(n || Infinity, bare(l).split(sep).length), 0);
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let opened = null; // where the quoted cell began
  const past = (i) => {
    while (src[i] === ' ') i++;
    return i;
  };
  const isEnd = (c) => c === undefined || c === '\n' || c === '\r';
  const cellEnds = (i) => {
    const c = src[past(i)];
    return c === sep || isEnd(c);
  };
  // Two marks in a row are one in the text. But where a bank doesn't double them, a note that ends
  // in one looks the same ("SAM "dinner"","-20.00"): then the next cell starts right after.
  const pairEnds = (i) => src[i + 2] === sep && src[i + 3] === '"' && (src[i + 4] !== '"' || cellEnds(i + 5));
  // Whether the quoted cell a mark is inside still closes further along the line. The answer holds
  // up to the place it was found, so a long line is only read once.
  let known = { from: 0, to: -1, closes: false };
  const closesLater = (i) => {
    if (i >= known.from && i < known.to) return known.closes;
    let j = i + 1;
    let closes = false;
    for (; !isEnd(src[j]); j++) {
      if (src[j] === sep && src[past(j + 1)] === '"') break; // the next quoted cell
      if (src[j] !== '"') continue;
      if (src[j + 1] === '"' && !pairEnds(j)) { j++; continue; }
      if (src[j + 1] === '"' || cellEnds(j + 1)) { closes = true; break; }
    }
    known = { from: i, to: j, closes };
    return closes;
  };
  // Whether the quoted cell goes on after the line end at i. Where the date comes before the
  // description, a swallowed row's date would be on a later line; where it comes after, on the first.
  // And only a line that could be a whole row by itself can have swallowed others.
  let goesTo = -1;
  const goesOn = (i) => {
    if (i < goesTo) return true;
    const stop = Math.min(src.length, i + 4000);
    let j = i;
    for (; j < stop; j++) {
      if (src[j] !== '"') continue;
      if (src[j + 1] !== '"') break;
      j++;
    }
    if (j >= stop || !cellEnds(j + 1)) return false;
    const caught = src.slice(opened.at + 1, j).split(/\r\n?|\n/).some((l) => {
      const parts = l.split(sep);
      return parts.length > 1 && parts.some(isDateCell);
    });
    const goes = !caught || row.length + src.slice(opened.at, i).split(sep).length < least;
    if (goes) goesTo = j;
    return goes;
  };
  for (let i = 0; i <= src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { quoted = !pairEnds(i); cell += '"'; i++; } else if (c === '"' && cellEnds(i + 1)) quoted = false;
      else if (c === '"' ? !closesLater(i) : isEnd(c) && !goesOn(i)) {
        cell = `${opened.before}"`;
        quoted = false;
        i = opened.at;
      } else cell += c;
    } else if (c === undefined) break;
    else if (c === '"' && !cell.trim()) { quoted = true; opened = { at: i, before: cell }; }
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some((x) => x));
}

const AMOUNTISH = /amount|debit|credit|withdraw|deposit|money (in|out)/i;

// Banks often put a few lines about the account above the column names. The header is the
// first row with a date column and an amount-like column; -1 if there's none.
export function findHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const r = rows[i];
    if (r.some((c) => /date/i.test(c)) && r.some((c) => AMOUNTISH.test(c)) && !r.some((c) => parseMoney(c) != null && /\d/.test(c))) return i;
  }
  return -1;
}

const firstMatch = (header, tests, avoid = []) => {
  for (const t of tests) {
    const i = header.findIndex((h, j) => t.test(h) && !avoid.includes(j));
    if (i >= 0) return i;
  }
  return -1;
};

// Which column is which, from the column names. -1 where there's no such column.
// mode 'amount': one column, negative for money out. 'split': separate money out and in columns.
export function guessColumns(header) {
  const date = firstMatch(header, [/^(post(ed|ing)? )?date$/i, /^trans(action)? date$/i, /date/i]);
  const balance = firstMatch(header, [/balance/i]);
  const out = firstMatch(header, [/debit/i, /withdraw/i, /money out/i], [balance]);
  const inn = firstMatch(header, [/credit(?! card)/i, /deposit/i, /money in/i], [balance, out]);
  // "Debit Amount" and "Credit Amount" are separate columns, not one amount.
  const amount = firstMatch(header, [/^amount$/i, /amount/i], [balance, out, inn]);
  const desc = firstMatch(header, [/description/i, /payee/i, /merchant/i, /^name$/i, /memo/i, /details/i, /^transaction$/i], [date]);
  const mode = amount < 0 && (out >= 0 || inn >= 0) ? 'split' : 'amount';
  return { date, desc, amount, out, in: inn, balance, mode, flip: false };
}

// For a CSV with no column names: the first column that reads as a date, the first other one
// that reads as an amount, and the first left that has words in it.
export function guessFromRows(rows) {
  const r = rows[0] || [];
  const date = r.findIndex((c) => parseDate(c));
  const amount = r.findIndex((c, i) => i !== date && parseMoney(c) != null && /[.-]/.test(c));
  const desc = r.findIndex((c, i) => i !== date && i !== amount && /[A-Za-z]/.test(c));
  return { date, desc, amount, out: -1, in: -1, balance: -1, mode: 'amount', flip: false };
}

// The transactions in a CSV, using a column map. Rows without a readable date and amount are
// counted as problems (by row number in the file, counting from 1).
export function csvItems(rows, start, map) {
  const items = [];
  const problems = [];
  const cell = (r, i) => (i >= 0 ? r[i] ?? '' : '');
  // How many cells a row should have. In a row with more, or with two run together, the amount may be
  // from another column, such as the balance: better reported than wrong.
  const counts = new Map();
  for (let n = Math.max(0, start - 1); n < rows.length; n++) {
    if (!rows[n].some((x) => x.includes('"'))) counts.set(rows[n].length, (counts.get(rows[n].length) || 0) + 1);
  }
  const usual = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] || 0;
  const width = Math.max(usual, start > 0 ? rows[start - 1].length : 0) || Infinity;
  const outOfLine = (r) => (r.length > width ? r.some((x) => x.includes('"')) || r.slice(width).some((x) => x)
    : r.length < width && r.some((x) => /"\s*[,;\t]|[,;\t]\s*"/.test(x)));
  for (let n = start; n < rows.length; n++) {
    const r = rows[n];
    const date = parseDate(cell(r, map.date));
    let amount;
    if (map.mode === 'split') {
      const out = cell(r, map.out) ? parseMoney(cell(r, map.out)) : 0;
      const inn = cell(r, map.in) ? parseMoney(cell(r, map.in)) : 0;
      const none = !cell(r, map.out) && !cell(r, map.in); // cut short, or not a purchase
      amount = none || out == null || inn == null ? null : Math.abs(inn) - Math.abs(out);
    } else {
      amount = parseMoney(cell(r, map.amount));
    }
    if (!date || amount == null || outOfLine(r)) {
      problems.push(n + 1);
      continue;
    }
    if (map.flip) amount = -amount;
    const balance = map.balance >= 0 ? parseMoney(cell(r, map.balance)) : null;
    items.push({ date, amount, description: tidyDesc(cell(r, map.desc)), balance, row: n });
  }
  return { items, problems };
}

const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);

// Banks sometimes put an account or card number in a description ("TRANSFER TO CHK 1234567890").
// Any run of 6 or more digits, even split by spaces or dashes, keeps only its last 4.
export const maskNumbers = (text) =>
  String(text).replace(/\d+(?:[ -]\d+)*/g, (run) => {
    const digits = run.replace(/\D/g, '');
    return digits.length >= 6 ? `\u2026${digits.slice(-4)}` : run;
  });
const tidyDesc = (s) => tidy(maskNumbers(tidy(s)));

/* ---------- OFX, QFX and QBO files ---------- */

export const isOfx = (text) => /OFXHEADER|<OFX>/i.test(String(text).slice(0, 4000));

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) =>
  s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n <= 0x10ffff ? String.fromCodePoint(n) : all;
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });

// A leaf value. Older OFX files (1.x) don't close their leaf tags, so the value runs to the next tag or line end.
const leaf = (block, tag) => {
  const m = block.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i'));
  return m ? decode(m[1]).trim() : '';
};
const blocks = (text, tag) => {
  const out = [];
  const low = text.replace(/[A-Z]+/g, (s) => s.toLowerCase()); // plain letters only: others can change length
  const [from, to] = [`<${tag}>`.toLowerCase(), `</${tag}>`.toLowerCase()];
  for (let at = low.indexOf(from); at >= 0;) {
    const end = low.indexOf(to, at);
    if (end < 0) break;
    out.push(text.slice(at + from.length, end));
    at = low.indexOf(from, end);
  }
  return out;
};

// Each account in the file: { account (its number, only for matching it again), card, kind, items, balance }.
export function readOfx(text) {
  const src = String(text);
  const statements = [...blocks(src, 'STMTRS').map((b) => [b, false]), ...blocks(src, 'CCSTMTRS').map((b) => [b, true])];
  return statements.map(([b, card]) => {
    const items = blocks(b, 'STMTTRN').map((t) => {
      const name = tidy(leaf(t, 'NAME') || leaf(t, 'PAYEE'));
      const memo = tidy(leaf(t, 'MEMO'));
      const description = tidyDesc(!name ? memo : memo && !name.toLowerCase().includes(memo.toLowerCase()) ? `${name} ${memo}` : name);
      return { date: parseDate(leaf(t, 'DTPOSTED')), amount: parseMoney(leaf(t, 'TRNAMT')), description, fitid: leaf(t, 'FITID') };
    });
    const bal = blocks(b, 'LEDGERBAL')[0] || blocks(b, 'AVAILBAL')[0] || '';
    const amount = bal ? parseMoney(leaf(bal, 'BALAMT')) : null;
    const asOf = bal ? parseDate(leaf(bal, 'DTASOF')) : null;
    const type = (leaf(b, 'ACCTTYPE') || '').toUpperCase();
    return {
      account: leaf(b, 'ACCTID'),
      card,
      kind: card ? 'card' : type === 'CHECKING' ? 'checking' : /SAVINGS|MONEYMRKT/.test(type) ? 'savings' : type === 'CREDITLINE' ? 'loan' : 'other',
      items: items.filter((i) => i.date && i.amount != null),
      problems: items.filter((i) => !i.date || i.amount == null).length,
      balance: amount != null && asOf ? { amount, asOf } : null,
    };
  });
}

/* ---------- Importing ---------- */

// What an id is made from, for each item in a file. Two identical purchases on the same day
// are told apart by their order in the file, so a later download that overlaps finds both again.
export function idTexts(accountId, items, source) {
  const seen = new Map();
  return items.map((it) => {
    if (source === 'ofx' && it.fitid) return `${accountId}|ofx|${it.fitid}`;
    const base = `${accountId}|${it.date}|${it.amount}|${it.description.toLowerCase()}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    return `${base}|${n}`;
  });
}

// Which items are new. An item is already in Bearings if a transaction has its id (even one
// you deleted, so it stays deleted), or, failing that, if the account has an unclaimed
// transaction with the same date and amount (the same purchase from a different kind of file).
// One you typed and then deleted doesn't count, and nor does an import you undid.
const TYPED = new Set(['hand', 'count', 'auto']);
export function planImport(items, ids, all) {
  const existing = all.filter((t) => !t.deleted || (!t.undone && !TYPED.has(t.source)));
  const have = new Set(existing.map((t) => t.id));
  const claimed = new Set(ids.filter((id) => have.has(id)));
  const spare = new Map();
  for (const t of existing) {
    if (claimed.has(t.id)) continue;
    const k = `${t.date}|${t.amount}`;
    spare.set(k, (spare.get(k) || 0) + 1);
  }
  const add = [];
  let already = 0;
  items.forEach((it, i) => {
    if (have.has(ids[i])) { already++; return; }
    const k = `${it.date}|${it.amount}`;
    if (spare.get(k) > 0) {
      spare.set(k, spare.get(k) - 1);
      already++;
      return;
    }
    add.push({ ...it, id: ids[i] });
  });
  return { add, already };
}

// The balance a CSV shows on its newest day. Files list newest first or last, so the newest
// day's last-listed row is the latest when the file runs oldest first, and its first otherwise.
export function csvBalance(items) {
  const withBal = items.filter((i) => i.balance != null);
  if (!withBal.length) return null;
  const newest = withBal.reduce((d, i) => (i.date > d ? i.date : d), '');
  const oldestFirst = withBal[0].date <= withBal[withBal.length - 1].date;
  const day = withBal.filter((i) => i.date === newest);
  const pick = oldestFirst ? day[day.length - 1] : day[0];
  return { amount: pick.balance, asOf: newest };
}

export function dateSpan(items) {
  if (!items.length) return null;
  let from = items[0].date;
  let to = from;
  for (const i of items) {
    if (i.date < from) from = i.date;
    if (i.date > to) to = i.date;
  }
  return { from, to };
}
