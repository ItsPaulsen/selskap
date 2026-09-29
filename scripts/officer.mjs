// Officer-only stats: last login and gear progress over time.
//
// Everything here is encrypted with OFFICER_PASSWORD (a GitHub secret) before it is
// written, because the site is static and every file in the repo is public. The page
// asks for the same password and decrypts in the browser (see app.js).
//
//   data/officer.enc.json  what the page shows (small, recomputed every run)
//   data/history.enc.json  one snapshot per day per character, kept HISTORY_DAYS
//
// Both use the same format: PBKDF2-SHA256 (250k rounds, random salt) -> AES-256-GCM.

import fs from 'node:fs/promises';
import { webcrypto as crypto } from 'node:crypto';

const HISTORY_DAYS = 45;
const ITERATIONS = 250000;
const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (buf) => Buffer.from(buf).toString('base64');
const unb64 = (s) => Buffer.from(s, 'base64');

async function key(password, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encrypt(password, value) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(password, salt), enc.encode(JSON.stringify(value)));
  return { v: 1, iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(data) };
}

async function decrypt(password, box) {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: unb64(box.iv) },
    await key(password, unb64(box.salt)),
    unb64(box.data)
  );
  return JSON.parse(dec.decode(plain));
}

// Read and decrypt a file; null if it's missing or was made with another password
async function readBox(file, password) {
  try {
    return await decrypt(password, JSON.parse(await fs.readFile(file, 'utf8')));
  } catch {
    return null;
  }
}

// Only rewrite when the content changed: a fresh salt/IV would otherwise make the
// file differ every run and trigger a commit and redeploy each hour
async function writeBox(file, password, value, previous) {
  if (previous && JSON.stringify(previous) === JSON.stringify(value)) return false;
  await fs.writeFile(file, JSON.stringify(await encrypt(password, value)));
  return true;
}

const day = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => day(new Date(Date.now() - n * 864e5));

// members: the public roster; logins: { slug: last_login_timestamp } from the profiles
export async function updateOfficerData(members, logins, dataDir) {
  const password = process.env.OFFICER_PASSWORD;
  if (!password) {
    console.log('OFFICER_PASSWORD not set, skipping officer data.');
    return;
  }
  const historyFile = new URL('history.enc.json', dataDir);
  const officerFile = new URL('officer.enc.json', dataDir);

  // History: { days: { 'YYYY-MM-DD': { slug: { ilvl, items: [ids] } } } }, one per day
  const oldHistory = await readBox(historyFile, password);
  const history = structuredClone(oldHistory || { days: {} });
  const today = day(new Date());
  history.days[today] = Object.fromEntries(
    members.filter((m) => m.gear).map((m) => [m.slug, { ilvl: m.ilvl ?? null, items: m.gear.map((g) => g.id) }])
  );
  const cutoff = daysAgo(HISTORY_DAYS);
  for (const d of Object.keys(history.days)) if (d < cutoff) delete history.days[d];

  // The oldest snapshot on or after a date (so "7 days" still works while history is young)
  const dates = Object.keys(history.days).sort();
  const since = (n) => dates.find((d) => d >= daysAgo(n));
  const items = new Map(members.flatMap((m) => m.gear || []).map((g) => [g.id, g]));

  const stats = {};
  for (const m of members) {
    if (!m.gear) continue;
    const row = { lastLogin: logins[m.slug] ?? null };
    for (const n of [7, 30]) {
      const then = history.days[since(n)]?.[m.slug];
      row[`ilvl${n}`] = then && m.ilvl != null && then.ilvl != null ? m.ilvl - then.ilvl : null;
    }
    // Items worn now that weren't in the 30-day-old snapshot
    const then30 = history.days[since(30)]?.[m.slug];
    row.newItems = then30
      ? m.gear.filter((g) => !then30.items.includes(g.id)).map((g) => ({ id: g.id, name: items.get(g.id)?.name, quality: g.quality, icon: g.icon }))
      : [];
    row.since = since(30) || today;
    stats[m.slug] = row;
  }

  const oldOfficer = await readBox(officerFile, password);
  const wroteHistory = await writeBox(historyFile, password, history, oldHistory);
  const wroteOfficer = await writeBox(officerFile, password, { stats }, oldOfficer);
  console.log(`Officer data: history ${wroteHistory ? 'updated' : 'unchanged'}, stats ${wroteOfficer ? 'updated' : 'unchanged'} (${dates.length} day(s) of history).`);
}
