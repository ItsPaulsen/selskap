// BiS lists from Wowhead's class guides, for the specs WoWSims has no raid list for yet
// (Balance; user, 2026-12-17) and the healers on the Loot Council (user, 2026-12-19). Each guide ("Best in Slot Gear for Restoration Shaman")
// has a section per slot with a ranked table, whose "BiS" rows are the picks. They join the spec's
// WoWSims sets in data/loot.json as one more set, `wowhead`, marked { source: 'wowhead' }, for
// the game's current phase; a WoWSims list for the same phase wins over it (loot-specs.mjs
// pickSet), so a spec moves to WoWSims by itself once WoWSims has one.
//
// Read once a day (guides change rarely) and kept in data/guides.json, so a WoWSims update that
// rewrites loot.json gets them back without asking Wowhead. A guide that can't be read or has
// lost its layout keeps its last list, with a warning.

import fs from 'node:fs/promises';

// The guides, by WoWSims spec folder (loot-specs.mjs). Elemental's stays as a fallback: WoWSims'
// Phase 1 BiS wins over it (pickSet)
export const GUIDES = {
  'specs/shaman/elemental': 'shaman/elemental',
  'specs/druid/balance': 'druid/balance',
  // Healers, for the Loot Council (user, 2026-12-19; the front page gives healers no %)
  'specs/priest/healer': 'priest/holy',
  'specs/paladin/holy': 'paladin/holy',
  'specs/druid/restoration': 'druid/restoration',
  'specs/shaman/restoration': 'shaman/restoration',
  // Specs whose WoWSims lists have no raid items yet (user, 2026-12-19); a raid list wins while
  // raiding (pickSet's usable), so WoWSims takes over once it has one. Affliction's shares the
  // warlock folder: its set says so (variant), for the other warlock specs to leave it
  'specs/warlock/dps': { path: 'warlock/affliction', variant: 'aff' },
  'specs/warrior/protection': 'warrior/protection',
  'specs/druid/feralcat': 'druid/feral/bis-gear-dps',
  'specs/druid/feralbear': 'druid/feral/bis-gear-tank',
};
const guideOf = (folder) => (typeof GUIDES[folder] === 'string' ? { path: GUIDES[folder] } : GUIDES[folder]);
// "druid/balance" is the page druid/balance/bis-gear; a full page name (feral's two) as it is
const guideUrl = (game, path) => `https://www.wowhead.com/${game}/guide/classes/${/bis-gear/.test(path) ? path : `${path}/bis-gear`}`;
const DAY = 864e5;
// How the guides are read: a new one rereads them at once (2: the gear table first; 3: more guides)
const FORMAT = 3;

// The slot index (WoWSims' order, as a set's items) each section heading is for, by its toc name;
// rings and trinkets fill two. Weapons are decided after (weaponsOf)
const SECTION_SLOTS = {
  head: [0], neck: [1], shoulders: [2], back: [3], chest: [4], wrists: [5], hands: [6],
  waist: [7], legs: [8], feet: [9], rings: [10, 11], trinkets: [12, 13],
  idols: [16], relics: [16], librams: [16], totems: [16], wands: [16],
};
const MAIN_HAND = 14;
const OFF_HAND = 15;

