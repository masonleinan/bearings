# Bearings

A personal tool for getting your bearings each day: what's happening now, what's next,
and what still needs a time.

Bearings runs entirely in the browser. Tasks and events are stored on the device you use
it on; this site only serves the app.

Run it locally with `python tools/serve.py 5173`, then open http://localhost:5173.
The logic and encryption checks are at `tests.html`.

## How your data is protected

- Every record is encrypted with AES-GCM-256 before it's written to the browser's storage.
  The record's store and id are bound to it, so records can't be swapped around.
- One random key encrypts everything. That key is only ever stored wrapped (encrypted) by:
  your passphrase (PBKDF2-SHA-256, 600,000 rounds, random salt), your recovery key
  (160 random bits, shown once), and optionally a passkey on the device
  (Face ID, Touch ID or Windows Hello, through the WebAuthn PRF extension).
- The key lives only in memory while Bearings is unlocked. Locking, closing the app,
  or going unused for the chosen time clears it.
- Backups are the same encrypted records and wrapped keys, so a backup file is as
  safe as the device's own copy.
- The page's content security policy refuses scripts, styles and connections from any
  other site. There are no analytics or third-party requests.
