// Where the Loot Council's officer edits are kept: one Redis hash with a field per edit, so
// two officers changing different things never overwrite each other. On Vercel that's Upstash
// (connected in the Vercel dashboard, which sets its address and token); on a computer
// (scripts/serve.mjs) a local file. Values are JSON strings.

import fs from 'node:fs/promises';

const HASH = 'loot';

// The store, or null when none is set up (the page then shows the Loot Council read-only)
export function lootStore(env = process.env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return upstash(url, token);
  if (env.LOOT_STORE_FILE) return fileStore(env.LOOT_STORE_FILE);
  return null;
}

// Upstash's REST API: one command per request, as a JSON array
function upstash(url, token) {
  const command = async (...args) => {
    const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(args) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) throw new Error(`Upstash: ${body.error || res.status}`);
    return body.result;
  };
  return {
    async all() {
      const flat = (await command('HGETALL', HASH)) || [];
      const out = {};
      for (let i = 0; i < flat.length; i += 2) out[flat[i]] = flat[i + 1];
      return out;
    },
    set: (field, value) => command('HSET', HASH, field, value),
    del: (field) => command('HDEL', HASH, field),
    // A heartbeat, so Upstash sees the database in use (api/keepalive.mjs): a write, its own key
    // beside the edits, as a read may not count (on Supabase, a daily read didn't)
    touch: (at) => command('SET', `${HASH}:alive`, at),
  };
}

// A JSON file, written whole; one change at a time, so quick clicks don't lose one
function fileStore(file) {
  let queue = Promise.resolve();
  const read = () => fs.readFile(file, 'utf8').then(JSON.parse, () => ({}));
  const change = (fn) => (queue = queue.then(async () => {
    const all = await read();
    fn(all);
    await fs.writeFile(file, JSON.stringify(all, null, 1));
  }));
  return {
    all: read,
    set: (field, value) => change((all) => { all[field] = value; }),
    del: (field) => change((all) => { delete all[field]; }),
    touch: async () => {},
  };
}
