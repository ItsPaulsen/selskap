// The Loot Council's officer edits (loot.js): GET returns them all, POST changes one
// ({ field, value }, or value null to remove it). Officers only: requests carry a token derived
// from the officer password (officer-auth.mjs), which this derives from OFFICER_PASSWORD and
// compares. The edits are kept in Upstash on Vercel (api/_loot-store.mjs).
//
// Vercel needs OFFICER_PASSWORD in its environment variables too (the same as the GitHub
// secret), and an Upstash database connected to the project with the prefix KV, in Frankfurt
// like the functions (vercel.json "regions"), so each edit isn't a trip across the Atlantic.

import { webcrypto, timingSafeEqual } from 'node:crypto';
import { lootStore } from './_loot-store.mjs';
import { authToken } from '../site/officer-auth.mjs';
import { validEdit, validField } from '../site/loot-rules.mjs';

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

// The expected token, worked out once per password (it takes a moment)
let expected = null;
function expectedToken(password) {
  if (expected?.password !== password) {
    expected = {
      password,
      token: webcrypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
        .then((base) => authToken(webcrypto.subtle, base)),
    };
  }
  return expected.token;
}

// Null when the request may go on, or the response refusing it. Running locally without the
// password (scripts/serve.mjs sets LOOT_DEV_OPEN), anyone on this computer may edit
async function refuse(request, env) {
  if (env.LOOT_DEV_OPEN && !env.OFFICER_PASSWORD) return null;
  if (!env.OFFICER_PASSWORD) return json(503, { error: 'OFFICER_PASSWORD is not set' });
  const sent = Buffer.from((request.headers.get('authorization') || '').replace(/^Bearer /, ''));
  const want = Buffer.from(await expectedToken(env.OFFICER_PASSWORD));
  return sent.length === want.length && timingSafeEqual(sent, want) ? null : json(401, { error: 'Wrong password' });
}

async function read(request, env) {
  const denied = await refuse(request, env);
  if (denied) return denied;
  const store = lootStore(env);
  if (!store) return json(503, { error: 'No store' });
  const edits = {};
  for (const [field, value] of Object.entries(await store.all())) {
    try {
      edits[field] = JSON.parse(value);
    } catch {
      // Not ours (written by hand?): left out
    }
  }
  return json(200, { edits });
}

async function write(request, env) {
  const denied = await refuse(request, env);
  if (denied) return denied;
  const store = lootStore(env);
  if (!store) return json(503, { error: 'No store' });
  const { field, value } = await request.json().catch(() => ({}));
  if (typeof field !== 'string' || !validField(field)) return json(400, { error: 'Unknown field' });
  if (value == null) await store.del(field);
  else if (validEdit(field, value)) await store.set(field, JSON.stringify(value));
  else return json(400, { error: 'Invalid value' });
  return json(200, { ok: true });
}

// Vercel calls these with the request (and a context of its own, so the environment isn't a
// parameter); handle() takes it explicitly, for the tests
export const handle = (method, request, env) => (method === 'POST' ? write : read)(request, env);
export const GET = (request) => read(request, process.env);
export const POST = (request) => write(request, process.env);
