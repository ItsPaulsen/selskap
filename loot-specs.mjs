// Which WoWSims spec and gear set a raider's BiS comes from, for the loot council page.
// Shared by the fetch (scripts/wowsims.mjs, which logs who maps where) and the page.
//
// WoWSims has one repo per game (config.json's `wowsims`), and each names its spec folders
// its own way, so the table is per repo. WoW Forever gets its own entry once WoWSims has a
// repo for it. A spec missing from the table has no BiS: officers pick its targets by hand.

// By Blizzard's class ID, then the spec name the fetch gives (the talent tree with the most
// points; Guardian or Feral for a Feral Combat druid). `prefer` picks between a phase's gear
// sets (fire or frost mage, two-hand or dual wield warrior) by words in the set's name; the
// first set that has one wins, otherwise the first set of the phase.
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

export const WOWSIMS_SPECS = { 'wowsims/sod': SOD };

// Items that count as one for the loot council, per repo: the pieces one tier token buys, or
// the same item on two difficulties (another item ID). Each group is a list of item IDs and
// a name for it ("Token (2)"). Empty until a game needs it: WoWSims names the finished piece,
// not the token, and doesn't say which token buys what.
export const ITEM_GROUPS = { 'wowsims/sod': [] };

// Quest rewards bought with a token from one of the main raids (a boss's head, an eye): raid
// loot the officers hand out, though WoWSims only calls them "quest" (and doesn't say which raid
// a quest belongs to). Item IDs, per repo. Every other quest reward is the raider's own, as a
// craft is. SoD's main raids (Scarlet Enclave, Naxxramas) have none among the BiS lists; Forever's
// go here once its tokens are known
export const RAID_TOKEN_QUESTS = { 'wowsims/sod': [] };
export const raidToken = (repo, id) => (RAID_TOKEN_QUESTS[repo] || []).includes(Number(id));
const groupIndex = new Map();
// The group an item counts as: its group's name, or the item ID as a string
export function itemGroup(repo, id) {
  if (!groupIndex.has(repo)) {
    groupIndex.set(repo, new Map((ITEM_GROUPS[repo] || []).flatMap((g) => g.items.map((i) => [i, g.name]))));
  }
  return groupIndex.get(repo).get(id) ?? String(id);
}

// The WoWSims spec for a character ({ folder, prefer }), or null when there's none
export function wowsimsSpec(repo, member) {
  return WOWSIMS_SPECS[repo]?.[member.classId]?.[member.spec?.name] || null;
}

// A gear set's name, split into the phase it's for and what kind it is: "p5_fire" is phase 5,
// "fire"; "phase_4_2h" is phase 4, "2h"; "p4prot" is phase 4, "prot"; "p6/destruction" (a
// folder per phase) is phase 6, "destruction". Null for a set that isn't for a phase
// ("blank", WoWSims' empty starting set).
export function parseSetName(file) {
  const m = /^p(?:hase)?[_-]?(\d+)[_./-]*(.*)$/i.exec(file);
  if (!m) return null;
  return { phase: Number(m[1]), variant: m[2].replace(/[_./-]+/g, ' ').trim() };
}

// The gear set a spec uses in a phase: the spec's latest phase up to the one asked for (a spec
// WoWSims hasn't updated keeps its last BiS), then the officer's pick of kind (`variant`, kept
// across phases), else the first set whose name has a `prefer` word, else the first set.
// `sets` is the spec's sets from data/loot.json ({ file: { phase, variant, items } }).
export function pickSet(sets, phase, { prefer = [], variant } = {}) {
  const all = Object.entries(sets || {}).map(([file, set]) => ({ file, ...set }));
  const reached = all.filter((s) => s.phase <= phase);
  if (!reached.length) return null;
  const latest = Math.max(...reached.map((s) => s.phase));
  const candidates = reached
    .filter((s) => s.phase === latest)
    .sort((a, b) => a.variant.localeCompare(b.variant) || a.file.localeCompare(b.file));
  const words = (s) => s.variant.toLowerCase().split(' ');
  return (
    (variant != null && candidates.find((s) => s.variant === variant)) ||
    prefer.map((p) => candidates.find((s) => words(s).includes(p))).find(Boolean) ||
    candidates[0]
  );
}
