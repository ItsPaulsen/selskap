// Officer tile rules: who counts as behind, missing enchants and inactive.
// Shared by the page (app.js) and the fetch (scripts/officer.mjs), so the tiles and the
// daily counts kept in the history (for the week-on-week trend) are one calculation.
//
// A character is the public roster entry; its officer row ("o") comes from the
// encrypted officer data: { lastLogin, ilvlExact, upgrades7, unenchanted, levels7, score }.
//
// The gear in the officer row is each character's best from the last KIT_DAYS days (see
// scripts/officer.mjs), not what they wear right now: an hour in fishing or fire
// resistance gear doesn't make anyone look behind or missing enchants.

export const STALE_DAYS = 14;
// Ranks 0 (GM), 1 (officer) and 2 (raider) count as the raid team
export const RAIDER_MAX_RANK = 2;
// The slots that take an enchant: the ones WoWSims' BiS lists enchant in the game's phase
// (loot-rules.mjs enchantSlots, in roster.json), else these. No shoulders until their enchants
// are out (Zandalar signets, phase 2); every spec enchants the neck (Strength, Agility,
// Deflection, Spell Power, Healing Power)
export const ENCHANTABLE = ['HEAD', 'NECK', 'BACK', 'CHEST', 'WRIST', 'HANDS', 'LEGS', 'FEET', 'MAIN_HAND', 'OFF_HAND'];
// Every slot that counts for gear (no shirt or tabard), in paperdoll order
export const GEAR_SLOTS = ['HEAD', 'NECK', 'SHOULDER', 'BACK', 'CHEST', 'WRIST', 'HANDS', 'WAIST', 'LEGS', 'FEET',
  'FINGER_1', 'FINGER_2', 'TRINKET_1', 'TRINKET_2', 'MAIN_HAND', 'OFF_HAND', 'RANGED'];
const DAY = 864e5;
// How far back the officer stats look for each character's best gear
export const KIT_DAYS = 14;

// config.json's roles: a raider's role in the raid ({ "Lønne Sirup": "healer" }: healer, tank or
// dps), or the spec they play where the role alone doesn't say ({ "Amaokse Kuå": "Fury" }: a
// Fury warrior who tanks dungeons in Protection talents). Blizzard's spec is the active
// talents' biggest tree, which can be the levelling, farming or dungeon spec, not the raid one
const ROLES = ['healer', 'tank', 'dps'];
const ROLE_TREES = { healer: ['Holy', 'Discipline', 'Restoration'], tank: ['Protection', 'Guardian'] };
const treeRole = (tree) => Object.keys(ROLE_TREES).find((r) => ROLE_TREES[r].includes(tree)) || 'dps';
// The raider's role (a spec in roles is its tree's role: Fury is dps), else null
export function roleOf(m, config = {}) {
  const set = config.roles?.[m.name];
  return !set ? null : ROLES.includes(set) ? set : treeRole(set);
}
// The spec a raider plays: the one roles names, else their talent group for the role, else
// the role's spec for their class (a healing paladin is Holy, a tanking warrior Protection), else what their weapons say where
// it disagrees with the talents (gearSpec), else Blizzard's (m.spec.name)
const ROLE_SPECS = {
  healer: { 2: 'Holy', 5: 'Holy', 7: 'Restoration', 11: 'Restoration' },
  tank: { 1: 'Protection', 2: 'Protection', 11: 'Guardian' },
};
export function specName(m, config = {}) {
  const set = config.roles?.[m.name];
  if (set && !ROLES.includes(set)) return set;
  // A healer's or tank's own talent group for the role, where they have one (a Discipline
  // priest is Discipline, not the class's usual Holy)
  const group = Array.isArray(m.talents) ? m.talents.find((g) => ROLE_TREES[set]?.includes(g.name)) : null;
  return group?.name || ROLE_SPECS[set]?.[m.classId] || gearSpec(m) || m.spec?.name || null;
}
// The spec a warrior's or paladin's weapons say, where the talents say otherwise, else null:
// tanking dungeons in Protection talents and raiding as dps (or the other way round) is
// common. A warrior with a shield tanks (Protection); one without, in Protection talents,
// is Fury with two weapons and with a two-hander the bigger of Arms and Fury in their
// talents. A paladin in Protection talents with a two-hander is Retribution (a shield
// doesn't say tank for a paladin: Holy carries one too). Other classes' gear doesn't tell
// their specs apart (bear and cat, healing and caster gear), so config.json's roles does
const WARRIOR = 1;
const PALADIN = 2;
export function gearSpec(m) {
  const at = (slot) => m.gear?.find((g) => g.slot === slot);
  const [main, off] = [at('MAIN_HAND'), at('OFF_HAND')];
  const tree = m.spec?.name;
  if (!main || !tree) return null;
  if (m.classId === WARRIOR) {
    if (off?.subclass === 'Shield') return tree === 'Protection' ? null : 'Protection';
    if (tree !== 'Protection') return null;
    if (off?.itemClass === 2) return 'Fury';
    const points = (name) => Number(new RegExp(`${name} (\\d+)`).exec(m.spec.trees || '')?.[1] || 0);
    return points('Arms') > points('Fury') ? 'Arms' : 'Fury';
  }
  if (m.classId === PALADIN && tree === 'Protection' && main.twoHand) return 'Retribution';
  return null;
}
// Whether Blizzard's spec (the active talents) is the raider's role: a healer in a healing tree
// (Holy, Discipline, Restoration), a tank in a tanking one (Protection, Guardian), a dps in any
// other. False without a role
export function inRole(m, config = {}) {
  const role = roleOf(m, config);
  if (!role || !m.spec?.name) return false;
  return treeRole(m.spec.name) === role;
}
// The gear last seen in their role (m.roleGear from the fetch: { at, gear }) for a raider in
// another spec now (a healer farming as feral, an elemental shaman healing a dungeon), else
// null: in role, or never seen in it, what they wear is what counts
export const outOfRoleGear = (m, config = {}) => (m.roleGear && roleOf(m, config) && !inRole(m, config) ? m.roleGear : null);

