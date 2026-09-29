// Fetches the guild roster and gear from the Battle.net API
// and writes a slimmed-down data/roster.json for the dashboard.
// Run: CLIENT_ID=xxx CLIENT_SECRET=yyy node scripts/fetch.mjs

import fs from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const cfg = JSON.parse(await fs.readFile(new URL('config.json', root), 'utf8'));
const outFile = new URL('data/roster.json', root);

const { CLIENT_ID, CLIENT_SECRET } = process.env;
if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('Missing CLIENT_ID or CLIENT_SECRET environment variables.');
  process.exit(1);
}

const HOST = `https://${cfg.region}.api.blizzard.com`;
const QS = `namespace=${cfg.namespace}&locale=${cfg.locale}`;
const CONCURRENCY = 8;

async function getToken() {
  const res = await fetch('https://oauth.battle.net/token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(`Token request failed with status ${res.status}`);
  return (await res.json()).access_token;
}

const token = await getToken();

async function api(path, attempt = 1) {
  const res = await fetch(`${HOST}${path}?${QS}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 429 && attempt <= 5) {
    await new Promise((r) => setTimeout(r, 1000 * attempt));
    return api(path, attempt + 1);
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${path} failed with status ${res.status}`);
  return res.json();
}

// Run async tasks with a concurrency limit
async function pool(items, fn) {
  const results = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}

function slimItem(it) {
  const permanent = (it.enchantments || []).find((e) => e.enchantment_slot?.type === 'PERMANENT');
  const temporary = (it.enchantments || [])
    .filter((e) => e.enchantment_slot?.type === 'TEMPORARY')
    .map((e) => e.display_string)
    .filter(Boolean);
  return {
    slot: it.slot?.type,
    id: it.item?.id,
    name: it.name,
    quality: it.quality?.type,
    itemClass: it.item_class?.id,
    subclass: it.item_subclass?.name,
    enchant: permanent ? (permanent.display_string || 'Enchanted').replace(/^Enchanted:\s*/, '') : null,
    runes: temporary,
    set: it.set?.display_string || null,
  };
}

console.log(`Fetching roster for ${cfg.guild} on ${cfg.realm}...`);
const roster = await api(`/data/wow/guild/${cfg.realm}/${cfg.guild}/roster`);
if (!roster) throw new Error('Guild not found. Check realm, guild and namespace in config.json.');

const members = roster.members.map((m) => {
  const c = m.character;
  // The API already gives us a URL-safe name in the character link
  const slug = new URL(c.key.href).pathname.split('/').pop();
  return {
    name: c.name,
    slug,
    level: c.level,
    classId: c.playable_class?.id,
    raceId: c.playable_race?.id,
    rank: m.rank,
  };
});

const geared = members.filter((m) => m.level >= cfg.gearMinLevel);
console.log(`${members.length} members, fetching gear for ${geared.length}...`);

// Spec = the talent tree with the most points in the active talent group
function slimSpec(res) {
  const groups = res?.specialization_groups || [];
  const group = groups.find((g) => g.is_active) || groups[0];
  const trees = (group?.specializations || []).map((t) => ({
    name: t.specialization_name,
    points: t.spent_points || 0,
  }));
  if (!trees.some((t) => t.points > 0)) return null;
  const top = trees.reduce((a, b) => (b.points > a.points ? b : a));
  return { name: top.name, points: trees.map((t) => t.points).join('/') };
}

let loggedSpec = false;
await pool(geared, async (m) => {
  try {
    const eq = await api(`/profile/wow/character/${cfg.realm}/${m.slug}/equipment`);
    m.gear = eq ? eq.equipped_items.map(slimItem) : null;
  } catch (err) {
    console.warn(`Skipped ${m.name}: ${err.message}`);
    m.gear = null;
  }
  try {
    const sp = await api(`/profile/wow/character/${cfg.realm}/${m.slug}/specializations`);
    if (sp && !loggedSpec) {
      loggedSpec = true;
      console.log('Spec sample:', JSON.stringify(sp).slice(0, 1500));
    }
    m.spec = slimSpec(sp);
  } catch (err) {
    console.warn(`No spec for ${m.name}: ${err.message}`);
    m.spec = null;
  }
});

members.sort((a, b) => a.name.localeCompare(b.name));

// Only write if something changed, so we don't commit (and redeploy) every hour
let previous = null;
try {
  previous = JSON.parse(await fs.readFile(outFile, 'utf8'));
} catch {}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
if (previous && same(previous.members, members) && same(previous.rankNames, cfg.rankNames || {})) {
  console.log('No changes since last run.');
  process.exit(0);
}

const out = {
  updatedAt: new Date().toISOString(),
  guild: { name: roster.guild.name, realm: roster.guild.realm.name, faction: roster.guild.faction?.name },
  rankNames: cfg.rankNames || {},
  gearMinLevel: cfg.gearMinLevel,
  members,
};

await fs.writeFile(outFile, JSON.stringify(out, null, 1));
console.log('Wrote data/roster.json');
