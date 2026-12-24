// Encryption for everything Bearings stores, using the browser's built-in Web Crypto.
//
// One random master key encrypts every record (AES-GCM, 256-bit). The master key is never
// stored as-is, only "wrapped" (encrypted) by other keys:
//   - a key made from your passphrase (PBKDF2-SHA-256, 600,000 rounds, random salt)
//   - your recovery key (160 random bits, shown to you once)
//   - optionally, Face ID / Touch ID / Windows Hello, through a passkey's PRF secret
// Any one of them unlocks the master key. Without one, the data can't be read.

const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;

export const PBKDF2_ROUNDS = 600000;

export const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

export function toB64(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/* ---------- Passphrases ---------- */

// Passphrases people often pick. A backup file can be guessed at offline, as fast as a computer
// can go, so these and other easy patterns are turned away when a passphrase is set.
const COMMON = ['password', 'passphrase', 'passcode', 'qwerty', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'letmein',
  'iloveyou', 'welcome', 'admin', 'bearings', 'monkey', 'dragon', 'football', 'baseball', 'basketball', 'soccer',
  'sunshine', 'princess', 'shadow', 'superman', 'batman', 'master', 'trustno', 'secret', 'changeme', 'abc', 'test',
  'please', 'login', 'summer', 'winter', 'spring', 'autumn', 'love', 'hello', 'number', 'default'];
const BY_LENGTH = [...COMMON].sort((a, b) => b.length - a.length);
const SWAPS = { '@': 'a', 4: 'a', 0: 'o', 1: 'i', 3: 'e', $: 's', 5: 's', 7: 't' };
const RUNS = ['abcdefghijklmnopqrstuvwxyz', '01234567890', 'qwertyuiopasdfghjklzxcvbnm'];

// Why a passphrase is easy to guess, or '' when it isn't.
export function weakPassphrase(text) {
  const p = String(text).normalize('NFKC').toLowerCase();
  if (new Set(p).size < 5) return 'It uses too few different characters.';
  if (/^\d+$/.test(p.replace(/[\s\-./]/g, ''))) return "Numbers alone are easy to guess.";
  if (/^(.{1,6})\1+.{0,3}$/.test(p)) return 'It repeats itself.';
  const bare = p.replace(/[^a-z0-9]/g, '');
  const runOf = (str) => RUNS.some((r) => r.includes(str) || [...r].reverse().join('').includes(str));
  if (bare.length >= 6 && runOf(bare)) return 'It follows the keyboard or the alphabet.';
  const common = (text) => {
    const words = text.replace(/[^\p{L}]+/gu, ' ').trim().split(' ').filter(Boolean);
    const rest = words.map((w) => BY_LENGTH.reduce((left, c) => left.split(c).join(''), w));
    if (words.length && words.every((w, i) => /^[a-z]{0,2}$/.test(rest[i]) || runOf(w))) return true;
    return rest.join('') !== words.join('') && rest.join('').length < 5; // hardly anything else in it
  };
  // P@ssw0rd reads as password: the usual swaps are the first thing a guesser tries.
  const plain = p.replace(/[@4013$57]/g, (c) => SWAPS[c]);
  if (common(p) || common(plain)) return "It's built from a very common passphrase.";
  const only = new Set(p.replace(/[^\p{L}\p{M}]+/gu, ' ').trim().split(' '));
  if (only.size === 1 && [...only][0] && [...only][0].length <= 3) return "It's one short word with numbers or signs around it.";
  const core = p.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
  if (/^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]{1,8}$/u.test(core.replace(/[@4013$57]/g, (c) => SWAPS[c]))) return "It's one word with numbers or signs around it.";
  return '';
}

/* ---------- Keys ---------- */

export const newMasterKey = () =>
  subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);

const WRAP_KEY = { name: 'AES-GCM', length: 256 };

export async function passphraseKey(passphrase, salt, rounds = PBKDF2_ROUNDS) {
  const base = await subtle().importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base, WRAP_KEY, false, ['wrapKey', 'unwrapKey']);
}

// For high-entropy secrets (the recovery key, a passkey's PRF output).
export async function secretKey(bytes, purpose) {
  const base = await subtle().importKey('raw', bytes, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('bearings'), info: enc.encode(purpose) },
    base, WRAP_KEY, false, ['wrapKey', 'unwrapKey'],
  );
}

