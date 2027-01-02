import { specName } from './officer-rules.mjs';

// Which WoWSims spec and gear set a raider's BiS comes from, for the loot council page.
// Shared by the fetch (scripts/wowsims.mjs, which logs who maps where) and the page.
//
// WoWSims has one repo per game (config.json's `wowsims`), and each names its spec folders
// its own way, so the table is per repo. A spec missing from the table has no BiS: officers
// pick its targets by hand.

// By Blizzard's class ID, then the spec name the fetch gives (the talent tree with the most
// points; Guardian or Feral for a Feral Combat druid). `prefer` picks between a phase's gear
// sets (fire or frost mage, two-hand or dual wield warrior) by words in the set's name; the
// first set that has one wins, otherwise the first set of the phase. `only` keeps a spec to
// the sets with one of its words, where a folder holds other playstyles' sets too.
const SOD = {
  1: {
    Arms: { folder: 'warrior', prefer: ['2h'] },
    Fury: { folder: 'warrior', prefer: ['dw'] },
    Protection: { folder: 'tank_warrior', prefer: ['tanky'] },
  },
  2: {
    Holy: { folder: 'holy_paladin' },
    Protection: { folder: 'protection_paladin' },
    Retribution: { folder: 'retribution_paladin' },
  },
  3: {
    'Beast Mastery': { folder: 'hunter', prefer: ['bm', 'ranged'] },
    Marksmanship: { folder: 'hunter', prefer: ['mm', 'ranged'] },
    Survival: { folder: 'hunter', prefer: ['sv', 'ranged'] },
  },
  4: {
    Assassination: { folder: 'rogue', prefer: ['mutilate', 'muti'] },
    Combat: { folder: 'rogue', prefer: ['saber', 'combat'] },
    Subtlety: { folder: 'rogue', prefer: ['backstab', 'daggers'] },
  },
  5: {
    Discipline: { folder: 'healing_priest' },
    Holy: { folder: 'healing_priest' },
    Shadow: { folder: 'shadow_priest' },
  },
  7: {
    Elemental: { folder: 'elemental_shaman' },
    Enhancement: { folder: 'enhancement_shaman', prefer: ['2h'] },
    Restoration: { folder: 'restoration_shaman' },
  },
  8: {
    Arcane: { folder: 'mage', prefer: ['arcane'] },
    Fire: { folder: 'mage', prefer: ['fire'] },
    Frost: { folder: 'mage', prefer: ['frost'] },
  },
  9: {
    Affliction: { folder: 'warlock', prefer: ['affliction'] },
    Demonology: { folder: 'warlock', prefer: ['demonology'] },
    Destruction: { folder: 'warlock', prefer: ['destruction'] },
  },
  11: {
    Balance: { folder: 'balance_druid' },
    Feral: { folder: 'feral_druid' },
    Guardian: { folder: 'feral_tank_druid' },
    Restoration: { folder: 'restoration_druid' },
  },
};

// WoW Forever (wowsims/forever, since 2026-11): a folder per class and role under specs/, and
// sets named by kind ("p1_arms", "prebis_turret", "sinister"); balance, enhancement and
// shadow have no gear sets but a default build's gear (scripts/wowsims.mjs defaultsGear).
// Restoration shaman and druid are gear planners only: the WoWSims link, no BiS score.
// Forever renamed some trees (Shadow Magic, Elemental Combat)
//
// `standIn`: weights of our own (Claude's, 2026-12-08) for a spec WoWSims has none for yet
// (its mage and warlock sims ship empty epWeights). Used only while WoWSims has none
// (loot-rules.mjs specWeights), and said so by the score. By WoWSims' stat indexes (loot.json
// stats: 3 Intellect, 5 Spell Damage, 6–11 a school's damage, 12 Spell Penetration, 13 Spirit,
// 17 Hit, 18 Crit, 19 Haste, 31 MP5; hit, crit and haste as ratings, 14 to 1 %), scaled as
// WoWSims' own caster weights are (shadow priest, balance, elemental: spell damage 1)
// What the score's info button says for a stand-in (front page and Pre-BiS). className: the
// class's name ("Mage")
export const standInNote = (className) =>
  `Claude + WoWSims: WoWSims har ikke stat weights for ${String(className || 'speccen').toLowerCase()} ennå, så scoren regnes med Claudes egne til de kommer. Da bytter den av seg selv.`;
