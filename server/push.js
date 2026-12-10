// Web Push, the way browsers receive notifications while a site is closed. Used by the sync
// server to send reminders; tests.js checks it against the example in RFC 8291.
//
// Each browser that turns on notifications gets an address at its push service (Google's for
// Chrome and Edge, Apple's for an iPhone) and a public key. A message to it is encrypted for
// that key (RFC 8291), so the push service only carries it. The server proves who it is with a
// signed note (VAPID, RFC 8292) using a key pair of its own, made the first time it's needed.
//
// Only WebCrypto, so it runs the same on Cloudflare and in the browser.

const enc = new TextEncoder();

export function b64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(text) {
  const s = String(text).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

// A P-256 private key from its raw 32 bytes and the matching 65-byte public key.
function privateJwk(d, pub, alg) {
  return {
    kty: 'EC', crv: 'P-256', d: b64url(d), x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)), ext: true,
    ...(alg ? { alg } : {}),
  };
}

/* ---------- The server's own key pair (VAPID) ---------- */

// { publicKey: b64url of the 65-byte key browsers are given, privateJwk }
export async function newVapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: b64url(pub), privateJwk: { kty: jwk.kty, crv: jwk.crv, d: jwk.d, x: jwk.x, y: jwk.y } };
}

// The Authorization header for one push service. contact: a mailto: or https: address that says
// whose server this is.
export async function vapidHeader(endpoint, keys, contact, now = Date.now()) {
  const header = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 3600,
    sub: contact,
  })));
  const key = await crypto.subtle.importKey('jwk', { ...keys.privateJwk, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64url(sig)}, k=${keys.publicKey}`;
}

/* ---------- Encrypting a message for one browser (RFC 8291) ---------- */

// sub: { p256dh, auth } as the browser gave them (b64url). Returns the body to send.
// fixed: { privateKey (raw 32 bytes), publicKey (65 bytes), salt } only for checking against the RFC.
export async function encryptFor(sub, plaintext, fixed = null) {
  const uaPublic = fromB64url(sub.p256dh);
  const authSecret = fromB64url(sub.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error('bad-subscription');

  let asPrivate;
  let asPublic;
  if (fixed) {
    asPublic = fixed.publicKey;
    asPrivate = await crypto.subtle.importKey('jwk', privateJwk(fixed.privateKey, asPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  } else {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    asPrivate = pair.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  }
  const salt = fixed ? fixed.salt : crypto.getRandomValues(new Uint8Array(16));

  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asPrivate, 256));

  const prkKey = await hmac(authSecret, shared);
  const ikm = await hmac(prkKey, join(enc.encode('WebPush: info\0'), uaPublic, asPublic, [1]));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, join(enc.encode('Content-Encoding: aes128gcm\0'), [1]))).slice(0, 16);
  const nonce = (await hmac(prk, join(enc.encode('Content-Encoding: nonce\0'), [1]))).slice(0, 12);

  const body = typeof plaintext === 'string' ? enc.encode(plaintext) : plaintext;
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  // One record, ended with the 0x02 delimiter that marks it as the last.
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, join(body, [2])));

  const rs = 4096;
  const head = join(salt, [(rs >>> 24) & 255, (rs >>> 16) & 255, (rs >>> 8) & 255, rs & 255], [asPublic.length], asPublic);
  return join(head, ct);
}

// The other side, for the checks: what the browser does with a message.
export async function decryptAs(uaPrivateRaw, sub, message) {
  const uaPublic = fromB64url(sub.p256dh);
  const authSecret = fromB64url(sub.auth);
  const salt = message.slice(0, 16);
  const idlen = message[20];
  const asPublic = message.slice(21, 21 + idlen);
  const ct = message.slice(21 + idlen);
  const priv = await crypto.subtle.importKey('jwk', privateJwk(uaPrivateRaw, uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, priv, 256));
  const prkKey = await hmac(authSecret, shared);
  const ikm = await hmac(prkKey, join(enc.encode('WebPush: info\0'), uaPublic, asPublic, [1]));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, join(enc.encode('Content-Encoding: aes128gcm\0'), [1]))).slice(0, 16);
  const nonce = (await hmac(prk, join(enc.encode('Content-Encoding: nonce\0'), [1]))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, ct));
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--; // padding
  return new TextDecoder().decode(plain.slice(0, end));
}

/* ---------- Sending ---------- */

// Returns { result, status, reason }: result is 'ok', 'gone' (the browser turned notifications
// off; forget this address) or 'failed'; status and reason are what the push service said.
export async function sendPush(sub, payload, keys, contact, fetcher = fetch) {
  let body;
  try {
    body = await encryptFor(sub, payload);
  } catch {
    return { result: 'gone', status: 0, reason: 'bad-subscription' };
  }
  try {
    const res = await fetcher(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: await vapidHeader(sub.endpoint, keys, contact),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '3600',
        Urgency: 'high',
      },
      body,
    });
    let reason = '';
    if (!res.ok) {
      try {
        reason = (await res.text()).slice(0, 200);
      } catch {
        // No words came back.
      }
    }
    const result = res.status === 404 || res.status === 410 ? 'gone' : res.ok ? 'ok' : 'failed';
    return { result, status: res.status, reason };
  } catch (err) {
    return { result: 'failed', status: 0, reason: String(err?.message || err).slice(0, 200) };
  }
}

// Push services Bearings sends to. Anything else is turned away, so the server can't be used to
// send requests to other sites.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/];
export function pushHostOk(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}
