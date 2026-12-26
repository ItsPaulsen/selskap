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

// The guides, by WoWSims spec folder (loot-specs.mjs); a folder's second guide by "folder#variant".
// Elemental's stays as a fallback: WoWSims'
// Phase 1 BiS wins over it (pickSet)
export const GUIDES = {
  'specs/shaman/elemental': 'shaman/elemental',
  'specs/druid/balance': 'druid/balance',
  // Healers, for the Loot Council (user, 2026-12-19; the front page gives healers no %), from
  // wowtbc.gg since 2026-12-21. Its lists put a legendary (Taldramir) on a card of its own
  // before the weapon: only Restoration shaman takes it, the rest the weapons after it (user)
  'specs/priest/healer': { site: 'wowtbc', path: 'holy-priest' },
  'specs/paladin/holy': { site: 'wowtbc', path: 'holy-paladin' },
  'specs/druid/restoration': { site: 'wowtbc', path: 'restoration-druid' },
  'specs/shaman/restoration': { site: 'wowtbc', path: 'restoration-shaman', legendary: true },
  // Specs whose WoWSims lists have no raid items yet (user, 2026-12-19); a raid list wins while
  // raiding (pickSet's usable), so WoWSims takes over once it has one (not Affliction's or
  // feral's: wowtbc.gg's first, loot-specs.mjs guide). Affliction's shares the warlock folder:
  // its set says so (variant), for the other warlock specs to leave it
  'specs/warlock/dps': { site: 'wowtbc', path: 'affliction-warlock', variant: 'aff' },
  // Protection paladin: WoWSims' lists have no raid items yet (user, 2026-12-26)
  'specs/paladin/protection': { site: 'wowtbc', path: 'protection-paladin' },
  // Destruction from wowtbc.gg's too, ahead of WoWSims' raid list (user, 2026-12-26)
  'specs/warlock/dps#destro': { site: 'wowtbc', path: 'destruction-warlock', variant: 'destro' },
  // Feral DPS from wowtbc.gg's list, the one our feral plays by (user, 2026-12-21), not Wowhead's
  'specs/druid/feralcat': { site: 'wowtbc', path: 'feral-dps-druid' },
  // Feral tank from wowtbc.gg too (user, 2026-12-21). Its 2026-12-22 change of shoulders
  // (Doomwarden Spaulders) and legs (Grovekeeper Leggings) undone: the tier shoulders and
  // Greatbear Legguards stay (user)
  'specs/druid/feralbear': { site: 'wowtbc', path: 'feral-tank-druid', keep: { 2: 280987, 8: 278958 } },
};
// A guide's spec folder and its set's name there: "wowhead", or "wowhead_destro"
const placeOf = (key) => { const [folder, extra] = key.split('#'); return { folder, name: extra ? `wowhead_${extra}` : 'wowhead' }; };
const guideOf = (folder) => (typeof GUIDES[folder] === 'string' ? { path: GUIDES[folder] } : GUIDES[folder]);
// "druid/balance" is the page druid/balance/bis-gear; a full page name (feral's two) as it is.
// wowtbc.gg's lists: its WoW Forever section, by the list's name
const WOWTBC_GAMES = { forever: 'warcraftforever' };
const guideUrl = (game, { site, path }) => (site === 'wowtbc'
  ? `https://wowtbc.gg/${WOWTBC_GAMES[game] || game}/bis-list/${path}/`
  : `https://www.wowhead.com/${game}/guide/classes/${/bis-gear/.test(path) ? path : `${path}/bis-gear`}`);
// The name the page shows for a list's source
export const SITE_NAMES = { wowtbc: 'wowtbc.gg' };
// Blizzard's class IDs, by the class in a spec folder ("specs/warlock/dps")
const CLASS_IDS = { warrior: 1, paladin: 2, hunter: 3, rogue: 4, priest: 5, shaman: 7, mage: 8, warlock: 9, druid: 11 };
const DAY = 864e5;
// How the guides are read: a new one rereads them at once (2: the gear table first; 3: more guides)
const FORMAT = 5;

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