// The guide's own markup (Wowhead's BBCode, in the page as an escaped string) from the page
export function guideMarkup(html) {
  const start = html.indexOf('[h3 toc=');
  if (start < 0) return null;
  return html.slice(start).replace(/\\\//g, '/').replace(/\\"/g, '"').replace(/\\r\\n/g, '\n');
}

// Each section: its toc name (lower case), the items of its table's rows ranked BiS, in order
// ("BiS", "BiS - HP", "BiS / Pre-BiS"; not "Pre-BiS" or "Alternative BiS"), and every row's item
// in the table's order (ranked), for a ring or trinket pair with one BiS
export function guideSections(markup) {
  const sections = [];
  const re = /\[h3 toc="([^"]*)"\]/g;
  const heads = [...markup.matchAll(re)];
  heads.forEach((h, i) => {
    const body = markup.slice(h.index, heads[i + 1]?.index ?? markup.length);
    const rows = [...body.matchAll(/\[tr\]\s*\[td\]([^[]*)\[\/td\]\s*\[td\][^[]*\[item=(\d+)/g)];
    const bis = rows.filter(([, rank]) => /^\s*bis\b/i.test(rank)).map(([, , id]) => Number(id));
    sections.push({ name: h[1].trim().toLowerCase(), bis: [...new Set(bis)], ranked: [...new Set(rows.map(([, , id]) => Number(id)))] });
  });
  return sections;
}

// The weapons: the style of the first weapon section with a BiS (a guide lists the one it
// recommends first: Balance a staff, the healers a one-hander and an off hand)
function weaponsOf(sections) {
  const one = sections.find((s) => /^(1h )?weapons$|^1h/.test(s.name) && s.bis.length);
  const two = sections.find((s) => /^2h/.test(s.name) && s.bis.length);
  const off = sections.find((s) => /^off ?hands?$/.test(s.name) && s.bis.length);
  const oneFirst = one && (!two || sections.indexOf(one) < sections.indexOf(two));
  if (oneFirst) return { [MAIN_HAND]: one.bis[0], [OFF_HAND]: off?.bis[0] || 0 };
  return two ? { [MAIN_HAND]: two.bis[0], [OFF_HAND]: 0 } : {};
}

// The gear table under a guide's first set tab ("Phase 1 BiS", "Raid BiS"; the healers' guides):
// a row per slot with the pick, as the gear planner above it shows. Its first tab is the raid
// list where there's a pre-raid one too; the per-slot sections below can be the pre-raid ranking
// (Restoration shaman's; user, 2026-12-19), so this wins where there is one. "Alternative" rows
// and the Enchants tab after it aren't picks
const TABLE_SLOTS = {
  head: 0, neck: 1, shoulders: 2, back: 3, chest: 4, wrist: 5, wrists: 5, hands: 6, waist: 7, legs: 8,
  feet: 9, 'ring 1': 10, 'ring 2': 11, 'trinket 1': 12, 'trinket 2': 13, 'main hand': MAIN_HAND,
  'main-hand': MAIN_HAND, 'off hand': OFF_HAND, 'off-hand': OFF_HAND, ranged: 16, relic: 16, idol: 16,
  libram: 16, totem: 16, wand: 16,
};
export function gearTable(markup) {
  const start = markup.search(/\[tabs name=[^\]]*-sources-/);
  if (start < 0) return null;
  const end = markup.indexOf('[tab name=Enchants]', start);
  const body = markup.slice(start, end < 0 ? undefined : end);
  const items = Array(17).fill(0);
  for (const [, slot, id] of body.matchAll(/\[tr\]\s*\[td\]([^[]*)\[\/td\]\s*\[td\]\[item=(\d+)/g)) {
    const at = TABLE_SLOTS[slot.trim().toLowerCase()];
    if (at != null && !items[at]) items[at] = Number(id);
  }
  return items.filter(Boolean).length >= 8 ? items : null;
}

// A guide's BiS set: 17 item IDs in WoWSims' slot order (0: none found), or null when the page
// has no sections (Wowhead changed its layout). Its gear table where it has one (gearTable)
export function guideSet(html) {
  const markup = guideMarkup(html);
  if (!markup) return null;
  // The tabs come before the sections guideMarkup starts at: the whole page, unescaped as it is
  const table = gearTable(html.replace(/\\\//g, '/').replace(/\\"/g, '"').replace(/\\r\\n/g, '\n'));
  if (table) return table;
  const sections = guideSections(markup);
  const items = Array(17).fill(0);
  for (const s of sections) {
    const slots = SECTION_SLOTS[s.name];
    if (!slots) continue;
    // A pair with one BiS: the next ranked item beside it
    const picks = s.bis.length >= slots.length ? s.bis : [...s.bis, ...s.ranked.filter((id) => !s.bis.includes(id))];
    slots.forEach((slot, i) => { items[slot] = picks[i] || 0; });
  }
  Object.assign(items, weaponsOf(sections));
  return items.filter(Boolean).length >= 8 ? items : null;
}

// Item data for guide picks WoWSims' item list doesn't have (Wowhead's tooltip: name, icon,
// quality); their sources follow from wowsims.mjs's Wowhead lookups like any other item's
const QUALITY = ['POOR', 'COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY'];
async function addItem(loot, id, game, get) {
  const res = await get(`https://nether.wowhead.com/${game}/tooltip/item/${id}?locale=0`).catch(() => null);
  const tip = res?.ok ? await res.json().catch(() => null) : null;
  if (!tip?.name) return false;
  // WoWSims' quality numbers (4 epic), as its other items have them
  loot.items[id] = { name: tip.name, ...(tip.icon && { icon: tip.icon }), quality: tip.quality ?? QUALITY.indexOf('EPIC') };
  return true;
}

// Adds the guides' sets to loot (changed in place) and returns whether anything changed.
// dataDir: where guides.json is kept; now: for the daily refresh
export async function addGuides(loot, cfg, dataDir, { now = Date.now(), get = fetch } = {}) {
  if (!loot || !cfg.wowhead) return false;
  const file = new URL('guides.json', dataDir);
  let kept = { at: null, sets: {} };
  try { kept = JSON.parse(await fs.readFile(file, 'utf8')); } catch { /* first run */ }
  // Daily, and at once for a guide added since the last read or a change in how they're read
  if (!kept.at || now - Date.parse(kept.at) >= DAY || kept.format !== FORMAT || Object.keys(GUIDES).some((f) => !kept.sets[f])) {
    for (const folder of Object.keys(GUIDES)) {
      const { path } = guideOf(folder);
      const res = await get(guideUrl(cfg.wowhead, path), { headers: { 'User-Agent': 'Mozilla/5.0 (selskap roster)' } }).catch(() => null);
      const items = res?.ok ? guideSet(await res.text()) : null;
      if (items) kept.sets[folder] = items;
      else console.log(`::warning::Wowhead's BiS guide for ${path} couldn't be read; keeping the last list.`);
    }
    kept.at = new Date(now).toISOString();
    kept.format = FORMAT;
    await fs.writeFile(file, JSON.stringify(kept, null, 1));
  }
  // The game's current phase, as the guides are for it
  const phase = loot.gamePhase ?? Math.max(...loot.phases);
  let changed = false;
  // Guides no longer read leave guides.json and loot.json
  const dropped = Object.keys(kept.sets).filter((folder) => !GUIDES[folder]);
  if (dropped.length) {
    dropped.forEach((folder) => delete kept.sets[folder]);
    await fs.writeFile(file, JSON.stringify(kept, null, 1));
  }
  for (const [folder, spec] of Object.entries(loot.specs)) {
    if (!spec.sets.wowhead || GUIDES[folder]) continue;
    delete spec.sets.wowhead;
    // A spec only the guide gave (Restoration shaman and druid) leaves with it
    if (!Object.keys(spec.sets).length) delete loot.specs[folder];
    changed = true;
  }
  for (const [folder, items] of Object.entries(kept.sets)) {
    const spec = (loot.specs[folder] ||= { weights: null, sets: {} });
    const set = { phase, variant: guideOf(folder)?.variant || '', source: 'wowhead', items };
    if (JSON.stringify(spec.sets.wowhead) !== JSON.stringify(set)) { spec.sets.wowhead = set; changed = true; }
    for (const id of items) {
      if (id && !loot.items[id] && await addItem(loot, id, cfg.wowhead, get)) changed = true;
    }
  }
  if (!loot.phases.includes(phase)) { loot.phases = [...loot.phases, phase].sort((a, b) => a - b); changed = true; }
  return changed;
}
