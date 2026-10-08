// Keeps the Loot Council's Upstash database awake. Upstash archives a free database after 14
// days without a command, and between raids nobody may open the Loot Council for that long:
// Vercel calls this once a day (vercel.json "crons") and it sends the database one cheap command.
//
// Only Vercel's cron may call it: Vercel sends "Authorization: Bearer <CRON_SECRET>" when the
// project has CRON_SECRET in its environment variables (any long random string), so nobody else
// can spend the database's free commands through it.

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
  return json(200, { ok: true, edits: await store.touch() });
}

export const GET = (request) => handle(request, process.env);
