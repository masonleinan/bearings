// What the sync server does. worker.js runs it on Cloudflare; tests.js runs it against MemoryDb.
// tools/serve.py has a Python copy of it for trying sync on the laptop; keep the two in step.
//
// The server only ever holds records as each device sealed them: { s: store, id, iv, ct },
// encrypted with Bearings' key. It can see how many records there are and when they change,
// but not what they say, and it can't alter one without the device noticing.
//
// One Bearings per server. The first device to turn on sync claims it with a token that only
// Bearings' key can produce; every later request has to bring the same token.
//
// Every request is a POST of JSON sent as plain text. Browsers send that straight away, without
// asking the server for permission first (a CORS preflight), which halves the requests.
//
// Routes, under /sync:
//   claim        { token }                      -> { ok, seq, epoch }   claims the server, or confirms it's ours
//   pull         { token, since, format }       -> { records, seq, more, epoch, keys, format }   keys: the version of the locked keys, 0 for none
//   push         { token, records, format }     -> { seq, epoch, format }
//   link         { token, proof, iv, ct }       -> { ok, expires }      a one-time code for adding a device
//   link/claim   { proof }                      -> { iv, ct }           used by the new device, no token yet
//   keys/put     { token, proof, iv, ct, base } -> { ok, at }           the locked keys, sealed; base: the version they replace
//   keys/get     { proof }                      -> { iv, ct, at }       used by a locked device too, which can't make the token
//   reset        { token }                      -> { ok }               erases everything; the server is unclaimed again
//   free         { code }                       -> { ok }               the same, for when no device can open Bearings (below)
//
// keys: when the passphrase or recovery key changes on one device, the others need the new one to
// unlock. Each device keeps a secret made from Bearings' key that can read only this. The server
// has a hash of a proof made from it, so it can hand the keys over but not open them. A device has
// to have seen the version it replaces, so two devices changing things at once can't undo each other.
//
// free: with the passphrase and recovery key both lost everywhere, nothing can make the token, and
// the server would stay claimed for good. Whoever owns the Cloudflare account can put a code there
// (the secret RESET_CODE); the same code typed into Bearings erases the server. Each code works once,
// and without one this route does nothing.
//
// format: which way of saving things a device knows (js/format.js), 1 when it doesn't say. The server
// keeps the highest it has heard and refuses records from a device with a lower one, which
// might undo what it can't read.
//
// Notifications, under /sync/notify/ (the reminders themselves go out from deliver(), below):
//   key          { token }                      -> { key }              the public key browsers subscribe with
//   on           { token, device, sub }         -> { ok }               this device's push address
//   off          { token, device }              -> { ok }
//   plan         { token, items }               -> { ok, count }        the reminders to send, replacing the last list
//   test         { token, device, iv, ct }      -> { ok }               one reminder to this device, now
//   status       { token, device }              -> { on, last }         whether this device is on, and how the last send went
//
// A reminder is { id, at, iv, ct }: when to send it, and its words, sealed with a key the
// devices share and the server doesn't have. The server sees when reminders go out, not what they say.

import { newVapidKeys, pushHostOk, sendPush } from './push.js';

export const STORES = ['categories', 'tasks', 'events', 'settings', 'accounts', 'transactions', 'moneyCats', 'moneyRules', 'moneyPlans', 'life'];
export const PAGE = 500; // records per pull
export const MAX_PUSH = 500; // records per push
export const LINK_MINUTES = 10;
export const LINK_TRIES = 5;
export const RESET_CODE_MIN = 20; // shorter codes are ignored
const MAX_BODY = 8 * 1024 * 1024;
export const MAX_REMINDERS = 500;
export const MAX_DEVICES = 10;
export const LATE_LIMIT = 60 * 60000; // a reminder more than an hour late isn't sent
const KEEP_SENT = 2 * 86400000; // how long a sent reminder's id is remembered, so it isn't sent twice
const NOTIFY_META = ['vapid', 'subs', 'plan', 'queue', 'sent', 'results'];

const B64 = /^[A-Za-z0-9+/_-]+={0,2}$/;
const isText = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const isB64 = (v, max) => isText(v, max) && B64.test(v);

export async function sha256hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Compares two hashes without giving away, through timing, how much of them matched.
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const answer = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const fail = (status, error, extra = {}) => answer(status, { error, ...extra });

const validRecord = (r) =>
  r && STORES.includes(r.s) && isText(r.id, 200) && isB64(r.iv, 64) && isB64(r.ct, 1_000_000);

