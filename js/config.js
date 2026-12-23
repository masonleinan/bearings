// Where the sync server is: the Cloudflare Worker in server/, which Cloudflare deploys from this
// repository. Its address also has to be in connect-src in index.html.
//
// A local copy (python tools/serve.py) uses the stand-in built into that server instead, unless
// the address has ?live in it. That tries the real server before publishing; it only accepts
// local copies on port 5173.

export const LIVE_SYNC_URL = 'https://bearings-sync.coral-beacon-9055.workers.dev/sync';

const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const live = !LOCAL || new URLSearchParams(location.search).has('live');

export const SYNC_URL = live ? LIVE_SYNC_URL : `${location.origin}/sync`;

// Google Calendar: the "Bearings web" sign-in key in the Bearings Google Cloud project. A client ID
// isn't a secret; Google only lets it sign in from the addresses listed on it (the live site and
// the local copies on port 5180). Bearings uses no client secret.
export const GOOGLE_CLIENT_ID = '701487944079-njlaujtin02ukhrkqqvbc1te0gsav9r0.apps.googleusercontent.com';
export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
// Bank alerts: read-only Gmail. (The narrower "metadata" access leaves out the preview line and
// the body, where the amount is.) Bearings only opens mail with the Bearings label.
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
