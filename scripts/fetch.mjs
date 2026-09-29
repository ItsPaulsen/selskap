// Fetches the guild roster and gear from the Battle.net API
// and writes a slimmed-down data/roster.json for the dashboard.
// Run: CLIENT_ID=xxx CLIENT_SECRET=yyy node scripts/fetch.mjs

import fs from 'node:fs/promises';
import { updateOfficerData } from './officer.mjs';

const root = new URL('../', import.meta.url);
const cfg = JSON.parse(await fs.readFile(new URL('config.json', root), 'utf8'));
const outFile = new URL('data/roster.json', root);

const { CLIENT_ID, CLIENT_SECRET } = process.env;
if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('Missing CLIENT_ID or CLIENT_SECRET environment variables.');
  process.exit(1);
}

const HOST = `https://${cfg.region}.api.blizzard.com`;
const STATIC_NS = cfg.namespace.replace(/^profile-/, 'static-');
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

async function api(path, namespace = cfg.namespace, attempt = 1) {
  const res = await fetch(`${HOST}${path}?namespace=${namespace}&locale=${cfg.locale}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 429 && attempt <= 5) {
    await new Promise((r) => setTimeout(r, 1000 * attempt));
    return api(path, namespace, attempt + 1);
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
  return {
    slot: it.slot?.type,
    id: it.item?.id,
    name: it.name,
    quality: it.quality?.type,
    itemClass: it.item_class?.id,
    subclass: it.item_subclass?.name,
    enchant: permanent ? (permanent.display_string || 'Enchanted').replace(/^Enchanted:\s*/, '') : null,
    enchantId: permanent?.enchantment_id || null,
    set: it.set?.display_string || null,
    // A two-hander fills the off hand too, which counts toward average item level
    ...(it.inventory_type?.type === 'TWOHWEAPON' && { twoHand: true }),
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
  // Talent ranks by name, used to tell bear and cat druids apart below
  const ranks = {};
  for (const t of group.specializations) {
    for (const tal of t.talents || []) ranks[tal.spell_tooltip?.spell?.name] = tal.talent_rank || 0;
  }
  trees.sort((a, b) => b.points - a.points);
  return { name: trees[0].name, trees: trees.map((t) => `${t.name} ${t.points}`).join(', '), ranks };
}

// Bear and cat share the Feral Combat tree in Classic. Talents only worth
// taking in one form decide which it is; ties stay Feral.
const BEAR_TALENTS = ['Feral Instinct', 'Thick Hide'];
const CAT_TALENTS = ['Blood Frenzy', 'Improved Shred'];
function druidRole(spec) {
  const sum = (names) => names.reduce((n, name) => n + (spec.ranks[name] || 0), 0);
  const bear = sum(BEAR_TALENTS);
  const cat = sum(CAT_TALENTS);
  return { bear, cat, name: bear > cat ? 'Guardian' : 'Feral' };
}

const logins = {};
await pool(geared, async (m) => {
  try {
    const eq = await api(`/profile/wow/character/${cfg.realm}/${m.slug}/equipment`);
    m.gear = eq ? eq.equipped_items.map(slimItem) : null;
  } catch (err) {
    console.warn(`Skipped ${m.name}: ${err.message}`);
    m.gear = null;
  }
  try {
    const profile = await api(`/profile/wow/character/${cfg.realm}/${m.slug}`);
    m.ilvl = profile?.equipped_item_level ?? null;
    // Officer-only, so kept out of the public roster (see officer.mjs)
    if (profile?.last_login_timestamp) logins[m.slug] = profile.last_login_timestamp;
  } catch {
    m.ilvl = null;
  }
  try {
    // Character renders (avatar, inset, full body) for the detail view
    const media = await api(`/profile/wow/character/${cfg.realm}/${m.slug}/character-media`);
    const assets = Object.fromEntries((media?.assets || []).map((a) => [a.key, a.value]));
    // Blizzard only has a full-body render for some Classic characters; everyone has an avatar
    m.render = assets['main-raw'] || null;
    m.avatar = assets.avatar || null;
  } catch {
    m.render = null;
    m.avatar = null;
  }
  try {
    const sp = await api(`/profile/wow/character/${cfg.realm}/${m.slug}/specializations`);
    const spec = slimSpec(sp);
    if (spec && m.classId === 11 && spec.name === 'Feral Combat') {
      const role = druidRole(spec);
      console.log(`Druid ${m.name}: bear ${role.bear}, cat ${role.cat} -> ${role.name}`);
      spec.name = role.name;
    }
    if (spec) delete spec.ranks;
    m.spec = spec;
  } catch (err) {
    console.warn(`No spec for ${m.name}: ${err.message}`);
    m.spec = null;
  }
});

let previous = null;
try {
  previous = JSON.parse(await fs.readFile(outFile, 'utf8'));
} catch {
  // First run (or unreadable file): nothing to compare against or reuse icons from
}

// Item icons and item levels (static item data). Reuse the ones from the last run so we
// only look up new items.
const known = new Map();
for (const m of previous?.members || []) {
  for (const g of m.gear || []) if (g.icon && g.ilvl != null) known.set(g.id, { icon: g.icon, ilvl: g.ilvl });
}
const allItems = members.flatMap((m) => m.gear || []);
const missing = [...new Set(allItems.map((g) => g.id))].filter((id) => !known.has(id));
console.log(`Looking up ${missing.length} new items...`);
await pool(missing, async (id) => {
  const info = { icon: null, ilvl: null };
  try {
    const media = await api(`/data/wow/media/item/${id}`, STATIC_NS);
    const url = media?.assets?.find((a) => a.key === 'icon')?.value;
    // Keep just the file name, e.g. "inv_helmet_03"
    if (url) info.icon = url.split('/').pop().replace(/\.jpg$/, '');
  } catch (err) {
    console.warn(`No icon for item ${id}: ${err.message}`);
  }
  try {
    // Item level, for counting gear upgrades in the officer stats
    info.ilvl = (await api(`/data/wow/item/${id}`, STATIC_NS))?.level ?? null;
  } catch (err) {
    console.warn(`No item level for item ${id}: ${err.message}`);
  }
  known.set(id, info);
});
for (const g of allItems) {
  g.icon = known.get(g.id)?.icon || null;
  g.ilvl = known.get(g.id)?.ilvl ?? null;
}
const withIlvl = allItems.filter((g) => g.ilvl != null).length;
console.log(`Item levels known for ${withIlvl} of ${allItems.length} equipped items.`);

members.sort((a, b) => a.name.localeCompare(b.name));

// Encrypted officer stats (last login, gear over time); runs every time, since logins
// change even when the public roster doesn't
await updateOfficerData(members, logins, new URL('data/', root), cfg);

// Only write if something changed, so we don't commit (and redeploy) every hour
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