function newEpoch() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// db: getMeta(k), setMeta(k, v or null), lastSeq(), putRecords(list) -> seq,
//     changesSince(seq, limit) -> [{ s, id, iv, ct, seq }], clearAll()
// resetCode: the RESET_CODE secret, when there is one.
// Everything after the hashing below is synchronous, so on Cloudflare no other request can
// slip in between reading and writing.
export async function handle(request, db, now = Date.now(), { resetCode = null } = {}) {
  if (request.method !== 'POST') return fail(405, 'method');
  const route = new URL(request.url).pathname.replace(/^.*?\/sync\//, '').replace(/\/+$/, '');
  if (Number(request.headers.get('content-length')) > MAX_BODY) return fail(413, 'too-big');
  const text = await request.text();
  if (text.length > MAX_BODY) return fail(413, 'too-big');
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, 'bad-request');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'bad-request');

  if (route === 'link/claim') {
    if (!isText(body.proof, 200)) return fail(400, 'bad-request');
    return claimLink(db, await sha256hex(body.proof), now);
  }
  if (route === 'keys/get') {
    if (!isText(body.proof, 200)) return fail(400, 'bad-request');
    const shown = await sha256hex(body.proof);
    const keys = readJson(db, 'keys', null);
    // One answer for both, so nobody can tell whether there are any keys here.
    if (!keys || !same(keys.proof, shown)) return fail(404, 'no-keys');
    return answer(200, { iv: keys.iv, ct: keys.ct, at: keys.at });
  }
  if (route === 'free') {
    const code = typeof resetCode === 'string' ? resetCode.trim() : '';
    if (!isText(body.code, 200)) return fail(400, 'bad-request');
    if (code.length < RESET_CODE_MIN) return fail(404, 'no-code');
    const want = await sha256hex(code);
    if (!same(want, await sha256hex(body.code.trim()))) return fail(403, 'wrong-code');
    if (db.getMeta('freed') === want) return fail(410, 'used-code');
    eraseAll(db);
    db.setMeta('freed', want);
    return answer(200, { ok: true });
  }
  if (!['claim', 'pull', 'push', 'link', 'keys/put', 'reset', ...NOTIFY_ROUTES].includes(route)) return fail(404, 'not-found');
  if (!isText(body.token, 200)) return fail(401, 'no-token');
  const given = await sha256hex(body.token);
  const proof = (route === 'link' || route === 'keys/put') && isText(body.proof, 200) ? await sha256hex(body.proof) : null;

  const owner = db.getMeta('owner');
  if (route === 'claim') {
    if (owner && !same(owner, given)) return fail(409, 'taken');
    if (!owner) {
      db.setMeta('owner', given);
      db.setMeta('epoch', newEpoch());
    }
    return answer(200, { ok: true, seq: db.lastSeq(), epoch: db.getMeta('epoch') });
  }
  if (!owner) return fail(404, 'unclaimed');
  if (!same(owner, given)) return fail(403, 'wrong-token');
  let epoch = db.getMeta('epoch');

  const format = Number.isSafeInteger(body.format) && body.format > 0 && body.format < 10000 ? body.format : 1;
  let newest = Number(db.getMeta('format')) || 1;
  if (['pull', 'push'].includes(route) && format > newest) {
    newest = format;
    db.setMeta('format', newest);
  }

  if (route === 'pull') {
    const since = Number.isSafeInteger(body.since) && body.since >= 0 ? body.since : 0;
    // A device that has read further than there is: this server was put back to an earlier copy. A new
    // epoch makes every device start over and send what's missing.
    if (since > db.lastSeq()) {
      epoch = newEpoch();
      db.setMeta('epoch', epoch);
    }
    const rows = db.changesSince(since, PAGE + 1);
    const more = rows.length > PAGE;
    const records = rows.slice(0, PAGE);
    const seq = more ? records[records.length - 1].seq : Math.max(since, db.lastSeq());
    return answer(200, { records, seq, more, epoch, keys: readJson(db, 'keys', null)?.at || 0, format: newest });
  }

  if (route === 'push') {
    if (format < newest) return fail(409, 'old-format', { format: newest });
    const list = body.records;
    if (!Array.isArray(list) || list.length > MAX_PUSH || !list.every(validRecord)) return fail(400, 'bad-records');
    const seq = db.putRecords(list.map(({ s, id, iv, ct }) => ({ s, id, iv, ct })));
    return answer(200, { seq, epoch, format: newest });
  }

  if (route === 'link') {
    if (!proof || !isB64(body.iv, 64) || !isB64(body.ct, 200_000)) return fail(400, 'bad-request');
    const expires = now + LINK_MINUTES * 60000;
    db.setMeta('link', JSON.stringify({ proof, iv: body.iv, ct: body.ct, expires, tries: 0 }));
    return answer(200, { ok: true, expires });
  }

  if (route === 'keys/put') {
    if (!proof || !isB64(body.iv, 64) || !isB64(body.ct, 20_000) || !Number.isSafeInteger(body.base) || body.base < 0) return fail(400, 'bad-request');
    const had = readJson(db, 'keys', null)?.at || 0;
    if (body.base !== had) return fail(409, 'keys-changed', { at: had });
    // A time, so a version from before an erase can't come round again.
    const at = Math.max(now, had + 1);
    writeJson(db, 'keys', { proof, iv: body.iv, ct: body.ct, at });
    return answer(200, { ok: true, at });
  }

  if (route.startsWith('notify/')) return notifyRoute(route, body, db, now);

  // reset
  eraseAll(db);
  return answer(200, { ok: true });
}

