// Bearings' sync server on Cloudflare's free plan. Cloudflare deploys it from this folder
// whenever the GitHub repository changes.
//
// The Worker answers the browser and hands each request to one Durable Object, which keeps
// the encrypted records in its own small SQLite database and handles one request at a time.
// What each request does is in core.js.

import { DurableObject } from 'cloudflare:workers';
import { handle } from './core.js';

// Pages that may talk to this server: the live site, and local copies for testing.
const ORIGINS = ['https://masonleinan.github.io', 'http://localhost:5173', 'http://127.0.0.1:5173'];

class SqlDb {
  constructor(storage) {
    this.storage = storage;
    this.sql = storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS records (s TEXT NOT NULL, id TEXT NOT NULL, iv TEXT NOT NULL, ct TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (s, id))',
    );
    this.sql.exec('CREATE INDEX IF NOT EXISTS records_by_seq ON records (seq)');
  }

  getMeta(k) {
    const rows = this.sql.exec('SELECT v FROM meta WHERE k = ?', k).toArray();
    return rows.length ? rows[0].v : null;
  }

  setMeta(k, v) {
    if (v == null) this.sql.exec('DELETE FROM meta WHERE k = ?', k);
    else this.sql.exec('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, String(v));
  }

  lastSeq() {
    return Number(this.getMeta('seq') || 0);
  }

  // All of a push lands, or none of it.
  putRecords(list) {
    return this.storage.transactionSync(() => {
      let seq = this.lastSeq();
      for (const r of list) {
        seq += 1;
        this.sql.exec(
          'INSERT INTO records (s, id, iv, ct, seq) VALUES (?, ?, ?, ?, ?) ON CONFLICT (s, id) DO UPDATE SET iv = excluded.iv, ct = excluded.ct, seq = excluded.seq',
          r.s, r.id, r.iv, r.ct, seq,
        );
      }
      this.setMeta('seq', seq);
      return seq;
    });
  }

  changesSince(since, limit) {
    return this.sql
      .exec('SELECT s, id, iv, ct, seq FROM records WHERE seq > ? ORDER BY seq LIMIT ?', since, limit)
      .toArray()
      .map((r) => ({ s: r.s, id: r.id, iv: r.iv, ct: r.ct, seq: Number(r.seq) }));
  }

  // The sequence number is kept (see core.js).
  clearAll() {
    this.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM records');
      this.sql.exec("DELETE FROM meta WHERE k IN ('owner', 'link', 'epoch')");
    });
  }
}

export class SyncSpace extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = new SqlDb(ctx.storage);
  }

  fetch(request) {
    return handle(request, this.db);
  }
}

function headersFor(origin) {
  const h = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    Vary: 'Origin',
  };
  if (ORIGINS.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'POST';
    h['Access-Control-Allow-Headers'] = 'Content-Type';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

export default {
  async fetch(request, env) {
    const headers = headersFor(request.headers.get('Origin'));
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const { pathname } = new URL(request.url);
    let res;
    if (pathname.startsWith('/sync/')) {
      res = await env.SYNC.get(env.SYNC.idFromName('bearings')).fetch(request);
    } else {
      res = new Response('Bearings sync server. It only stores encrypted data.\n', {
        status: pathname === '/' ? 200 : 404,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
    return out;
  },
};