const casterWeights = (stats) => ({ stats: { 3: 0.25, 5: 1, 12: 1.5, 17: 1.2, 18: 0.8, 19: 1, 31: 0.03, ...stats }, mainHandDps: 0, offHandDps: 0, rangedDps: 0 });
// Arcane scales with Intellect (Arcane Power, mana); Fire's crit feeds Ignite; Frost crits least
const ARCANE = casterWeights({ 3: 0.35, 6: 1, 13: 0.03 });
const FIRE = casterWeights({ 7: 1, 18: 0.95, 19: 0.9 });
const FROST = casterWeights({ 8: 1, 18: 0.7, 19: 0.9 });
// Warlocks cast mostly Shadow Bolt whatever the tree (Forever's fire-brand demo too, its
// Immolate and Soul Fire a share of fire)
const WARLOCK = casterWeights({ 3: 0.22, 7: 0.2, 11: 1, 12: 1.8, 18: 0.85 });
// `cast`: what a main hand gives a caster besides its stats, in spell damage (user, 2027-01-02: a
// staff read as a loss against main and off hand). two, one: the best enchant a two-hander and a
// one-hander take, the off hand's with the latter. A staff's Spellblasting is 65 and a one-hander's
// Spell Power 30, but Revelation is a proc, and so is Soulrip Staff's own (278229): both simmed in
// WoWSims v1.0.188 with Iwearcape's and Ru En's gear as Arcane, and Miza's as Affliction. Revelation was 60 for
// the mages, next to nothing for the warlock (so Spell Power); the staff's proc 12
const MAGE_CAST = { two: 65, one: 62, procs: { 278229: 12 } };
const WARLOCK_CAST = { two: 65, one: 32, procs: { 278229: 12 } };
// `anyone`: what differs in the list for someone who isn't ours (loot-rules.mjs specTable, the
// addon's list per spec): no gear to go by, so the spec's own list, and of several the one that
// does most damage in WoWSims' tests (user, 2026-12-26). `alias`: another name for a spec that's
// listed already
const FOREVER = {
  1: {
    // WoWSims' BiS presets, not its older p1_arms list of the same phase (tank rings and
    // trinkets, Arcanite Reaper; user, 2026-12-19)
    Arms: { folder: 'specs/warrior/dps', variant: 'bis arms', prefer: ['arms'] },
    Fury: { folder: 'specs/warrior/dps', prefer: ['fury'] },
    // WoWSims' offensive BiS (user, 2026-12-21), not the balanced one
    Protection: { folder: 'specs/warrior/protection', variant: 'bis offensive', prefer: ['bis', 'offensive'] },
  },
  2: {
    // Healers: Wowhead's guide before WoWSims' list (pre-raid only so far; user, 2026-12-19)
    Holy: { folder: 'specs/paladin/holy', guide: true },
    Protection: { folder: 'specs/paladin/protection' },
    // WoWSims' raid list (Unsealed Wrath), not its pre-raid default of the same phase, which is
    // grouped with it (so `prefer` can't tell them apart; user, 2026-12-19)
    Retribution: { folder: 'specs/paladin/retribution', variant: 'unsealed wrath' },
  },
  // Hunters by playstyle: Beast Mastery and Marksmanship stand at range ("turret"), Survival
  // fights in melee: WoWSims' melee list first (its haste enchants on head, hands and legs; user,
  // 2026-12-08), the weave list besides. `only`: the sets that are theirs at all, so another playstyle's gear
  // (Darkmoon Card: Maelstrom procs in melee only) isn't offered as an alternative
  3: {
    'Beast Mastery': { folder: 'specs/hunter/dps', prefer: ['turret'], only: ['turret'] },
    Marksmanship: { folder: 'specs/hunter/dps', prefer: ['turret'], only: ['turret'] },
    Survival: { folder: 'specs/hunter/dps', prefer: ['melee', 'weave'], only: ['weave', 'melee'] },
  },
  4: {
    Assassination: { folder: 'specs/rogue/dps', prefer: ['muti'] },
    Combat: { folder: 'specs/rogue/dps', prefer: ['sinister'] },
    // anyone: WoWSims' own Subtlety build is Hemorrhage (its Backstab one is Combat)
    Subtlety: { folder: 'specs/rogue/dps', prefer: ['backstab', 'hemo'], anyone: { prefer: ['hemo'] } },
  },
  5: {
    Discipline: { folder: 'specs/priest/healer', guide: true },
    Holy: { folder: 'specs/priest/healer', guide: true },
    Shadow: { folder: 'specs/priest/dps' },
    'Shadow Magic': { folder: 'specs/priest/dps', alias: true },
  },
  7: {
    Elemental: { folder: 'specs/shaman/elemental' },
    'Elemental Combat': { folder: 'specs/shaman/elemental', alias: true },
    // picks: our own over the list's, by its phase and slot index, so a later phase's list isn't
    // touched. Wrist: Destructive Bindings, not WoWSims' Kindred Bands (user, 2026-12-23)
    Enhancement: { folder: 'specs/shaman/enhancement', picks: { 1: { 5: 278948 } } },
    Restoration: { folder: 'specs/shaman/restoration', guide: true },
  },
  8: {
    Arcane: { folder: 'specs/mage/dps', prefer: ['arcane'], standIn: ARCANE, cast: MAGE_CAST },
    Fire: { folder: 'specs/mage/dps', prefer: ['fire'], standIn: FIRE, cast: MAGE_CAST },
    // No one raids as Frost at this stage (user, 2026-12-19): a Frost mage is measured as Arcane,
    // their other spec, its list and weights. Back to ['frost'] and FROST when that changes
    Frost: { folder: 'specs/mage/dps', prefer: ['arcane'], standIn: ARCANE, cast: MAGE_CAST, anyone: { prefer: ['frost'], standIn: FROST } },
  },
  9: {
    // wowtbc.gg's list first, as feral's (user, 2026-12-21)
    Affliction: { folder: 'specs/warlock/dps', prefer: ['aff'], standIn: WARLOCK, cast: WARLOCK_CAST, guide: true },
    // anyone: Shadow Brand, 1198 dps to Fire Brand's 1149
    Demonology: { folder: 'specs/warlock/dps', prefer: ['demo'], standIn: WARLOCK, cast: WARLOCK_CAST, anyone: { prefer: ['shadow'] } },
    // wowtbc.gg's list first, as Affliction's (user, 2026-12-26)
    Destruction: { folder: 'specs/warlock/dps', prefer: ['destro'], standIn: WARLOCK, cast: WARLOCK_CAST, guide: true },
  },
  11: {
    Balance: { folder: 'specs/druid/balance' },
    // wowtbc.gg's list first, even once WoWSims has a raid list (user, 2026-12-21)
    Feral: { folder: 'specs/druid/feralcat', guide: true },
    // wowtbc.gg's list first, as feral DPS's (user, 2026-12-21)
    Guardian: { folder: 'specs/druid/feralbear', guide: true },
    Restoration: { folder: 'specs/druid/restoration', guide: true },
  },
};

