// Fetches the guild roster and gear from the Battle.net API
// and writes a slimmed-down data/roster.json for the dashboard.
// Run: CLIENT_ID=xxx CLIENT_SECRET=yyy node scripts/fetch.mjs

import fs from 'node:fs/promises';
import { connect, staticNamespace, guildPath, characterPath, fullName } from './blizzard.mjs';
import { updateOfficerData, dataSource, gearMap, gearItems, exactIlvl } from './officer.mjs';
import { keepRealGear, withPvpWeapons } from './gear.mjs';
import { backupLootEdits, councilData } from './loot-backup.mjs';
import { runSims } from './sims.mjs';
import { fetchParses, raidNights, serverOf } from './parses.mjs';
import { newEvents, masterTime } from './events.mjs';
import { CLASSES } from '../site/classes.mjs';
import { updateFame } from './fame.mjs';
import { updateLevelLog } from './levels.mjs';
import { updateLoot } from './wowsims.mjs';
import { addGuides } from './guides.mjs';
import { lockLists } from './bis-lock.mjs';
import { addRaidSources } from './raid-sources.mjs';
import { isRaider, roleOf, inRole, treeRole } from '../site/officer-rules.mjs';
import { lootTable, actingPhase, enchantPicks, enchantSlots, rowEnchantSlots, scored, pageConfig, councilBis, fromCouncil, bisCount } from '../site/loot-rules.mjs';
import { simRole, addTokenItems } from '../site/loot-specs.mjs';
import { modelSlot, hiddenByTransmog, looksLikeGuildTabard, slimLook, displayId } from './model.mjs';

const root = new URL('../site/', import.meta.url);
const cfg = JSON.parse(await fs.readFile(new URL('config.json', root), 'utf8'));
const outFile = new URL('data/roster.json', root);

const { CLIENT_ID, CLIENT_SECRET } = process.env;
if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('Missing CLIENT_ID or CLIENT_SECRET environment variables.');
  process.exit(1);
}

const CONCURRENCY = 8;

const api = await connect(cfg, CLIENT_ID, CLIENT_SECRET);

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
    // The gear answer carries the item level; WoW Forever's item data doesn't have every item yet
    ilvl: it.level?.value ?? null,
    // A two-hander fills the off hand too, which counts toward average item level
    ...(it.inventory_type?.type === 'TWOHWEAPON' && { twoHand: true }),
    // How the 3D character wears it (scripts/model.mjs): where, for what it draws, and what it
    // looks like when transmogged to another item (modelItem); not at all when hidden, nor
    // as a guild tabard (no crest in the viewer)
    ...(cfg.modelviewer && modelSlot(it) && !hiddenByTransmog(it) && !looksLikeGuildTabard(it) && {
      modelSlot: modelSlot(it),
      ...(it.transmog?.item && { modelItem: it.transmog.item.id }),
    }),
  };
}

console.log(`Fetching roster for ${cfg.guild}${cfg.realm ? ` on ${cfg.realm}` : ''}...`);
const roster = await api(`${guildPath(cfg)}/roster`);
if (!roster) throw new Error('Guild not found. Check realm, guild and namespace in config.json.');
const STATIC_NS = staticNamespace(cfg);

const members = roster.members.map((m) => {
  const c = m.character;
  // The API already gives us a URL-safe name in the character link
  const slug = new URL(c.key.href).pathname.split('/').pop();
  return {
    // Blizzard's character ID: stays the same through a rename (the loot council keys by it)
    id: c.id,
    name: fullName(c),
    slug,
    level: c.level,
    classId: c.playable_class?.id,
    raceId: c.playable_race?.id,
    rank: m.rank,
  };
});

const geared = members.filter((m) => m.level >= cfg.gearMinLevel);
console.log(`${members.length} members, fetching gear for ${geared.length}...`);

