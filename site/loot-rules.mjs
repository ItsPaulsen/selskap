// Loot council rules: each raider's target per slot, what they have, who competes for what,
// upgrade % and loot over time. Shared by the page (loot.js) and the tests, like
// officer-rules.mjs.
//
// Inputs:
//   loot       data/loot.json (scripts/wowsims.mjs): BiS lists, weights, items
//   members    the public roster (data/roster.json)
//   seen       the officer data's seen items ({ chars: { id: { itemId: ISO time | 0 } } })
//   overrides  officer edits (parseEdits): { targets: { phase: { charId: { slot: { item } } } },
//              obtained: { charId: { itemId: { at, award } } }, sets: { charId: variant }
//
// Slots are WoWSims' order, the same as GEAR_SLOTS (HEAD … RANGED).

import { GEAR_SLOTS, isRaider, atMaxLevel } from './officer-rules.mjs';
import { pickSet, wowsimsSpec, itemGroup, raidToken } from './loot-specs.mjs';

const DAY = 864e5;
export const RING_SLOTS = [10, 11];
export const TRINKET_SLOTS = [12, 13];
const MAIN_HAND = 14;
const OFF_HAND = 15;
const RANGED = 16;
const TYPE_TRINKET = 12;
const HAND_TWO = 4;

// The weekly reset by region, in UTC (day 0 = Sunday)
const RESETS = { eu: { day: 3, hour: 4 }, us: { day: 2, hour: 15 } };
// The last weekly reset at or before `now` (ms)
export function lastReset(region, now) {
  const { day, hour } = RESETS[region] || RESETS.eu;
  const d = new Date(now);
  const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() - day + 7) % 7), hour);
  return at > now ? at - 7 * DAY : at;
}

// Who the loot council tracks: the raid team at max level
export const tracked = (members, config) => members.filter((m) => isRaider(m, config.gearMinLevel) && atMaxLevel(m, config));

// Crafted, quest and reputation items: no one competes for them, they're the raider's own to
// get. An item WoWSims knows no source for counts as loot, so it's never hidden from the
// competition. token: a quest reward bought with a main raid's token (raidToken in
// loot-specs.mjs), which is raid loot
export function isCraft(item, token = false) {
  const kinds = (item?.sources || []).map((s) => s.kind);
  return !token && kinds.length > 0 && kinds.every((k) => k === 'crafted' || k === 'quest' || k === 'rep');
}
// Raid loot (the search's list offers it after the targets): epic or better, from a boss, a
// raid's token vendor (a vendor out in the world has an NPC, not a zone) or a main raid's token
export const isLoot = (item, token = false) => Boolean(item) && item.quality >= 4 && (token || (item.sources || []).some((s) => s.kind === 'drop' || (s.kind === 'vendor' && s.zone)));
// Stricter, for loot that's no one's BiS: dropped or sold inside an instance (zones: the ones
// WoWSims names, loot.json's), so PvP and world vendors' epics stay out of the search and
// Denne IDen. A main raid's token counts too
export const isInstanceLoot = (item, zones, token = false) => Boolean(item) && item.quality >= 4
  && (token || (item.sources || []).some((s) => (s.kind === 'drop' || s.kind === 'vendor') && zones?.[s.zone]));

// What one item is worth to a spec: its stats times the spec's weights, plus its weapon DPS
// times the weight for the slot it's in. Null without weights or the item.
export function score(item, weights, slot) {
  if (!item || !weights) return null;
  let sum = 0;
  for (const [stat, value] of Object.entries(item.stats || {})) sum += value * (weights.stats[stat] || 0);
  if (item.dps) sum += item.dps * (slot === OFF_HAND ? weights.offHandDps : slot === RANGED ? weights.rangedDps : weights.mainHandDps);
  return sum;
}