export const WOWSIMS_SPECS = { 'wowsims/sod': SOD, 'wowsims/forever': FOREVER };

// The role a WoWSims sim is for, by its path ("priest/healer", "specs/druid/feralbear"):
// healer, tank or dps
export const simRole = (path = '') => (/\/(holy|healer|restoration)$/.test(path) ? 'healer'
  : /\/(protection|feralbear)$/.test(path) ? 'tank' : 'dps');

// Items that count as one for the loot council, per repo: the pieces one tier token buys, or
// the same item on two difficulties (another item ID). Each group is a list of item IDs and
// a name for it ("Token (2)"). Empty until a game needs it: WoWSims names the finished piece,
// not the token, and doesn't say which token buys what.
export const ITEM_GROUPS = { 'wowsims/sod': [], 'wowsims/forever': [] };

// Quest rewards bought with a token from one of the main raids (a boss's head, an eye): raid
// loot the officers hand out, though WoWSims only calls them "quest" (and doesn't say which raid
// a quest belongs to). Per repo, each token: its item (id, name, icon, ilvl), where it drops (zone by
// WoWSims' ID, boss), and the items it can be turned in for, one of them each time: whoever wants
// any of them competes for the same drop (key, as a tier token's). Every other quest reward is the
// raider's own, as a craft is. SoD's main raids (Scarlet Enclave, Naxxramas) have none among the
// BiS lists
export const RAID_TOKEN_QUESTS = {
  'wowsims/sod': [],
  'wowsims/forever': [
    // Dragonslayer's Signet, Onyxia Tooth Pendant and Onyxia Blood Talisman (user, 2027-01-02). The
    // Horde's head; the Alliance's is 18423
    { key: 'token:head-of-onyxia', id: 18422, name: 'Head of Onyxia', icon: 'inv_misc_head_dragon_01', ilvl: 60, zone: 2159, boss: 'Onyxia', items: [18403, 18404, 18406] },
  ],
};
// The token a quest reward is bought with, or null
export const raidToken = (repo, id) => (RAID_TOKEN_QUESTS[repo] || []).find((t) => t.items.includes(Number(id))) || null;
// Tier tokens, per repo: a raid's set pieces come from a token per slot that three classes share,
// so a Paladin, a Rogue and a Priest wanting the chest compete for one drop, whichever of their
// sets they're after (user, 2026-12-19). WoWSims doesn't say: a piece is a set item of the tier's
// item level (minIlvl) for one class, with no known source; its token is its slot and its class's
// group. Wowhead's Hyjal Summit rewards guide gives the groups and the bosses (none known yet for
// legs and gloves). Only for competition and who wants a drop: having one class's piece isn't
// having another's
const CLASS_NAMES = { 1: 'Warrior', 2: 'Paladin', 3: 'Hunter', 4: 'Rogue', 5: 'Priest', 7: 'Shaman', 8: 'Mage', 9: 'Warlock', 11: 'Druid' };
export const TIER_TOKENS = {
  'wowsims/forever': {
    minIlvl: 70,
    classes: [[1, 7, 9], [2, 4, 5], [3, 8, 11]],
    slots: { 1: 'Helm', 3: 'Shoulders', 5: 'Chest', 7: 'Gloves', 9: 'Legs', 10: 'Boots' },
    bosses: { 1: 'Onyxia', 3: 'Kathris the Haunted', 5: 'The Wild King', 7: 'Ravus', 10: 'Tracker Stillwind' },
    // Where each slot's token drops, by WoWSims' zone ID: helm Onyxia's Lair, shoulders, chest and
    // boots Hyjal Summit, gloves (Ravus) and legs (a cache) The Barrow Deeps, whose loot isn't the
    // council's (Wowhead's item data; user, 2026-12-19)
    zones: { 1: 2159, 3: 16597, 5: 16597, 7: 16871, 9: 16871, 10: 16597 },
    // The token items (Wowhead), by slot then group, and their icons: the grid shows the token's
    // picture for a set piece (user, 2026-12-19)
    tokens: {
      1: [279033, 279032, 279031], 3: [279030, 279029, 279028], 5: [279026, 279025, 279024],
      7: [279036, 279035, 279034], 9: [279039, 279038, 279037], 10: [279042, 279041, 279040],
    },
    names: ['Harbinger', 'Sentinel', 'Warden'],
    words: { 1: 'Helm', 3: 'Pauldrons', 5: 'Chestguard', 7: 'Gloves', 9: 'Leggings', 10: 'Boots' },
    icons: { 1: 'inv_helmet_24', 3: 'inv_shoulder_22', 5: 'inv_chest_chain_03', 7: 'inv_gauntlets_27', 9: 'inv_pants_plate_17', 10: 'inv_boots_plate_04' },
  },
};
// The token a set piece comes from: { key, slot, classes: 'Paladin, Rogue, Priest', boss, id,
// name: 'Sentinel', icon, zone, group: its class group's index (the grid's tint) }, or null
export function tierToken(repo, item) {
  const t = TIER_TOKENS[repo];
  if (!t || !item?.set || item.quality < 4 || item.ilvl < t.minIlvl || item.classes?.length !== 1) return null;
  const slot = t.slots[item.type];
  // Its sources: none (WoWSims' earlier data), or drops in the raid its token drops in (WoWSims
  // now gives a piece its token's boss, 2026-12-19). A quest or another raid's: not a token piece
  if ((item.sources || []).some((s) => s.kind !== 'drop' || s.zone !== t.zones?.[item.type])) return null;
  const at = t.classes.findIndex((c) => c.includes(item.classes[0]));
  if (!slot || at < 0) return null;
  const classes = t.classes[at];
  return {
    key: `token:${item.type}:${classes.join('-')}`, slot, classes: classes.map((c) => CLASS_NAMES[c]).join(', '), boss: t.bosses[item.type] || null,
    id: t.tokens?.[item.type]?.[at] || null, name: t.names?.[at] || null, icon: t.icons?.[item.type] || null,
    zone: t.zones?.[item.type] || null, group: at,
  };
}