export async function wrap(masterKey, wrappingKey) {
  const iv = randomBytes(12);
  const key = await subtle().wrapKey('raw', masterKey, wrappingKey, { name: 'AES-GCM', iv });
  return { iv: toB64(iv), key: toB64(key) };
}

// Throws if the wrapping key is wrong: AES-GCM checks that nothing was altered.
export async function unwrap(wrapped, wrappingKey) {
  return subtle().unwrapKey(
    'raw', fromB64(wrapped.key), wrappingKey, { name: 'AES-GCM', iv: fromB64(wrapped.iv) },
    { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'],
  );
}

/* ---------- Records ---------- */

// The store and id are bound to the ciphertext, so a record can't be swapped for another.
const label = (store, id) => enc.encode(`${store}:${id}`);

export async function seal(masterKey, store, record) {
  const iv = randomBytes(12);
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: label(store, record.id) }, masterKey, enc.encode(JSON.stringify(record)),
  );
  return { id: record.id, iv: toB64(iv), ct: toB64(ct) };
}

export async function open(masterKey, store, box) {
  const pt = await subtle().decrypt(
    { name: 'AES-GCM', iv: fromB64(box.iv), additionalData: label(store, box.id) }, masterKey, fromB64(box.ct),
  );
  const record = JSON.parse(dec.decode(pt));
  if (!record || record.id !== box.id) throw new Error('Record does not match its id');
  return record;
}

/* ---------- Sync ---------- */

// Raw bytes from a secret, for a given purpose (HKDF-SHA-256).
export async function deriveBytes(bytes, purpose, length = 32) {
  const base = await subtle().importKey('raw', bytes, 'HKDF', false, ['deriveBits']);
  const bits = await subtle().deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('bearings'), info: enc.encode(purpose) }, base, length * 8,
  );
  return new Uint8Array(bits);
}

export const toB64url = (buf) => toB64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// The token that proves to the sync server this is the Bearings that claimed it.
// It comes from the master key, so every linked device has the same one and none is stored.
export async function syncToken(masterKey) {
  const raw = new Uint8Array(await subtle().exportKey('raw', masterKey));
  return toB64url(await deriveBytes(raw, 'sync-token'));
}

// A link code: 16 characters, good once for a few minutes, for adding a device.
// The new device gets Bearings' wrapped keys with it, which still need the passphrase
// or recovery key. The server only sees a hash of a proof made from the code. It's 80 random bits,
// so whoever runs the server can't find the code by trying them all.
const LINK_LENGTH = 16;

export function newLinkCode() {
  // 256 is a multiple of 32, so each character is equally likely.
  const chars = Array.from(randomBytes(LINK_LENGTH), (b) => B32[b & 31]).join('');
  return chars.match(/.{4}/g).join('-');
}

export function parseLinkCode(text) {
  const clean = String(text).toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return new RegExp(`^[0-9A-HJKMNP-TV-Z]{${LINK_LENGTH}}$`).test(clean) ? clean : null;
}

const boxKey = async (bytes, purpose) =>
  subtle().importKey('raw', await deriveBytes(bytes, purpose), 'AES-GCM', false, ['encrypt', 'decrypt']);

// Seals a value with a key made from a secret, for a given purpose, and opens it again.
async function sealBox(bytes, purpose, name, value) {
  const iv = randomBytes(12);
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(name) }, await boxKey(bytes, purpose), enc.encode(JSON.stringify(value)),
  );
  return { iv: toB64(iv), ct: toB64(ct) };
}

async function openBox(bytes, purpose, name, { iv, ct }) {
  const pt = await subtle().decrypt(
    { name: 'AES-GCM', iv: fromB64(iv), additionalData: enc.encode(name) }, await boxKey(bytes, purpose), fromB64(ct),
  );
  return JSON.parse(dec.decode(pt));
}

export async function linkProof(code) {
  return toB64url(await deriveBytes(enc.encode(code), 'link-proof'));
}

export async function sealLink(code, value) {
  return { proof: await linkProof(code), ...(await sealBox(enc.encode(code), 'link-key', 'bearings-link', value)) };
}

export const openLink = (code, box) => openBox(enc.encode(code), 'link-key', 'bearings-link', box);