// Ranged: a scope, on a bow, gun or crossbow, and only a hunter's (no other class's WoWSims
// list scopes; a warrior's pulling bow or a wand isn't missing anything)
const SCOPED = new Set(['Bow', 'Gun', 'Crossbow']);
const HUNTER = 3;
// Whether an item could be enchanted and isn't. slots: the enchantable ones (ENCHANTABLE);
// classId: the wearer's, for the ranged slot
export function needsEnchant(item, slots = ENCHANTABLE, classId = null) {
  if (!item || !slots.includes(item.slot)) return false;
  if (item.slot === 'RANGED' && !(classId === HUNTER && item.itemClass === 2 && SCOPED.has(item.subclass))) return false;
  // Off hand: only weapons and shields can be enchanted
  if (item.slot === 'OFF_HAND' && !(item.itemClass === 2 || item.subclass === 'Shield')) return false;
  return !item.enchant;
}

// The raid team: from gearMinLevel up, with gear (Blizzard has none for long-gone characters)
export const isRaider = (m, gearMinLevel) => m.level >= (gearMinLevel || 60) && Boolean(m.gear) && m.rank <= RAIDER_MAX_RANK;
// Gear only counts at max level: a levelling character is always "behind" and nobody
// enchants levelling gear, so those tiles skip them (config.maxLevel)
export const atMaxLevel = (m, config) => m.level >= (config.maxLevel || 60);
export const isStale = (o, now) => Boolean(o.lastLogin) && o.lastLogin < now - STALE_DAYS * DAY;

// "Well below" the team, in item levels (config.json, so it can be tuned without code)
export const behindBy = (config) => config.behindIlvl ?? 3;
// The same while levelling, as a share of the team's XP: under 60% of what the median raider has
export const behindXpShare = (config) => config.behindXp ?? 0.6;

// The XP from one level to the next in Classic, levels 1 to 59 (4,084,700 in all to reach 60).
// Levels take longer the higher they are, so the levelling tile goes by XP: 5 levels behind is an
// evening at level 15 and days of playing at 50
const XP_TO_LEVEL = [400, 900, 1400, 2100, 2800, 3600, 4500, 5400, 6500, 7600, 8800, 10100, 11400, 12900, 14400,
  16000, 17700, 19400, 21300, 23200, 25200, 27300, 29400, 31700, 34000, 36400, 38900, 41400, 44300, 47400, 50800,
  54500, 58600, 62800, 67100, 71600, 76100, 80800, 85700, 90700, 95800, 101000, 106300, 111800, 117500, 123200,
  129100, 135100, 141200, 147500, 153900, 160400, 167100, 173900, 180800, 187900, 195000, 202300, 209800];