// The tokens as items in loot.json ("Corrupted Chestguard of the Sentinel"), for the item search
// and its sheet: everyone whose class shares it, each with their own piece's upgrade % (user,
// 2026-12-19). token: the key rivalKey groups by; classes for the sheet; a drop source where its
// boss is known (else the raid), so where it drops decides whether it's the council's as for any
// item. Changes loot in place; returns whether anything was added or changed
export function addTokenItems(loot) {
  const t = TIER_TOKENS[loot?.source?.repo];
  if (!t?.tokens) return false;
  let changed = false;
  for (const [type, ids] of Object.entries(t.tokens)) {
    ids.forEach((id, at) => {
      const classes = t.classes[at];
      const item = {
        name: `Corrupted ${t.words[type]} of the ${t.names[at]}`, icon: t.icons[type], type: Number(type), quality: 4,
        ilvl: t.minIlvl, token: `token:${type}:${classes.join('-')}`, tokenClasses: classes.map((c) => CLASS_NAMES[c]).join(', '),
        sources: [{ kind: 'drop', zone: t.zones[type], ...(t.bosses[type] && { name: t.bosses[type] }) }],
      };
      if (JSON.stringify(loot.items[id]) !== JSON.stringify(item)) { loot.items[id] = item; changed = true; }
    });
  }
  // The raids' quest tokens (Head of Onyxia) the same way: everyone who wants one of its rewards
  for (const q of RAID_TOKEN_QUESTS[loot.source.repo] || []) {
    const item = { name: q.name, icon: q.icon, quality: 4, ilvl: q.ilvl, token: q.key, sources: [{ kind: 'drop', zone: q.zone, name: q.boss }] };
    if (JSON.stringify(loot.items[q.id]) !== JSON.stringify(item)) { loot.items[q.id] = item; changed = true; }
  }
  return changed;
}

