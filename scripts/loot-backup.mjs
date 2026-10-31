// A copy of the Loot Council's officer edits (awards, changed targets) in the repo. They live
// only in the Upstash database (api/_loot-store.mjs); everything else on the site can be fetched
// again, these can't. So the hourly fetch reads them with Upstash's read-only token and keeps
// them in site/data/loot-edits.enc.json, encrypted with the officer password like the other officer
// files (the repo is public). Restore with scripts/loot-restore.mjs.
//
// Needs the GitHub secrets KV_REST_API_URL and KV_REST_API_READ_ONLY_TOKEN (from the database's
// page in Vercel: Storage → selskap-loot → .env.local, "Show secret").

import { readBox, writeBox } from './officer.mjs';

const HASH = 'loot';

// The edits as Upstash keeps them: { field: JSON string }
export async function upstashEdits(url, token) {
  const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(['HGETALL', HASH]) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(`Upstash: ${body.error || res.status}`);
  const flat = body.result || [];
  const edits = {};
  for (let i = 0; i < flat.length; i += 2) edits[flat[i]] = flat[i + 1];
  return edits;
}

// Writes the backup when the edits changed. A problem here never fails the run (the roster
// and the officer data matter more): it's a warning in the run's log. readEdits: for the tests
export async function backupLootEdits(dataDir, { env = process.env, readEdits } = {}) {
  const password = env.OFFICER_PASSWORD;
  const url = env.KV_REST_API_URL;
  const token = env.KV_REST_API_READ_ONLY_TOKEN;
  if (!password || !url || !token) {
    console.log('OFFICER_PASSWORD, KV_REST_API_URL or KV_REST_API_READ_ONLY_TOKEN not set, skipping the loot backup.');
    return false;
  }
  const file = new URL('loot-edits.enc.json', dataDir);
  try {
    const old = await readBox(file, [password, env.OFFICER_PASSWORD_PREVIOUS].filter(Boolean));
    const edits = await (readEdits || upstashEdits)(url, token);
    // An empty database where the backup has edits: it was wiped or replaced. Keep the backup,
    // which is what it's for, and say so
    if (!Object.keys(edits).length && Object.keys(old?.value.edits || {}).length) {
      console.log('::warning::The Loot Council database is empty, but the backup has edits: kept the backup. Restore it with scripts/loot-restore.mjs (see README).');
      return false;
    }
    // Re-encrypted when it was opened with the previous password, as the officer files
    const written = await writeBox(file, password, { edits }, old?.current ? old.value : null);
    if (written) console.log(`Loot backup: ${Object.keys(edits).length} edits.`);
    return written;
  } catch (err) {
    console.log(`::warning::Loot backup not updated: ${err.message}`);
    return false;
  }
}