const XP_AT = XP_TO_LEVEL.reduce((sum, xp) => [...sum, sum.at(-1) + xp], [0]);
// The XP it takes to reach a level from 1 (whole levels: Blizzard's API has no XP within one)
export const xpAt = (level) => XP_AT[Math.min(Math.max(level, 1), XP_AT.length) - 1];

// While levelling: fewer than a raid (config.raidSize) of the raid team at max level, as in a
// new game where everyone starts at level 1. The page's sort menu and the levelling tile
// (Henger etter by level, in place of by gear) go by it
export const levelling = (members, config) =>
  members.filter((m) => isRaider(m, config.gearMinLevel) && atMaxLevel(m, config)).length < (config.raidSize || 20);

const medianOf = (values) => {
  const v = [...values].sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
};

// Median exact item level of the active max-level raiders: a few very geared players don't
// pull it up the way they would an average
export function teamMedian(members, statOf, config, now = Date.now()) {
  const raiders = members.filter((m) => isRaider(m, config.gearMinLevel) && atMaxLevel(m, config));
  return medianOf(raiders.map(statOf).filter((o) => !isStale(o, now) && o.ilvlExact != null).map((o) => o.ilvlExact));
}

// The XP a character gained in the last 7 days, from their officer row's levels7 (null without)
export const xpGained = (m, o) => (o.levels7 == null ? null : xpAt(m.level) - xpAt(m.level - o.levels7));

// The active raid team's levels, for the levelling tile: { median, xp, gain }. median is the
// median level of everyone (max level too), in whole levels, and xp the median XP; gain is the
// median XP gained in the last 7 days by those still levelling, the pace someone behind is held
// to. Medians, so a few who play day and night move neither
export function teamLevels(members, statOf, config, now = Date.now()) {
  const active = members.filter((m) => isRaider(m, config.gearMinLevel) && !isStale(statOf(m), now));
  const median = medianOf(active.map((m) => m.level));
  const xp = medianOf(active.map((m) => xpAt(m.level)));
  const gain = medianOf(active.filter((m) => !atMaxLevel(m, config)).map((m) => xpGained(m, statOf(m))).filter((v) => v != null));
  return { median: median == null ? null : Math.floor(median), xp, gain };
}

// Who each tile counts. ctx: { config, now, median, levels }
export const OFFICER_RULES = {
  // Not progressing and behind the team (upgrades = slots that got a new item with a
  // higher item level): bad luck is fine when you're already geared, not when you're
  // far behind. The inactive are listed on their own.
  behind: (m, o, { config, now, median }) => median != null && atMaxLevel(m, config) && o.upgrades7 === 0 && !isStale(o, now)
    && o.ilvlExact != null && o.ilvlExact <= median - behindBy(config),
  // Items in the best gear that could be enchanted but aren't (unenchanted, from the fetch)
  enchants: (m, o, { config, now }) => atMaxLevel(m, config) && !isStale(o, now) && o.unenchanted?.length > 0,
  // While levelling (see levelling), in place of behind: well below the team in XP and falling
  // further behind, gaining less XP this week than the others still levelling. Someone behind
  // who's catching up is fine, as with gear
  levelling: (m, o, { config, now, levels }) => levels.xp != null && !atMaxLevel(m, config) && !isStale(o, now)
    && xpAt(m.level) < levels.xp * behindXpShare(config) && xpGained(m, o) != null && xpGained(m, o) < (levels.gain ?? 0),
  // Everyone, levelling or not
  stale: (m, o, { now }) => isStale(o, now),
  // Everyone with a score against their BiS (scripts/officer.mjs, from loot-rules.mjs): the
  // Gear-score tile shows their average, its list each one's
  score: (m, o) => o.score != null,
};

// The raiders behind each tile, unsorted: { behind: [...], enchants: [...], ... }
export function officerLists(members, statOf, config, now = Date.now()) {
  const raiders = members.filter((m) => isRaider(m, config.gearMinLevel));
  const ctx = { config, now, median: teamMedian(members, statOf, config, now), levels: teamLevels(members, statOf, config, now) };
  return Object.fromEntries(Object.entries(OFFICER_RULES).map(([key, rule]) => [key, raiders.filter((m) => rule(m, statOf(m), ctx))]));
}

export function officerCounts(members, statOf, config, now = Date.now()) {
  return Object.fromEntries(Object.entries(officerLists(members, statOf, config, now)).map(([key, list]) => [key, list.length]));
}