const groupIndex = new Map();
// The group an item counts as: its group's name, or the item ID as a string
export function itemGroup(repo, id) {
  if (!groupIndex.has(repo)) {
    groupIndex.set(repo, new Map((ITEM_GROUPS[repo] || []).flatMap((g) => g.items.map((i) => [i, g.name]))));
  }
  return groupIndex.get(repo).get(id) ?? String(id);
}

// The WoWSims spec for a character ({ folder, prefer }), or null when there's none: by the spec
// they play (specName: config.json's roles before Blizzard's spec). config.anyone: for someone
// who isn't ours (the spec's `anyone`)
export function wowsimsSpec(repo, member, config = {}) {
  const spec = WOWSIMS_SPECS[repo]?.[member.classId]?.[specName(member, config)] || null;
  return config.anyone && spec?.anyone ? { ...spec, ...spec.anyone } : spec;
}

// A gear set's name, split into the phase it's for and what kind it is: "p5_fire" is phase 5,
// "fire"; "phase_4_2h" is phase 4, "2h"; "p4prot" is phase 4, "prot"; "p6/destruction" (a
// folder per phase) is phase 6, "destruction". Before the first raid, "prebis_turret",
// "preraidFire" or "pre_raid" is phase 0 (PRE_RAID), "turret", "fire" or "". A set with no phase
// in its name ("default", "sinister", "aff_wrack": Forever's) has phase null: the spec's
// current one (buildLoot places it). Null for "blank", WoWSims' empty starting set, and for an
// item swap ("holy_shock_item_swap": the weapon swapped to mid-fight, not a set to wear).
export const PRE_RAID = 0;
const words = (s) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_./-]+/g, ' ').trim().toLowerCase();
export function parseSetName(file) {
  if (/^blank$|item[_-]?swap/i.test(file)) return null;
  const m = /^p(?:hase)?[_-]?(\d+)[_./-]*(.*)$/i.exec(file);
  if (m) return { phase: Number(m[1]), variant: m[2].replace(/[_./-]+/g, ' ').trim() };
  const pre = /^pre[_-]?(?:raid|bis)(.*)$/i.exec(file);
  if (pre) return { phase: PRE_RAID, variant: words(pre[1]) };
  return { phase: null, variant: file === 'default' ? '' : words(file) };
}
// What the phase menu calls a phase
export const phaseLabel = (phase) => (phase === PRE_RAID ? 'Pre-raid' : `Phase ${phase}`);

