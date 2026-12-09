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
