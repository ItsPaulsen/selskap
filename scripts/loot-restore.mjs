// Puts the backup (site/data/loot-edits.enc.json, scripts/loot-backup.mjs) back into the Loot Council's
// Upstash database: every edit in it is written back; edits made since are left as they are.
// Run it on your own computer, with the values typed in, never pasted into a chat:
//
//   read -s OFFICER_PASSWORD; export OFFICER_PASSWORD
//   read -s KV_REST_API_URL; export KV_REST_API_URL
//   read -s KV_REST_API_TOKEN; export KV_REST_API_TOKEN     (the full token, not the read-only one)
//   node scripts/loot-restore.mjs            (says what it would write)
//   node scripts/loot-restore.mjs --write    (writes it)

import fs from 'node:fs/promises';
import { decrypt } from './officer.mjs';

const { OFFICER_PASSWORD: password, KV_REST_API_URL: url, KV_REST_API_TOKEN: token } = process.env;
if (!password || !url || !token) {
  console.error('Set OFFICER_PASSWORD, KV_REST_API_URL and KV_REST_API_TOKEN first (see the top of this file).');
  process.exit(1);
}
const box = JSON.parse(await fs.readFile(new URL('../site/data/loot-edits.enc.json', import.meta.url), 'utf8'));
const { edits } = await decrypt(password, box);
const fields = Object.entries(edits);
console.log(`The backup has ${fields.length} edits.`);
if (!process.argv.includes('--write')) {
  console.log('Nothing written. Run again with --write to put them back.');
  process.exit(0);
}
if (fields.length) {
  const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(['HSET', 'loot', ...fields.flat()]) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(`Upstash: ${body.error || res.status}`);
}
console.log(`Written back: ${fields.length} edits.`);