// The gear set a spec uses in a phase: the spec's latest phase up to the one asked for (a spec
// WoWSims hasn't updated keeps its last BiS), then the officer's pick of kind (`variant`, kept
// across phases), else the first set whose name has a `prefer` word, else the first set.
// Pre-raid, a spec WoWSims has no pre-raid list for uses its earliest (Forever's bear and
// rogue lists have no phase). `sets` is the spec's sets from data/loot.json ({ file: { phase,
// variant, items } }).
// The words a gear set answers to when picking one: its file name's kind and the playstyle
// WoWSims files it under (group: preraid.gear.json is Forever's Arcane mage list)
export const setWords = (s) => `${s.variant} ${s.group || ''}`.toLowerCase().split(' ').filter(Boolean);

// usable: while raiding, whether a set has raid items (lootTable): those win where there are any,
// so a phase's pre-raid-level list (WoWSims' p1_bis for Protection, a spec's only list) gives
// way to one with the raid in it, WoWSims' or a Wowhead guide's (user, 2026-12-19). A guide set
// for one spec of a shared folder (Affliction's, variant 'aff') is only for that spec's prefer
export function pickSet(sets, phase, { prefer = [], variant, only, guide, usable } = {}) {
  const all = Object.entries(sets || {}).map(([file, set]) => ({ file, ...set }))
    .filter((s) => !only || only.some((w) => setWords(s).includes(w)));
  let reached = all.filter((s) => s.phase <= phase);
  if (!reached.length && phase === PRE_RAID && all.length) reached = all.filter((s) => s.phase === Math.min(...all.map((x) => x.phase)));
  if (!reached.length) return null;
  const latest = Math.max(...reached.map((s) => s.phase));
  // WoWSims' own lists before a Wowhead guide's (scripts/guides.mjs) of the same phase: a spec
  // moves to WoWSims by itself once it has one. `guide`: the other way round (the healers)
  const guideLast = (s) => (s.source === 'wowhead') !== Boolean(guide);
  const forSpec = (s) => s.source !== 'wowhead' || !s.variant || prefer.some((p) => setWords(s).includes(p));
  const latestSets = reached.filter((s) => s.phase === latest && forSpec(s));
  const raidSets = usable ? latestSets.filter(usable) : [];
  const candidates = (raidSets.length ? raidSets : latestSets)
    .sort((a, b) => guideLast(a) - guideLast(b) || a.variant.localeCompare(b.variant) || a.file.localeCompare(b.file));
  return (
    (variant != null && candidates.find((s) => s.variant === variant)) ||
    prefer.map((p) => candidates.find((s) => setWords(s).includes(p))).find(Boolean) ||
    candidates[0]
  );
}