function eraseAll(db) {
  db.clearAll();
  for (const k of ['keys', 'format', ...NOTIFY_META]) db.setMeta(k, null);
}

/* ---------- Notifications ---------- */

const NOTIFY_ROUTES = ['notify/key', 'notify/on', 'notify/off', 'notify/plan', 'notify/test', 'notify/status'];
const readJson = (db, k, empty) => {
  const raw = db.getMeta(k);
  return raw ? JSON.parse(raw) : empty;
};
const writeJson = (db, k, v) => db.setMeta(k, JSON.stringify(v));
const validSealed = (r) => r && isB64(r.iv, 64) && isB64(r.ct, 4000);
const validItem = (r) => validSealed(r) && isText(r.id, 120) && Number.isSafeInteger(r.at) && r.at > 0;

async function notifyRoute(route, body, db, now) {
  if (route === 'notify/key') {
    if (!db.getMeta('vapid')) {
      const keys = await newVapidKeys();
      if (!db.getMeta('vapid')) writeJson(db, 'vapid', keys);
    }
    return answer(200, { key: readJson(db, 'vapid', null).publicKey });
  }
  if (route === 'notify/plan') {
    const items = body.items;
    if (!Array.isArray(items) || items.length > MAX_REMINDERS || !items.every(validItem)) return fail(400, 'bad-request');
    writeJson(db, 'plan', items.map(({ id, at, iv, ct }) => ({ id, at, iv, ct })));
    return answer(200, { ok: true, count: items.length });
  }
  if (!isText(body.device, 64)) return fail(400, 'bad-request');
  const subs = readJson(db, 'subs', {});
  if (route === 'notify/on') {
    const sub = body.sub;
    if (!sub || !isText(sub.endpoint, 1000) || !pushHostOk(sub.endpoint) || !isB64(sub.p256dh, 120) || !isB64(sub.auth, 40)) {
      return fail(400, 'bad-request');
    }
    if (!subs[body.device] && Object.keys(subs).length >= MAX_DEVICES) return fail(409, 'too-many');
    subs[body.device] = { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, at: now };
    writeJson(db, 'subs', subs);
    return answer(200, { ok: true });
  }
  if (route === 'notify/status') {
    const last = readJson(db, 'results', {})[body.device] || null;
    return answer(200, { on: !!subs[body.device], last });
  }
  if (route === 'notify/off') {
    delete subs[body.device];
    writeJson(db, 'subs', subs);
    return answer(200, { ok: true });
  }
  // test
  if (!subs[body.device]) return fail(404, 'not-on');
  if (!validSealed(body)) return fail(400, 'bad-request');
  const queue = readJson(db, 'queue', []).slice(-9);
  queue.push({ id: `test:${now}`, at: now, iv: body.iv, ct: body.ct, to: body.device });
  writeJson(db, 'queue', queue);
  return answer(200, { ok: true });
}

// When the next reminder is due, or null when nothing is waiting.
export function nextDue(db) {
  if (!Object.keys(readJson(db, 'subs', {})).length) return null;
  const sent = readJson(db, 'sent', {});
  let next = null;
  for (const r of [...readJson(db, 'plan', []), ...readJson(db, 'queue', [])]) {
    if (!(r.id in sent) && (next === null || r.at < next)) next = r.at;
  }
  return next;
}

