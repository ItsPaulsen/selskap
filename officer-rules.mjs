// Officer tile rules: who counts as behind, missing enchants and inactive.
// Shared by the page (app.js) and the fetch (scripts/officer.mjs), so the tiles and the
// daily counts kept in the history (for the week-on-week trend) are one calculation.
//
// A character is the public roster entry; its officer row ("o") comes from the
// encrypted officer data: { lastLogin, ilvlExact, upgrades7, ... }.

export const STALE_DAYS = 14;
// Ranks 0 (GM), 1 (officer) and 2 (raider) count as the raid team
export const RAIDER_MAX_RANK = 2;
export const ENCHANTABLE = new Set(['HEAD', 'SHOULDER', 'BACK', 'CHEST', 'WRIST', 'HANDS', 'LEGS', 'FEET', 'MAIN_HAND', 'OFF_HAND']);
// Every slot that counts for gear (no shirt or tabard), in paperdoll order
export const GEAR_SLOTS = ['HEAD', 'NECK', 'SHOULDER', 'BACK', 'CHEST', 'WRIST', 'HANDS', 'WAIST', 'LEGS', 'FEET',
  'FINGER_1', 'FINGER_2', 'TRINKET_1', 'TRINKET_2', 'MAIN_HAND', 'OFF_HAND', 'RANGED'];
const DAY = 864e5;

export function needsEnchant(item) {
  if (!item || !ENCHANTABLE.has(item.slot)) return false;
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

// Median exact item level of the active max-level raiders: a few very geared players don't
// pull it up the way they would an average
export function teamMedian(members, statOf, config, now = Date.now()) {
  const raiders = members.filter((m) => isRaider(m, config.gearMinLevel) && atMaxLevel(m, config));
  const v = raiders.map(statOf).filter((o) => !isStale(o, now) && o.ilvlExact != null).map((o) => o.ilvlExact).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

// Items that could be enchanted but aren't, in paperdoll order
export function missingEnchants(m) {
  const bySlot = Object.fromEntries(m.gear.map((g) => [g.slot, g]));
  return GEAR_SLOTS.map((slot) => bySlot[slot]).filter(needsEnchant);
}

// Who each tile counts. ctx: { config, now, median }
export const OFFICER_RULES = {
  // Not progressing and behind the team (upgrades = slots that got a new item with a
  // higher item level): bad luck is fine when you're already geared, not when you're
  // far behind. The inactive are listed on their own.
  behind: (m, o, { config, now, median }) => median != null && atMaxLevel(m, config) && o.upgrades7 === 0 && !isStale(o, now)
    && o.ilvlExact != null && o.ilvlExact <= median - behindBy(config),
  enchants: (m, o, { config, now }) => atMaxLevel(m, config) && !isStale(o, now) && missingEnchants(m).length > 0,
  // Everyone, levelling or not
  stale: (m, o, { now }) => isStale(o, now),
};

// The raiders behind each tile, unsorted: { behind: [...], enchants: [...], ... }
export function officerLists(members, statOf, config, now = Date.now()) {
  const raiders = members.filter((m) => isRaider(m, config.gearMinLevel));
  const ctx = { config, now, median: teamMedian(members, statOf, config, now) };
  return Object.fromEntries(Object.entries(OFFICER_RULES).map(([key, rule]) => [key, raiders.filter((m) => rule(m, statOf(m), ctx))]));
}

export function officerCounts(members, statOf, config, now = Date.now()) {
  return Object.fromEntries(Object.entries(officerLists(members, statOf, config, now)).map(([key, list]) => [key, list.length]));
}