// The box the wrapped keys travel in, so a new passphrase or recovery key reaches every linked
// device (keys.js). Its secret comes from the master key, so linked devices have the same one. Each
// keeps it, so it can look in the box while locked. It opens nothing else: the keys inside are still
// wrapped, and the master key can't be worked back from it.
export async function keyBoxSecret(masterKey) {
  const raw = new Uint8Array(await subtle().exportKey('raw', masterKey));
  return toB64(await deriveBytes(raw, 'key-box'));
}

// Shows the server that whoever asks for the box has its secret, without saying what it is.
export const keyBoxProof = async (secret) => toB64url(await deriveBytes(fromB64(secret), 'key-box-proof'));
export const sealKeyBox = (secret, value) => sealBox(fromB64(secret), 'key-box-key', 'bearings-keys', value);
export const openKeyBox = (secret, box) => openBox(fromB64(secret), 'key-box-key', 'bearings-keys', box);

// A small secret kept next to the wrapped keys, sealed with the master key: what a new master key
// still needs from the one before it (store.js). name: what it's for.
const rawKey = async (masterKey) => new Uint8Array(await subtle().exportKey('raw', masterKey));
export const sealSecret = async (masterKey, name, text) => sealBox(await rawKey(masterKey), 'kept-secrets', name, text);
export const openSecret = async (masterKey, name, box) => openBox(await rawKey(masterKey), 'kept-secrets', name, box);

// The code for taking the sync server back when no device can open Bearings any more: 120 random bits.
export const newResetCode = () => formatRecovery(randomBytes(15));

/* ---------- Record ids from content ---------- */

// The secret for making record ids out of what a record is. It's worked out from the first master
// key. When that key is replaced the secret stays, or every bank transaction and bill reminder
// would get a new id and come in twice.
export const recordIdSecret = async (masterKey) => toB64(await deriveBytes(await rawKey(masterKey), 'record-ids'));

// The key made from it (HMAC-SHA-256).
export const recordIdKey = (secret) =>
  subtle().importKey('raw', fromB64(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

// 128 bits of the keyed hash, as 22 url-safe characters.
export async function recordId(idKey, text) {
  const mac = await subtle().sign('HMAC', idKey, enc.encode(text));
  return toB64url(new Uint8Array(mac).slice(0, 16));
}

/* ---------- Recovery key ---------- */

// Crockford base32: no I, L, O or U, so it's hard to misread when typed back in.
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function formatRecovery(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g).join('-');
}

export function parseRecovery(text) {
  const clean = String(text).toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (!/^[0-9A-HJKMNP-TV-Z]{32}$/.test(clean)) return null;
  const out = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/* ---------- Face ID / Touch ID / Windows Hello ---------- */

export async function deviceUnlockPossible() {
  try {
    return !!globalThis.PublicKeyCredential && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

export function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return 'Face ID';
  if (/Macintosh/.test(ua)) return 'Touch ID';
  if (/Windows/.test(ua)) return 'Windows Hello';
  return 'this device';
}

// Creates a passkey for Bearings on this device and returns its PRF secret.
// Throws Error('no-prf') when the browser can't give Bearings a secret from it.
export async function createDeviceSecret() {
  const prfSalt = randomBytes(32);
  const cred = await navigator.credentials.create({
    publicKey: {
      rp: { name: 'Bearings' },
      user: { id: randomBytes(16), name: 'Bearings', displayName: 'Bearings' },
      challenge: randomBytes(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      extensions: { prf: { eval: { first: prfSalt } } },
    },
  });
  const ext = cred.getClientExtensionResults?.() || {};
  if (ext.prf && ext.prf.enabled === false) throw new Error('no-prf');
  const credentialId = new Uint8Array(cred.rawId);
  const first = ext.prf?.results?.first;
  const secret = first ? new Uint8Array(first) : await deviceSecret(credentialId, prfSalt);
  return { credentialId: toB64(credentialId), prfSalt: toB64(prfSalt), secret };
}

export async function deviceSecret(credentialId, prfSalt) {
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      allowCredentials: [{ type: 'public-key', id: credentialId }],
      userVerification: 'required',
      extensions: { prf: { eval: { first: prfSalt } } },
    },
  });
  const first = assertion.getClientExtensionResults?.().prf?.results?.first;
  if (!first) throw new Error('no-prf');
  return new Uint8Array(first);
}