// Takes the reminders that are due and marks them sent, so they go out once even if sending
// is slow or another request comes in meanwhile. Returns them with the addresses to send to.
export function takeDue(db, now) {
  const sent = readJson(db, 'sent', {});
  for (const [id, at] of Object.entries(sent)) if (at < now - KEEP_SENT) delete sent[id];
  const due = [];
  const plan = readJson(db, 'plan', []);
  for (const r of plan) {
    if (r.at > now || r.id in sent) continue;
    sent[r.id] = r.at;
    if (r.at >= now - LATE_LIMIT) due.push({ id: r.id, iv: r.iv, ct: r.ct, to: null });
  }
  const queue = readJson(db, 'queue', []);
  for (const r of queue) if (r.at <= now) due.push({ id: r.id, iv: r.iv, ct: r.ct, to: r.to });
  writeJson(db, 'queue', queue.filter((r) => r.at > now));
  writeJson(db, 'sent', sent);
  return { due, subs: readJson(db, 'subs', {}) };
}

// Sends what takeDue gave. Addresses the push service says are gone are forgotten.
// The last answer from each device's push service is kept, so Settings can say what went wrong.
// send(sub, payload) -> { result: 'ok' | 'gone' | 'failed', status, reason }; by default a real Web Push.
export async function deliver(db, { due, subs }, send, now = Date.now()) {
  const gone = new Set();
  const results = {};
  let ok = 0;
  for (const m of due) {
    const payload = JSON.stringify({ id: m.id, iv: m.iv, ct: m.ct });
    for (const [device, sub] of Object.entries(subs)) {
      if (m.to && m.to !== device) continue;
      if (gone.has(device)) continue;
      const r = await send(sub, payload);
      results[device] = { at: now, result: r.result, status: r.status ?? 0, reason: r.reason || '', host: new URL(sub.endpoint).host };
      if (r.result === 'gone') gone.add(device);
      if (r.result === 'ok') ok++;
    }
  }
  if (Object.keys(results).length) writeJson(db, 'results', { ...readJson(db, 'results', {}), ...results });
  if (gone.size) {
    const now = readJson(db, 'subs', {});
    for (const d of gone) if (now[d]?.endpoint === subs[d].endpoint) delete now[d];
    writeJson(db, 'subs', now);
  }
  return { ok, gone: gone.size };
}

// A real Web Push, signed with the server's own key.
export const webPush = (db, contact, fetcher) => {
  const keys = readJson(db, 'vapid', null);
  return (sub, payload) => (keys ? sendPush(sub, payload, keys, contact, fetcher) : Promise.resolve({ result: 'failed', status: 0, reason: 'no-server-key' }));
};

// Only one code is waiting at a time, and it's gone after it's used, after 10 minutes,
// or after 5 wrong tries.
function claimLink(db, proof, now) {
  const raw = db.getMeta('link');
  if (!raw) return fail(404, 'no-link');
  const link = JSON.parse(raw);
  if (now > link.expires) {
    db.setMeta('link', null);
    return fail(410, 'expired');
  }
  if (!same(link.proof, proof)) {
    link.tries += 1;
    db.setMeta('link', link.tries >= LINK_TRIES ? null : JSON.stringify(link));
    return fail(403, 'wrong-code', { left: Math.max(0, LINK_TRIES - link.tries) });
  }
  db.setMeta('link', null);
  return answer(200, { iv: link.iv, ct: link.ct });
}

// Keeps everything in memory. For the checks in tests.js.
export class MemoryDb {
  constructor() {
    this.meta = new Map();
    this.records = new Map();
  }

  getMeta(k) {
    return this.meta.has(k) ? this.meta.get(k) : null;
  }

  setMeta(k, v) {
    if (v == null) this.meta.delete(k);
    else this.meta.set(k, String(v));
  }

  lastSeq() {
    return Number(this.getMeta('seq') || 0);
  }

  putRecords(list) {
    let seq = this.lastSeq();
    for (const r of list) {
      seq += 1;
      this.records.set(`${r.s}:${r.id}`, { ...r, seq });
    }
    this.setMeta('seq', seq);
    return seq;
  }

  changesSince(since, limit) {
    return [...this.records.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq).slice(0, limit);
  }

  // The sequence number carries on, so a device that missed the reset can't mistake new
  // records for ones it has already seen. The new epoch tells it to start over anyway.
  clearAll() {
    this.records.clear();
    for (const k of ['owner', 'link', 'epoch']) this.meta.delete(k);
  }
}