// What a share of gear score is worth in dps, by WoWSims folder: dps comes from more than gear, and how
// much more differs by class, so the same upgrade % read three times too high for a rogue and under
// twice for a warrior, and put the wrong one first on an item they share (user, 2027-01-02: "the
// correct values"). Measured in WoWSims v1.0.188: each raider's BiS set against the same set with
// what they wear in one slot, 4 to 13 swaps a folder (threat for the tank). The four last aren't
// measured (no one to measure, or no numbers): the middle of the rest
export const DPS_SHARE = {
  'specs/warrior/dps': 0.55, 'specs/warrior/protection': 0.4, 'specs/rogue/dps': 0.32, 'specs/hunter/dps': 0.45,
  'specs/shaman/enhancement': 0.6, 'specs/shaman/elemental': 0.55, 'specs/paladin/retribution': 0.6,
  'specs/druid/feralcat': 0.45, 'specs/mage/dps': 0.5, 'specs/warlock/dps': 0.4,
  'specs/druid/feralbear': 0.5, 'specs/druid/balance': 0.5, 'specs/priest/dps': 0.5, 'specs/paladin/protection': 0.5,
};

// A weapon's damage proc, by WoWSims folder: how many times its plain rate (damage × procs per minute,
// as weapon DPS) it's worth. It rolls on every hit that lands, specials and seals too, and crits; and a
// point of weapon DPS is worth less to a hunter or a tank than the same in proc damage (user,
// 2027-01-02: weapon procs as WoWSims has them). Measured in WoWSims v1.0.188 by what the proc did:
// Deathbringer for Fury, Hemo and melee hunter, Wyr'raendor for Enhancement and Retribution,
// Amalgamation Splitter for the tank. PROC_DOT: what its damage over time is worth next to that, as
// a new proc cuts the last one short (Splitter, The Blackrock Slicer)
export const PROC_WORTH = {
  'specs/warrior/dps': 1.05, 'specs/rogue/dps': 1.25, 'specs/hunter/dps': 2.5, 'specs/shaman/enhancement': 1.05,
  'specs/paladin/retribution': 1.25, 'specs/warrior/protection': 3.8,
};
export const PROC_DOT = 0.65;

// Whose upgrade % is WoWSims' own answer rather than the weights' (scripts/sims.mjs): the setup in
// scripts/data/sims it's simmed with, by folder and the words in the list's variant
const SIMS = [
  ['specs/warrior/dps', /fury/, 'fury'], ['specs/warrior/protection', /offensive/, 'prot'], ['specs/rogue/dps', /hemo/, 'hemo'],
  ['specs/hunter/dps', /melee/, 'svmelee'], ['specs/shaman/enhancement', /./, 'enh'], ['specs/shaman/elemental', /./, 'ele'],
  ['specs/mage/dps', /arcane/, 'arcane'], ['specs/paladin/retribution', /wrath/, 'ret'], ['specs/druid/feralcat', /^/, 'cat'],
  ['specs/warlock/dps', /aff/, 'aff'],
];
export const simSetup = (folder, variant) => SIMS.find(([f, words]) => f === folder && words.test(variant || ''))?.[2] ?? null;