// A talent group: its trees with points, the most first (its spec), talent ranks by name
// (used to tell bear and cat druids apart below) and by the game's talent ID (the talent
// dialog lays them out with site/talent-trees.json). Null with no points spent
function slimGroup(group) {
  const trees = (group?.specializations || []).map((t) => ({
    name: t.specialization_name,
    points: t.spent_points || 0,
  }));
  if (!trees.some((t) => t.points > 0)) return null;
  const ranks = {};
  const taken = {};
  for (const t of group.specializations) {
    for (const tal of t.talents || []) {
      ranks[tal.spell_tooltip?.spell?.name] = tal.talent_rank || 0;
      if (tal.talent?.id) taken[tal.talent.id] = tal.talent_rank || 0;
    }
  }
  trees.sort((a, b) => b.points - a.points);
  return { name: trees[0].name, trees, ranks, taken };
}

// Spec = the talent tree with the most points in the active talent group
function slimSpec(res) {
  const groups = res?.specialization_groups || [];
  const group = slimGroup(groups.find((g) => g.is_active) || groups[0]);
  return group && { name: group.name, trees: group.trees.map((t) => `${t.name} ${t.points}`).join(', '), ranks: group.ranks };
}

// Both talent groups with dual spec (one without), the active first: its spec, the points in
// each tree by name and each talent's rank by ID, for the talent cards under the gear and
// their dialog (app.js, renderTalents)
function talentGroups(res, classId) {
  return (res?.specialization_groups || [])
    .map((g) => ({ active: Boolean(g.is_active), group: slimGroup(g) }))
    .filter((g) => g.group)
    .sort((a, b) => b.active - a.active)
    .map(({ active, group }) => ({
      active,
      name: classId === 11 && group.name === 'Feral Combat' ? druidRole(group).name : group.name,
      points: Object.fromEntries(group.trees.map((t) => [t.name, t.points])),
      taken: group.taken,
    }));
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

// Last run's roster: to compare against, reuse item icons from, and fall back on
let previous = null;
try {
  previous = JSON.parse(await fs.readFile(outFile, 'utf8'));
} catch {
  // First run (or unreadable file): nothing to compare against or reuse icons from
}
// Moved to another realm or game (config.json): nothing from the old one carries over, not
// even as a fallback, since a character with the same name there is someone else. Files from
// before the source was kept are for this guild.
const source = dataSource(cfg);
if (previous?.source && previous.source !== source) {
  console.log(`::notice::The roster was for ${previous.source}, now ${source}: starting over.`);
  previous = null;
}
const before = new Map((previous?.members || []).map((m) => [m.slug, m]));

// A lookup that still fails after its retries keeps what the last run had, so a Blizzard
// outage doesn't blank characters on the site. A 404 is an answer, not a failure: it stays empty.
let failures = 0;
function keep(m, fields, what, err) {
  failures++;
  const old = before.get(m.slug);
  for (const f of fields) m[f] = old?.[f] ?? null;
  console.warn(`${what} failed for ${m.name}, keeping the last run's: ${err.message}`);
}

const logins = {};
await pool(geared, async (m) => {
  try {
    const eq = await api(`${characterPath(cfg, m.slug)}/equipment`);
    // A utility swap (a fishing pole, Carrot on a Stick, an item far below the last one) keeps
    // the last run's item; held: what's being held back, for how long (scripts/gear.mjs)
    const old = before.get(m.slug);
    const real = keepRealGear(eq ? eq.equipped_items.map(slimItem) : null, old?.gear, old?.held);
    m.gear = real.gear;
    if (Object.keys(real.held).length) m.held = real.held;
  } catch (err) {
    keep(m, ['gear', 'held'], 'Gear', err);
  }
  try {
    const profile = await api(characterPath(cfg, m.slug));
    m.ilvl = profile?.equipped_item_level ?? null;
    // Officer-only, so kept out of the public roster (see officer.mjs)
    if (profile?.last_login_timestamp) logins[m.slug] = profile.last_login_timestamp;
  } catch (err) {
    // The last login falls back in officer.mjs, which has the previous one
    keep(m, ['ilvl'], 'Profile', err);
  }
  try {
    // Character renders (avatar, inset, full body) for the detail view
    const media = await api(`${characterPath(cfg, m.slug)}/character-media`);
    const assets = Object.fromEntries((media?.assets || []).map((a) => [a.key, a.value]));
    // Blizzard only has a full-body render for some Classic characters; everyone has an avatar
    m.render = assets['main-raw'] || null;
    m.avatar = assets.avatar || null;
  } catch (err) {
    keep(m, ['render', 'avatar'], 'Media', err);
  }
  try {
    const sp = await api(`${characterPath(cfg, m.slug)}/specializations`);
    const spec = slimSpec(sp);
    if (spec && m.classId === 11 && spec.name === 'Feral Combat') {
      const role = druidRole(spec);
      console.log(`Druid ${m.name}: bear ${role.bear}, cat ${role.cat} -> ${role.name}`);
      spec.name = role.name;
    }
    if (spec) delete spec.ranks;
    m.spec = spec;
    m.talents = talentGroups(sp, m.classId);
  } catch (err) {
    keep(m, ['spec', 'talents'], 'Spec', err);
  }
  if (cfg.modelviewer) {
    try {
      // The 3D character's race, gender, face, hair... (scripts/model.mjs)
      m.look = slimLook(await api(`${characterPath(cfg, m.slug)}/appearance`));
    } catch (err) {
      keep(m, ['look'], 'Appearance', err);
    }
  }
});
// Shows on the workflow run in GitHub, without failing it: the next run usually gets them
if (failures) console.log(`::warning::${failures} character lookup(s) failed; the last run's data was kept for those.`);

// Item icons and item levels (static item data). Reuse the ones from the last run so we
// only look up new items.
const known = new Map();
for (const m of previous?.members || []) {
  for (const g of m.gear || []) if (g.icon && g.ilvl != null) known.set(g.id, { icon: g.icon, ilvl: g.ilvl });
}
const allItems = members.flatMap((m) => m.gear || []);
const missing = [...new Set(allItems.map((g) => g.id))].filter((id) => !known.has(id));
console.log(`Looking up ${missing.length} new items...`);
const levels = new Map(allItems.filter((g) => g.ilvl != null).map((g) => [g.id, g.ilvl]));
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
    // Item level, for counting gear upgrades in the officer stats: from the gear itself when
    // it says, else from the item data
    info.ilvl = levels.get(id) ?? (await api(`/data/wow/item/${id}`, STATIC_NS))?.level ?? null;
  } catch (err) {
    console.warn(`No item level for item ${id}: ${err.message}`);
  }
  known.set(id, info);
});
for (const g of allItems) {
  g.icon = known.get(g.id)?.icon || null;
  g.ilvl = g.ilvl ?? known.get(g.id)?.ilvl ?? null;
}