// How much the target adds to the whole character, as a share (0.014 = 1.4 %): its score
// minus what it replaces, over the score of everything they wear. Against the whole character
// rather than the slot, so it reads like a sim's gain (a slot alone made +20 % of a ring look
// huge) and compares across slots: a weapon counts for more than a ring. Rings and trinkets
// replace the weaker of the two worn; weapons compare as a set, a two-hander against main and
// off hand together. Null for trinkets and set pieces (weights can't value a proc or a set
// bonus), and whenever the slot's items or the weights are unknown. A worn item WoWSims
// doesn't know (a quest reward it skipped) is left out of the total.
export function upgrade(loot, weights, worn, slot, targetId) {
  const target = loot.items[targetId];
  if (!target || !weights || target.type === TYPE_TRINKET || target.set) return null;
  const item = (s) => (worn[s] ? loot.items[worn[s]] : null);
  const known = (s) => !worn[s] || Boolean(loot.items[worn[s]]);
  const value = (s, it = item(s)) => (it ? score(it, weights, s) : 0);
  let before;
  let after;
  if (slot === MAIN_HAND || slot === OFF_HAND) {
    if (!known(MAIN_HAND) || !known(OFF_HAND)) return null;
    const wornTwoHand = item(MAIN_HAND)?.hand === HAND_TWO;
    before = value(MAIN_HAND) + value(OFF_HAND);
    if (slot === MAIN_HAND) after = value(MAIN_HAND, target) + (target.hand === HAND_TWO || wornTwoHand ? 0 : value(OFF_HAND));
    else if (wornTwoHand) return null;
    else after = value(MAIN_HAND) + value(OFF_HAND, target);
  } else {
    const pair = RING_SLOTS.includes(slot) ? RING_SLOTS : TRINKET_SLOTS.includes(slot) ? TRINKET_SLOTS : [slot];
    if (!pair.every(known)) return null;
    before = Math.min(...pair.map((s) => value(s)));
    after = value(slot, target);
  }
  const total = Object.keys(worn).reduce((sum, s) => sum + value(Number(s)), 0);
  if (!(total > 0)) return null;
  return (after - before) / total;
}

// What a raider wears now, by slot index ({ 0: itemId, ... })
const wornBySlot = (m) => Object.fromEntries((m.gear || []).map((g) => [GEAR_SLOTS.indexOf(g.slot), g.id]).filter(([s]) => s >= 0));

// The whole table for a phase: one row per tracked raider, sorted by name, and who wants
// each item. A cell's status is 'obtained' (raid loot they have), 'craft' (crafted or quest,
// had or not; never competition), 'competition' (2+ still need it), 'open' (only they need it)
// or 'none' (no target).
export function lootTable({ loot, members, seen, overrides = {}, phase, config, now = Date.now() }) {
  const repo = loot.source.repo;
  const group = (id) => itemGroup(repo, id);
  const reset = lastReset(config.region, now);

  const rows = tracked(members, config).sort((a, b) => a.name.localeCompare(b.name, 'nb')).map((m) => {
    const id = String(m.id);
    const spec = wowsimsSpec(repo, m);
    const specData = spec && loot.specs[spec.folder];
    const set = specData ? pickSet(specData.sets, phase, { prefer: spec.prefer, variant: overrides.sets?.[id] }) : null;
    const mine = overrides.targets?.[phase]?.[id] || {};
    const worn = wornBySlot(m);
    const firstSeen = seen?.chars?.[id] || {};
    const marked = overrides.obtained?.[id] || {};
    // Everything they have, as item groups: worn now, ever worn, or marked by an officer
    const owned = new Set([...Object.values(worn), ...Object.keys(firstSeen), ...Object.keys(marked)].map((i) => group(Number(i))));

    const cells = GEAR_SLOTS.map((_, slot) => {
      const override = mine[slot];
      const item = override ? override.item : set?.items[slot] || 0;
      return {
        slot,
        item,
        override: Boolean(override),
        wowsims: set?.items[slot] || 0,
        has: Boolean(item) && owned.has(group(item)),
        wornNow: Boolean(item) && Object.values(worn).some((w) => group(w) === group(item)),
        craft: Boolean(item) && isCraft(loot.items[item], raidToken(repo, item)),
        // An officer's award or mark for it ({ at, award }), if any
        marked: (item && marked[item]) || null,
      };
    });

    // When each item became theirs: first worn, or awarded or marked by an officer, whichever
    // came first (an award, worn after the next fetch, stays the award's date). Had before
    // we watched (0) is never new loot
    const dates = new Map();
    for (const [i, t] of Object.entries(firstSeen)) if (t) dates.set(Number(i), Date.parse(t));
    for (const [i, mark] of Object.entries(marked)) {
      if (!mark?.at || firstSeen[i] === 0) continue;
      const t = Date.parse(mark.at);
      if (!(dates.get(Number(i)) <= t)) dates.set(Number(i), t);
    }
    // Raid loot that became theirs since the reset: their targets, and any other raid drop (an
    // upgrade that's no one's BiS, or before WoWSims has lists). A crafted target isn't the
    // officers' to hand out, so it's left out, as from the BiS count
    const dated = [...dates];
    const targets = new Set(cells.filter((c) => c.item && !c.craft).map((c) => group(c.item)));
    const raidLoot = (i) => targets.has(group(i)) || isInstanceLoot(loot.items[i], loot.zones, raidToken(repo, i));
    const lockout = dated.filter(([i, t]) => t >= reset && raidLoot(i)).map(([i]) => i);

    // key: who the row is on the page (the slug until the roster has IDs)
    // marked: their officer awards and marks, by item ID ({ at, award }); got: when each item
    // became theirs (ms; none for what they had before we watched); owned: the item groups
    // they have
    return { member: m, id, key: m.id != null ? id : m.slug, spec, set, worn, weights: specData?.weights || null, cells, lockout, marked, got: Object.fromEntries(dates), owned };
  });

  // Who still needs each item group (the rows themselves: an ID could be missing, from a
  // roster fetched before IDs were kept, and would make everyone one raider)
  const needs = new Map();
  for (const row of rows) {
    for (const c of row.cells) {
      if (!c.item || c.has || c.craft) continue;
      const g = group(c.item);
      if (!needs.has(g)) needs.set(g, new Set());
      needs.get(g).add(row);
    }
  }
  for (const row of rows) {
    for (const c of row.cells) {
      // Crafted or quest items stay 'craft' even once they have them: green means raid loot the
      // officers gave out ("Tildelt"), which a craft never is
      c.status = !c.item ? 'none' : c.craft ? 'craft' : c.has ? 'obtained' : needs.get(group(c.item)).size > 1 ? 'competition' : 'open';
      c.upgrade = c.item && !c.has ? upgrade(loot, row.weights, row.worn, c.slot, c.item) : null;
    }
    // BiS x/n counts raid loot only, what the officers hand out: a crafted or quest target is
    // theirs to get, and in neither number
    const targets = row.cells.filter((c) => c.item && !c.craft);
    row.bis = { have: targets.filter((c) => c.has).length, of: targets.length };
  }
  return { rows, reset };
}

