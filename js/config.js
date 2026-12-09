// Where the sync server is. A local copy (python tools/serve.py) uses the stand-in built into
// that server. The live site uses the Cloudflare Worker in server/; empty means sync isn't
// offered there yet. The server's address also has to be in connect-src in index.html.

const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);

export const SYNC_URL = LOCAL ? `${location.origin}/sync` : '';