// Display IDs for the 3D character (scripts/model.mjs), from Wowhead, which turns away quick
// runs of requests: one at a time with a pause, at most 60 a run, stopping at the first
// refusal; the rest come on later runs. Every answer is kept (0: Wowhead has none), so each
// item is asked about once
if (cfg.modelviewer) {
  // The item whose look is drawn: what it's transmogged to, else itself
  const drawn = (g) => g.modelItem ?? g.id;
  const displays = new Map();
  for (const m of previous?.members || []) for (const g of m.gear || []) if (g.display != null) displays.set(drawn(g), g.display);
  const shown = allItems.filter((g) => g.modelSlot);
  const unknown = [...new Set(shown.map(drawn))].filter((id) => !displays.has(id)).slice(0, 60);
  for (const id of unknown) {
    try {
      displays.set(id, (await displayId(id, cfg.wowhead)) ?? 0);
    } catch (err) {
      console.log(`Wowhead stopped answering (${err.message}): the other display IDs wait for the next run.`);
      break;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  for (const g of shown) g.display = displays.get(drawn(g)) ?? null;
  console.log(`Display IDs known for ${shown.filter((g) => g.display != null).length} of ${shown.length} items the 3D characters wear.`);
}


// Best parses from Warcraft Logs (scripts/parses.mjs), for the raid team only: the site
// shows no one else, and every character costs Warcraft Logs points (3600 an hour, and
// the whole guild would use them up). Last run's are handed in, so a failed lookup keeps
// them. Older tiers are looked up on the day's first run only (the one that moves checkedAt)
const parsesOf = (pick) => Object.fromEntries((previous?.members || []).map((m) => [m.slug, pick(m)]).filter(([, p]) => p));
const lastParses = previous && {
  raid: previous.raid || null,
  parses: parsesOf((m) => m.parses),
  past: (previous.pastRaids || []).map((r) => ({ raid: r, parses: parsesOf((m) => m.pastParses?.[r.id]) })),
};
const today = new Date().toISOString().slice(0, 10);
// Each kill and each log's deaths, for the rule that dying early voids a kill (parses.mjs).
// Starts over with the roster when the guild or game changes
const wclFile = new URL('data/wcl.json', root);
let wclStore = { kills: {}, fights: {} };
if (previous?.source === source) {
  try { wclStore = JSON.parse(await fs.readFile(wclFile, 'utf8')); } catch { /* none yet */ }
}
const wcl = await fetchParses(members.filter((m) => isRaider(m, cfg)), cfg, lastParses, {
  refreshPast: previous?.checkedAt?.slice(0, 10) !== today,
  store: wclStore,
});
if (wcl) await fs.writeFile(wclFile, JSON.stringify(wclStore));
// Warcraft Logs' server for those not on the first one (the parse sheet's link)
for (const m of members) {
  const server = wclStore.servers?.[m.slug];
  if (server && server !== serverOf(cfg)) m.wclServer = server;
}
for (const m of members) {
  if (wcl?.parses[m.slug]) m.parses = wcl.parses[m.slug];
  // By zone ID, for the tiers in pastRaids
  const past = Object.fromEntries((wcl?.past || []).filter((p) => p.parses[m.slug]).map((p) => [p.raid.id, p.parses[m.slug]]));
  if (Object.keys(past).length) m.pastParses = past;
}
const raid = wcl?.raid || null;
const pastRaids = (wcl?.past || []).map((p) => p.raid);

members.sort((a, b) => a.name.localeCompare(b.name));

// WoWSims' BiS lists and items for the loot council (scripts/wowsims.mjs). Only reads WoWSims
// when it has a new commit or someone wears an item it hasn't looked up, and keeps the last
// data/loot.json if that fails. Before the officer stats, which score the gear against it
const lastLoot = await fs.readFile(new URL('data/loot.json', root), 'utf8').then(JSON.parse).catch(() => null);
const loot = await updateLoot(cfg, new URL('data/', root), { worn: allItems.map((g) => g.id) });
// Wowhead's BiS guides for the specs WoWSims has no raid list for yet (scripts/guides.mjs), into
// loot.json as one more set each
try {
  // The tier tokens as items too (loot-specs.mjs addTokenItems), for the Loot Council's search;
  // the raid and boss for items whose sources name none, from the Lewt addon's data
  const guides = await addGuides(loot, cfg, new URL('data/', root));
  const tokens = addTokenItems(loot);
  if (await addRaidSources(loot) || tokens || guides) await fs.writeFile(new URL('data/loot.json', root), JSON.stringify(loot));
} catch (err) {
  console.log(`::warning::Wowhead's BiS guides failed: ${err.message}`);
}
// The lists' items stay as approved (scripts/bis-lock.mjs); what the sites changed waits
await lockLists(loot, lastLoot);

// Gear in the raid role (config.json's roles): a healer levelling or farming as feral, or a
// fury warrior tanking a dungeon, is shown, scored and simmed in the gear last seen in their
// raid spec (outOfRoleGear). Likewise anyone on the raid team in a PvP set (m.pvpGear: PVP_SET
// or more PvP items, by WoWSims' and Wowhead's sources; user, 2026-12-19; two since
// 2026-12-22: two Premier pieces on is almost certainly PvP, user): the gear they had on
// before it. Taken whenever they're in role (or have none set) and not in PvP gear, else the
// last run's kept: { at, gear, ilvl }, the gear with its 3D fields (the open view dresses the
// character in it) and Blizzard's item level for it, which the items alone don't give exactly.
// PvP weapons are usually a PvE upgrade (user, 2027-01-02): they don't count towards a PvP set,
// and show in the saved gear too (withPvpWeapons, below)
const PVP_SET = 2;
const pvpItem = (g) => (loot?.items[g.id]?.sources || []).some((s) => s.kind === 'pvp');
// Raiders without a role keep no copy while in PvE gear (it's what they have on): going into
// PvP, the last run's gear is taken, as it was the last PvE gear seen
for (const m of members) {
  const role = roleOf(m, cfg);
  if (!role && !cfg.raidTeam?.includes(m.name)) continue;
  const was = before.get(m.slug);
  if (m.gear && m.gear.filter((g) => g.itemClass !== 2 && pvpItem(g)).length >= PVP_SET) m.pvpGear = true;
  if (!role) {
    if (!m.pvpGear) continue;
    if (was?.pvpGear || !was?.gear) { if (was?.roleGear) m.roleGear = was.roleGear; } else {
      m.roleGear = { at: previous.updatedAt, gear: was.gear, ...(was.ilvl && { ilvl: was.ilvl }) };
    }
  } else if (m.gear && !m.pvpGear && inRole(m, cfg)) {
    m.roleGear = { at: new Date().toISOString(), gear: m.gear, ...(m.ilvl && { ilvl: m.ilvl }) };
  } else if (was?.roleGear) m.roleGear = was.roleGear;
}

// Items Blizzard has no level for (WoW Forever's item data is missing some) take WoWSims'
for (const g of allItems) g.ilvl ??= loot?.items[g.id]?.ilvl ?? null;
const withIlvl = allItems.filter((g) => g.ilvl != null).length;
console.log(`Item levels known for ${withIlvl} of ${allItems.length} equipped items.`);

// A PvP weapon on someone shown in their saved gear goes into it, unless they're playing another
// role (a healer's mace isn't a dps's). Its item level is then counted from the items
for (const m of members) {
  const role = roleOf(m, cfg);
  if (!m.roleGear || (role && treeRole(m.spec?.name) !== role)) continue;
  const gear = withPvpWeapons(m.roleGear.gear, m.gear, pvpItem);
  if (gear === m.roleGear.gear || gear === m.gear) continue;
  const { ilvl, ...saved } = m.roleGear;
  const exact = ilvl != null ? exactIlvl(gearItems(gearMap(gear))) : null;
  m.roleGear = { ...saved, gear, ...(exact != null && { ilvl: Math.floor(exact) }) };
}

// The last dual-wield pair each raider wore ({ main, off }: a weapon in the off hand), kept while
// they wear a two-hander: a dual-wield list's one-hander is measured against it, not the
// two-hander (Tore: Persuader and Flurry Axe, The Unstoppable Force for a day; loot-rules.mjs)
for (const m of members) {
  const at = (slot) => m.gear?.find((g) => g.slot === slot)?.id;
  const [main, off] = [at('MAIN_HAND'), at('OFF_HAND')];
  if (main && off && loot?.items[off]?.dps) m.dualWield = { main, off };
  else if (before.get(m.slug)?.dualWield) m.dualWield = before.get(m.slug).dualWield;
}

// Blizzard's profile answers "not found" for some characters whose gear still loads; their
// item level is then counted from the gear, the way equipped_item_level is (rounded down),
// or, with an item of unknown level, the last run's stays
for (const m of members) {
  if (m.ilvl != null || !m.gear?.length) continue;
  const exact = exactIlvl(gearItems(gearMap(m.gear)));
  m.ilvl = exact != null ? Math.floor(exact) : before.get(m.slug)?.ilvl ?? null;
}

// The enchant WoWSims' BiS list has for each slot, for the open view's info by "Mangler
// enchant" or a weaker enchant (loot-rules.mjs enchantPicks): the list the Pre-BiS page picks
// for them (lootTable: spec, playstyle, phase), so raiders at max level whose spec WoWSims
// has a list for
// The slots that take an enchant (loot-rules.mjs): each raider's own, the ones their spec's
// WoWSims lists enchant (enchantSlots on them), else enchantSlots in roster.json: the ones every
// list enchants. For the page's "Mangler enchant" and the officer stats; null without WoWSims,
// where both fall back to officer-rules.mjs's ENCHANTABLE
const enchantable = loot ? enchantSlots(loot, cfg) : null;
// The front page's own reading of config.json for BiS lists (loot-rules.mjs pageConfig)
const bisConfig = pageConfig(cfg);
// A copy of the Loot Council's edits, which live only in Upstash (scripts/loot-backup.mjs); and
// its BiS for everyone, so a character's list and % are the council's (user, 2026-12-23)
await backupLootEdits(new URL('data/', root));
const council = await councilData(new URL('data/', root));
if (loot) {
  const config = { ...bisConfig, faction: roster.guild.faction?.name };
  const phase = actingPhase(loot, config);
  if (council) {
    const plain = lootTable({ loot, members, seen: null, phase, config }).rows;
    lootTable({ loot, members, ...council, phase, config }).rows.forEach((row, i) => {
      const bis = councilBis(row, plain[i]);
      // By slug: the row's member is a copy when it's in the saved raid gear (tracked)
      if (Object.keys(bis).length) members.find((m) => m.slug === row.member.slug).council = bis;
    });
  } else {
    for (const m of members) if (before.get(m.slug)?.council) m.council = before.get(m.slug).council;
  }
  const { rows } = lootTable({ loot, members, ...fromCouncil(members, phase), phase, config });
  // The Loot Council's upgrade %, simmed where someone's gear or BiS is new (scripts/sims.mjs)
  await runSims({ rows }, loot, new URL('data/sims.json', root));
  const bySlug = new Map(members.map((m) => [m.slug, m]));
  // Against the gear the open view shows the hints on: a raider out of their role is shown and
  // scored in the gear last seen in it (tracked, outOfRoleGear), not what they have on
  for (const row of rows) {
    const member = bySlug.get(row.member.slug);
    const picks = enchantPicks(loot, row, config);
    if (Object.keys(picks).length) member.bisEnchants = picks;
    const slots = rowEnchantSlots(loot, row, config);
    if (slots) member.enchantSlots = slots;
    // The items of their list they have, and how many it has (bisCount), for the open view: as the
    // BiS list's own count, healers too (user, 2026-12-23: a number, not the %)
    const count = bisCount(row);
    if (count.of) member.bis = count;
    // Their gear against their BiS, 0 to 1 (as Pre-BiS's Score and the officer stats'
    // teamScores), for the front page's BiS sort; none where WoWSims has no weights for the
    // spec, and none for healers: most healing sims have none, so the page says Healer for all
    // (user, 2026-12-03)
    const healer = simRole(row.spec?.folder) === 'healer';
    if (scored(row) && row.bis.share != null && !healer) {
      member.score = Math.round(row.bis.share * 1e4) / 1e4;
      // Scored with our stand-in weights (loot-specs.mjs standIn), which the page says
      if (row.weights.standIn) member.scoreStandIn = true;
      // Against an older phase's list (pre-raid while raiding: WoWSims has no raid BiS for the
      // spec yet), which the page says
      if (row.set.phase < phase) member.scorePreRaid = true;
    }
    // Their sim's page in WoWSims ("warrior/dps": the spec folder under ui/specs, which is the
    // sim's path), for their role and the open view's BiS list button; none without a spec folder
    if (row.spec?.folder) member.sim = row.spec.folder.replace(/^specs\//, '');
  }
}

// Encrypted officer stats (last login, gear over time, the Gear-score tile's scores); runs every
// time, since logins change even when the public roster doesn't. With the guild's faction, as
// the Pre-BiS page has it (its BiS lists swap to the guild's side's items)
await updateOfficerData(members, logins, new URL('data/', root), { ...bisConfig, faction: roster.guild.faction?.name, enchantSlots: enchantable }, loot);

// What's new since the last run (scripts/events.mjs): the log keeps every event, for the
// race to max level and so nothing is said twice
const now = new Date().toISOString();
// Those who reached max level this run: the minute they did, from the game's achievement for
// it (events.mjs, masterTime), so the race isn't left to the hour. Without one, the run's time
const maxLevel = cfg.maxLevel || 60;
const lastLevel = new Map((previous?.members || []).map((m) => [m.slug, m.level]));
const reached = {};
await pool(members.filter((m) => lastLevel.get(m.slug) < maxLevel && m.level >= maxLevel), async (m) => {
  try {
    const time = masterTime(await api(`${characterPath(cfg, m.slug)}/achievements`), CLASSES[m.classId]?.name, now);
    if (time) reached[m.slug] = time;
  } catch (err) {
    console.warn(`Achievements failed for ${m.name}, so the run's time counts: ${err.message}`);
  }
});
const added = newEvents(previous, members, raid, cfg, now, pastRaids, reached);
const events = [...(previous?.events || []), ...added];
// The hall of fame (scripts/fame.mjs): the race's first three and each raid's best three,
// kept as they were for those who have left
const fame = updateFame(previous, members, raid, pastRaids, events, cfg, now);
// The last day's levels, for the level sort's arrows (scripts/levels.mjs). Not part of the
// check below: it only gains an entry when a level changes, and members has those already
const levelLog = updateLevelLog(previous, members, now);

// Only write if something changed, so we don't commit (and redeploy) every hour. Once a
// day it writes anyway, to move checkedAt: the page uses it to tell a quiet roster from
// a fetch that has stopped running.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const unchanged = previous && previous.source === source && same(previous.members, members) && same(previous.raid ?? null, raid) && same(previous.pastRaids || [], pastRaids) && same(previous.rankNames, cfg.rankNames || {}) && same(previous.events || [], events) && same(previous.fame ?? null, fame) && same(previous.enchantSlots ?? null, enchantable);
if (unchanged && previous.checkedAt?.slice(0, 10) === now.slice(0, 10)) {
  console.log('No changes since last run.');
  // Not exit(0): officer.mjs may have set a failing exit code
  process.exit();
}

const out = {
  updatedAt: unchanged ? previous.updatedAt : now,
  checkedAt: now,
  // Which guild this is for (see dataSource)
  source,
  guild: { name: roster.guild.name, realm: roster.guild.realm?.name ?? null, faction: roster.guild.faction?.name },
  rankNames: cfg.rankNames || {},
  gearMinLevel: cfg.gearMinLevel,
  // The slots that take an enchant, from WoWSims (null: officer-rules.mjs's ENCHANTABLE)
  enchantSlots: enchantable,
  // The raid tier the parses are for (null without Warcraft Logs)
  raid,
  // Older tiers, newest first, for the parse sheet (each member's pastParses, by zone ID)
  pastRaids,
  // Who was in each of the tier's raid nights, oldest first, for the Loot Council (parses.mjs)
  raidNights: raid && cfg.raidTeam ? raidNights(wclStore.logs?.[raid.id], cfg.raidTeam) : [],
  members,
  // What's new, oldest first (see events.mjs)
  events,
  // The trophy sheet's places (see fame.mjs)
  fame,
  // Levels over the last day, oldest first (see levels.mjs)
  levelLog,
};

await fs.writeFile(outFile, JSON.stringify(out, null, 1));
// This run's new events, for the Discord post once the data is pushed (scripts/discord.mjs)
if (process.env.NEW_EVENTS && added.length) await fs.writeFile(process.env.NEW_EVENTS, JSON.stringify(added));
console.log(unchanged ? 'No roster changes; marked today as checked.' : 'Wrote data/roster.json');