// Everyone with an item as a target in the table, for the side panel and the item dropped
// view: still needs first, then fewest BiS; those who have it last. Each entry is { row,
// cell }: a raider with the item in two slots (two of a ring) is listed once.
export function wantedBy(table, loot, itemId) {
  const g = itemGroup(loot.source.repo, itemId);
  const out = [];
  for (const row of table.rows) {
    const cell = row.cells.find((c) => c.item && itemGroup(loot.source.repo, c.item) === g && !c.has) ||
      row.cells.find((c) => c.item && itemGroup(loot.source.repo, c.item) === g);
    if (cell) out.push({ row, cell });
  }
  return out.sort((a, b) => a.cell.has - b.cell.has || a.row.bis.have - b.row.bis.have || a.row.member.name.localeCompare(b.row.member.name, 'nb'));
}

// The items anyone has as a target, with how many still need each: for the item search
export function targetItems(table) {
  const counts = new Map();
  for (const row of table.rows) {
    // Once per raider, even with the item in two slots; they need it while a slot lacks it
    const mine = new Map();
    for (const c of row.cells) if (c.item) mine.set(c.item, (mine.get(c.item) ?? false) || !c.has);
    for (const [item, needs] of mine) {
      const entry = counts.get(item) || { item, need: 0, want: 0 };
      entry.want++;
      if (needs) entry.need++;
      counts.set(item, entry);
    }
  }
  return [...counts.values()];
}

// Who could take a raid drop that no one still needs as BiS (no lists yet, or it's no one's):
// raiders whose class can use it, in their own armour type, who don't have it (or were just
// given it, so Angre stays). The one who got the least this lockout first, then fewest BiS,
// then the biggest upgrade. Each entry is { row, cell } as wantedBy's, the cell standing in
// for the slot it would go in: { slot, upgrade, has, marked }
export function takers(table, loot, itemId) {
  const it = loot.items[itemId];
  const g = itemGroup(loot.source.repo, itemId);
  const out = [];
  for (const row of table.rows) {
    const classId = row.member.classId;
    if (ARMOR_SLOTS.has(it?.type) && it.armor && it.armor !== MAX_ARMOR[classId]) continue;
    const slot = SLOT_TYPE.findIndex((_, s) => fitsSlot(it, s, classId));
    if (slot < 0) continue;
    const has = row.owned.has(g);
    const marked = row.marked[itemId] || null;
    if (has && !marked?.award) continue;
    out.push({ row, cell: { slot, has, marked, upgrade: has ? null : upgrade(loot, row.weights, row.worn, slot, itemId) } });
  }
  return out.sort((a, b) => a.row.lockout.length - b.row.lockout.length
    || a.row.bis.have - b.row.bis.have
    || (b.cell.upgrade ?? -Infinity) - (a.cell.upgrade ?? -Infinity)
    || a.row.member.name.localeCompare(b.row.member.name, 'nb'));
}

