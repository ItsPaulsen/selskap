// Keeps the Loot Council's Upstash database awake. Upstash archives a free database after 14
// days without a command, and between raids nobody may open the Loot Council for that long, so
// this writes a heartbeat (the time) to it once a day. Called twice over: by Vercel's cron
// (vercel.json "crons") and by a GitHub Action (.github/workflows/keepalive.yml), which opens an
// issue when it fails, so it can't stop without anyone knowing.
//
// Only those may call it: Vercel's cron sends "Authorization: Bearer <CRON_SECRET>" when the
// project has CRON_SECRET in its environment variables (any long random string), and the
// GitHub Action sends the same from its secret of that name, so nobody else can spend the
// database's free commands through it.

import { lootStore } from './_loot-store.mjs';

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function handle(request, env) {
  if (!env.CRON_SECRET) return json(503, { error: 'CRON_SECRET is not set' });
  if (request.headers.get('authorization') !== `Bearer ${env.CRON_SECRET}`) return json(401, { error: 'Not the cron' });
  const store = lootStore(env);
  if (!store) return json(503, { error: 'No store' });
  const at = new Date().toISOString();
  await store.touch(at);
  return json(200, { ok: true, at });
}

export const GET = (request) => handle(request, process.env);
