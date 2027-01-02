// Officer tile rules: who's missing enchants and who has a Gear-score.
// Shared by the page (app.js) and the fetch (scripts/officer.mjs), so the tiles and the
// daily counts kept in the history (for the week-on-week trend) are one calculation.
//
// A character is the public roster entry; its officer row ("o") comes from the
// encrypted officer data: { lastLogin, unenchanted, score }.
//
// The enchant list is what they wear now, as the fetch keeps it (scripts/gear.mjs
// keepRealGear): a fishing pole or a short swap to much lower gear shows the real gear.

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

// config.json's roles: a raider's role in the raid ({ "Lønne Sirup": "healer" }: healer, tank or
// dps), or the spec they play where the role alone doesn't say ({ "Amaokse Kuå": "Fury" }: a
// Fury warrior who tanks dungeons in Protection talents). Blizzard's spec is the active
// talents' biggest tree, which can be the levelling, farming or dungeon spec, not the raid one
const ROLES = ['healer', 'tank', 'dps'];
const ROLE_TREES = { healer: ['Holy', 'Discipline', 'Restoration'], tank: ['Protection', 'Guardian'] };
export const treeRole = (tree) => Object.keys(ROLE_TREES).find((r) => ROLE_TREES[r].includes(tree)) || 'dps';
// The raider's role (a spec in roles is its tree's role: Fury is dps), else null
export function roleOf(m, config = {}) {
  const set = config.roles?.[m.name];
  return !set ? null : ROLES.includes(set) ? set : treeRole(set);
}
// The role a raider raids in: config.json's roles, else their spec's (specName)
export const raidRole = (m, config = {}) => roleOf(m, config) || treeRole(specName(m, config));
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
// A spec in roles also keeps its side of the gear (user, 2026-12-21): a Survival hunter (melee)
// playing Beast Mastery (ranged) is out of it, as their gear is another's; Fury in Arms, or
// Affliction in Demonology, isn't (the same gear)
const MELEE_TREES = new Set(['Arms', 'Fury', 'Retribution', 'Enhancement', 'Combat', 'Assassination', 'Subtlety', 'Feral', 'Feral Combat', 'Survival']);
export function inRole(m, config = {}) {
  const role = roleOf(m, config);
  if (!role || !m.spec?.name) return false;
  if (treeRole(m.spec.name) !== role) return false;
  const set = config.roles?.[m.name];
  return role !== 'dps' || ROLES.includes(set) || MELEE_TREES.has(set) === MELEE_TREES.has(m.spec.name);
}
// The gear last seen in their role (m.roleGear from the fetch: { at, gear }) for a raider in
// another spec now (a healer farming as feral, an elemental shaman healing a dungeon) or in a
// PvP set (m.pvpGear), else null: in role, or never seen in it, what they wear is what counts
export const outOfRoleGear = (m, config = {}) => (m.roleGear && (m.pvpGear || (roleOf(m, config) && !inRole(m, config))) ? m.roleGear : null);

// Ranged: a scope, on a bow, gun or crossbow, and only a hunter's (no other class's WoWSims
// list scopes; a warrior's pulling bow or a wand isn't missing anything)
const SCOPED = new Set(['Bow', 'Gun', 'Crossbow']);
const HUNTER = 3;
// Whether an item could be enchanted and isn't. slots: the enchantable ones (WoWSims' lists
// for the spec, else ENCHANTABLE); classId: the wearer's, for the ranged slot
export function needsEnchant(item, slots = ENCHANTABLE, classId = null) {
  if (!item) return false;
  // A shield always takes one (Stamina, Spirit...), whoever holds it, also where the spec's
  // lists have no shield (elemental) or no enchants at all (healers)
  if (item.slot === 'OFF_HAND' && item.subclass === 'Shield') return !item.enchant;
  if (!slots.includes(item.slot)) return false;
  if (item.slot === 'RANGED' && !(classId === HUNTER && item.itemClass === 2 && SCOPED.has(item.subclass))) return false;
  // Off hand: weapons, and a held off-hand item where WoWSims' lists enchant it (Forever's
  // Enchant Off-Hand, on a mage's), not by the default slots (Classic has no such enchant)
  if (item.slot === 'OFF_HAND' && item.itemClass !== 2 && slots === ENCHANTABLE) return false;
  return !item.enchant;
}

// The raiders: from gearMinLevel up, with gear (Blizzard has none for long-gone characters), on the
// raider ranks or named in config.json's raidTeam whatever their rank (user, 2027-01-02: Shrouded
// Vanish). pageTeam: the same names, where raidTeam is left out (loot-rules.mjs pageConfig)
export const isRaider = (m, config) => m.level >= (config.gearMinLevel || 60) && Boolean(m.gear)
  && (m.rank <= RAIDER_MAX_RANK || Boolean((config.raidTeam || config.pageTeam)?.includes(m.name)));
// Who the front page lists: the raiders but those config.json's notShown names (user, 2027-01-02:
// Brus Pulver, a raider rank who isn't on the raid team)
export const isShown = (m, config) => isRaider(m, config) && !config.notShown?.includes(m.name);
// Gear only counts at max level: nobody enchants levelling gear, so the enchant tile skips
// them (config.maxLevel)
export const atMaxLevel = (m, config) => m.level >= (config.maxLevel || 60);
export const isStale = (o, now) => Boolean(o.lastLogin) && o.lastLogin < now - STALE_DAYS * DAY;

// While levelling: fewer than a raid (config.raidSize) of the raid team at max level, as in a
// new game where everyone starts at level 1. The page's sort menu and the officer tiles go by it
export const levelling = (members, config) =>
  members.filter((m) => isRaider(m, config) && atMaxLevel(m, config)).length < (config.raidSize || 20);

// Who each tile counts. ctx: { config, now }
export const OFFICER_RULES = {
  // Items in the best gear that could be enchanted but aren't (unenchanted, from the fetch);
  // not the inactive (STALE_DAYS without logging in)
  enchants: (m, o, { config, now }) => atMaxLevel(m, config) && !isStale(o, now) && o.unenchanted?.length > 0,
  // Everyone with a score against their BiS (scripts/officer.mjs, from loot-rules.mjs): the
  // Gear-score tile shows their average, its list each one's
  score: (m, o) => o.score != null,
};

// The raiders in each tile, unsorted: { enchants: [...], score: [...] }
export function officerLists(members, statOf, config, now = Date.now()) {
  const raiders = members.filter((m) => isShown(m, config));
  const ctx = { config, now };
  return Object.fromEntries(Object.entries(OFFICER_RULES).map(([key, rule]) => [key, raiders.filter((m) => rule(m, statOf(m), ctx))]));
}

export function officerCounts(members, statOf, config, now = Date.now()) {
  return Object.fromEntries(Object.entries(officerLists(members, statOf, config, now)).map(([key, list]) => [key, list.length]));
}