// ── Picking a target by hand ───────────────────────────────────────────────
// Which items can go in a slot for a character: the slot's item type, armour they can wear,
// their class for class items, and for weapons what their class can hold (shields, dual
// wield) and the ranged slot's kind (bows, wands, relics). Weapon skills aren't checked.
const SLOT_TYPE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 11, 12, 12, 13, 13, 14];
// By Blizzard's class ID: the heaviest armour (cloth 1 … plate 4) and ranged kinds
const MAX_ARMOR = { 1: 4, 2: 4, 3: 3, 4: 2, 5: 1, 7: 3, 8: 1, 9: 1, 11: 2 };
const RANGED_KINDS = { 1: [1, 2, 3, 6], 2: [5], 3: [1, 2, 3, 6], 4: [1, 2, 3, 6], 5: [8], 7: [7], 8: [8], 9: [8], 11: [4] };
// The slots armour comes in, by item type (a cloak is cloth for everyone)
const ARMOR_SLOTS = new Set([1, 3, 5, 6, 7, 8, 9, 10]);
const SHIELDS = new Set([1, 2, 7]);
const DUAL_WIELD = new Set([1, 3, 4, 7]);
const HAND = { main: 1, one: 2, off: 3, two: 4 };
const WEAPON_SHIELD = 7;

export function fitsSlot(item, slot, classId) {
  if (!item || item.type !== SLOT_TYPE[slot]) return false;
  if (item.classes && !item.classes.includes(classId)) return false;
  if (item.armor && item.armor > (MAX_ARMOR[classId] ?? 4)) return false;
  if (slot === MAIN_HAND) return [HAND.main, HAND.one, HAND.two].includes(item.hand);
  if (slot === OFF_HAND) {
    if (item.weapon === WEAPON_SHIELD) return SHIELDS.has(classId);
    return item.hand === HAND.off || (item.hand === HAND.one && DUAL_WIELD.has(classId));
  }
  if (slot === RANGED) return (RANGED_KINDS[classId] || []).includes(item.ranged);
  return true;
}

// The items a raider could have as a slot's target, best for their spec first (by the
// weights; without weights by item level), those matching every word of the search
export function slotCandidates(loot, row, slot, query = '') {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const value = (it) => score(it, row.weights, slot) ?? it.ilvl;
  return Object.entries(loot.items)
    .filter(([, it]) => fitsSlot(it, slot, row.member.classId) && words.every((w) => it.name.toLowerCase().includes(w)))
    .map(([id, it]) => ({ id: Number(id), item: it, value: value(it) }))
    .sort((a, b) => b.value - a.value || b.item.ilvl - a.item.ilvl);
}

// ── Officer edits ──────────────────────────────────────────────────────────
// Kept as one field per edit (api/_loot-store.mjs), named for what it changes:
//   target:<phase>:<charId>:<slot>  { item }         a target instead of WoWSims'
//   obtained:<charId>:<itemId>      { at, award }    awarded (award: true) or marked as theirs
//   set:<charId>                    { variant }      which of WoWSims' gear sets they follow
export const editField = {
  target: (phase, charId, slot) => `target:${phase}:${charId}:${slot}`,
  obtained: (charId, itemId) => `obtained:${charId}:${itemId}`,
  set: (charId) => `set:${charId}`,
};
const FIELD = /^(?:target:(\d{1,2}):(\d{1,12}):(\d{1,2})|obtained:(\d{1,12}):(\d{1,9})|set:(\d{1,12}))$/;
const isDate = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isId = (v) => Number.isInteger(v) && v > 0;

// Whether an edit is one the page can make, for the function to refuse anything else
export function validEdit(field, value) {
  const m = FIELD.exec(field);
  if (!m || !value || typeof value !== 'object') return false;
  if (m[1] != null) return Number(m[3]) < 17 && isId(value.item);
  if (m[4] != null) return isDate(value.at) && (value.award == null || value.award === true);
  return typeof value.variant === 'string' && value.variant.length <= 40;
}
export const validField = (field) => FIELD.test(field);

// The edits ({ field: value }, values parsed) as lootTable's overrides
export function parseEdits(edits = {}) {
  const out = { targets: {}, obtained: {}, sets: {} };
  for (const [field, value] of Object.entries(edits)) {
    const m = FIELD.exec(field);
    if (!m || !value) continue;
    if (m[1] != null) ((out.targets[m[1]] ||= {})[m[2]] ||= {})[m[3]] = value;
    else if (m[4] != null) (out.obtained[m[4]] ||= {})[m[5]] = value;
    else out.sets[m[6]] = value.variant;
  }
  return out;
}