// wowtbc.gg's list: a card per slot (id="head", "finger_1", "weapon"…) with the item's name only,
// matched to the item data by name (the highest item level of a name, as a list's pick is the
// best version). 17 IDs in WoWSims' slot order, or null when the page has lost its layout
const WOWTBC_SLOTS = {
  head: 0, neck: 1, shoulder: 2, back: 3, chest: 4, wrist: 5, hands: 6, waist: 7, legs: 8, feet: 9,
  finger_1: 10, finger_2: 11, trinket_1: 12, trinket_2: 13, weapon: 14, main_hand: 14, off_hand: 15, relic: 16, ranged: 16,
};
const unescape = (s) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
// legendary: the list's legendary card (a two-hand staff) as the weapon, no off hand; else that
// card is passed over for the weapons after it. classId: another class's version of an item isn't
// theirs (Royal Seal of Eldre'Thalas: one per class, all by that name)
export function wowtbcSet(html, loot, { legendary = false, classId = null } = {}) {
  const byName = new Map();
  for (const [id, it] of Object.entries(loot.items)) {
    if (classId && it.classes?.length && !it.classes.includes(classId)) continue;
    const had = byName.get(it.name);
    if (!had || (it.ilvl || 0) > (loot.items[had].ilvl || 0)) byName.set(it.name, Number(id));
  }
  const items = Array(17).fill(0);
  for (const m of html.matchAll(/<div class="bis__card" id="([^"]+)">[\s\S]*?class="item__name[^"]*"[^>]*>([^<]+)</g)) {
    const slot = WOWTBC_SLOTS[m[1]];
    const id = byName.get(unescape(m[2]).trim());
    if (m[1] === 'legendary' && legendary && id) {
      items[MAIN_HAND] = id;
      items[OFF_HAND] = 0;
      continue;
    }
    // "No off hand" beside a two-hander: an empty slot, not a pick. The off hand stays empty
    // under a legendary staff
    if (slot == null || /^no /i.test(m[2].trim())) continue;
    if (legendary && items[MAIN_HAND] && (slot === MAIN_HAND || slot === OFF_HAND) && loot.items[items[MAIN_HAND]]?.quality === 5) continue;
    if (id) items[slot] = id;
    else console.log(`::warning::wowtbc.gg's ${m[1]} pick "${unescape(m[2])}" isn't in the item data.`);
  }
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
      const guide = guideOf(folder);
      const res = await get(guideUrl(cfg.wowhead, guide), { headers: { 'User-Agent': 'Mozilla/5.0 (selskap roster)' } }).catch(() => null);
      const html = res?.ok ? await res.text() : null;
      const items = html && (guide.site === 'wowtbc' ? wowtbcSet(html, loot, { ...guide, classId: CLASS_IDS[folder.split('/')[1]] }) : guideSet(html));
      if (items) kept.sets[folder] = items;
      else console.log(`::warning::The BiS list for ${guide.path} (${SITE_NAMES[guide.site] || 'Wowhead'}) couldn't be read; keeping the last list.`);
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
  const places = Object.keys(GUIDES).map(placeOf);
  for (const [folder, spec] of Object.entries(loot.specs)) {
    const gone = Object.keys(spec.sets).filter((name) => /^wowhead(_|$)/.test(name) && !places.some((p) => p.folder === folder && p.name === name));
    if (!gone.length) continue;
    for (const name of gone) delete spec.sets[name];
    // A spec only the guide gave (Restoration shaman and druid) leaves with it
    if (!Object.keys(spec.sets).length) delete loot.specs[folder];
    changed = true;
  }
  for (let [key, items] of Object.entries(kept.sets)) {
    const { folder, name } = placeOf(key);
    const spec = (loot.specs[folder] ||= { weights: null, sets: {} });
    // source 'wowhead': a guide's list (pickSet's guide rules), whichever site; site names
    // another site than Wowhead's for the page's labels
    const site = SITE_NAMES[guideOf(key)?.site];
    // keep: our own picks over the list's, by slot index (WoWSims' order)
    const keep = guideOf(key)?.keep;
    if (keep) items = items.map((id, slot) => keep[slot] ?? id);
    const set = { phase, variant: guideOf(key)?.variant || '', source: 'wowhead', ...(site && { site }), items };
    if (JSON.stringify(spec.sets[name]) !== JSON.stringify(set)) { spec.sets[name] = set; changed = true; }
    for (const id of items) {
      if (id && !loot.items[id] && await addItem(loot, id, cfg.wowhead, get)) changed = true;
    }
  }
  if (!loot.phases.includes(phase)) { loot.phases = [...loot.phases, phase].sort((a, b) => a - b); changed = true; }
  return changed;
}
