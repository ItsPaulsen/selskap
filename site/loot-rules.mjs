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

import { GEAR_SLOTS, isRaider, atMaxLevel, roleOf, raidRole, specName, outOfRoleGear } from './officer-rules.mjs';
import { simSetup, DPS_SHARE, PROC_WORTH, PROC_DOT, WOWSIMS_SPECS, pickSet, setWords, wowsimsSpec, itemGroup, raidToken, RAID_TOKEN_QUESTS, tierToken, simRole, PRE_RAID } from './loot-specs.mjs';

const DAY = 864e5;
export const RING_SLOTS = [10, 11];
export const TRINKET_SLOTS = [12, 13];
const MAIN_HAND = 14;
const OFF_HAND = 15;
const RANGED = 16;
const TYPE_TRINKET = 12;
const SPELL_DAMAGE = 5;
const HIT = 17;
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

// Who the loot council tracks: the raid team at max level. A raider with a role (config.json's
// roles) who's in another spec now (a healer farming as feral) is measured in the gear last
// seen in their role (m.roleGear, from the fetch), where there is some. config.raidTeam, where
// set, is the team by name: a new raider-rank character isn't on it until the user adds them
// (user, 2026-12-19: Brus Pulver isn't in raid team 1), and one on it counts whatever their rank
// in the game (user, 2026-12-28: Shrouded Vanish)
export const tracked = (members, config) => members.filter((m) => atMaxLevel(m, config)
  && (config.raidTeam ? config.raidTeam.includes(m.name) && Boolean(m.gear) : isRaider(m, config)))
  .map((m) => { const saved = outOfRoleGear(m, config); return saved ? { ...m, gear: saved.gear } : m; });

// Whether an item is out in the game yet. WoWSims has every phase's items, the old raids' loot
// and rank 14 among them: an item from a later phase (WoWSims' item.phase) than the game's
// (loot.gamePhase) waits until WoWSims moves its current phase on. PvP rank gear (only from
// PvP and its rank vendors; Forever's "Premier" sets are phase 1) waits until the ranks open:
// config.json's pvpGear. Battleground reputation rewards (Frostwolf Insignia: quest and pvp)
// are out. The other faction's gear never is (otherFaction). Anything someone in the guild has
// worn is out (loot.worn), whatever the rest says
const wornSets = new WeakMap();
export function released(loot, id, config = {}) {
  const it = loot.items[id];
  if (!it) return true;
  if (!wornSets.has(loot)) wornSets.set(loot, new Set(loot.worn || []));
  if (wornSets.get(loot).has(Number(id))) return true;
  if (otherFaction(it, config)) return false;
  if (loot.gamePhase && it.phase > loot.gamePhase) return false;
  const kinds = (it.sources || []).map((s) => s.kind);
  const rankOnly = kinds.includes('pvp') && kinds.every((k) => k === 'pvp' || k === 'vendor');
  return Boolean(config.pvpGear) || !rankOnly;
}

// The guild's faction (config.faction: the roster's "Horde" or "Alliance") as WoWSims numbers
// it, 1 Alliance and 2 Horde; null when unknown
const FACTIONS = { alliance: 1, horde: 2 };
const guildFaction = (config) => FACTIONS[String(config.faction || '').toLowerCase()] || null;
// The other faction's gear (item.faction, scripts/wowsims.mjs factionTwins)
export const otherFaction = (it, config) => Boolean(it?.faction && guildFaction(config) && it.faction !== guildFaction(config));
// An item for the guild's faction: itself, or the other side's version of it ("Frostwolf
// Insignia Rank 6" for "Stormpike Insignia Rank 6"); 0 when there's none
export const forFaction = (loot, id, config) => (otherFaction(loot.items[id], config) ? loot.items[id].twin || 0 : id);

// The guild's raids, which the officers hand out loot from: config.json's raidZones (the
// tiers the parses follow, by name as Warcraft Logs spells them) found by name among the zones
// WoWSims' items come from. { ids: their zone IDs, raiding: whether any raid is set }. Without
// raidZones (before raiding starts) no item is officer loot. lootZones adds raids the loot
// comes from without parses on the site, by WoWSims' name ("Onyxia's Lair"). Names match
// without a leading "The" (WoWSims' "The Barrow Deeps" is Warcraft Logs' "Barrow Deeps").
// "lootCouncil": false keeps the page as Pre-BiS while the parses follow the raids (README).
// A raid with "loot": false has parses but its loot isn't the council's (Barrow Deeps: only
// Hyjal Summit is raided together; user, 2026-12-19): its drops are the raider's own
const zoneKey = (name) => String(name).toLowerCase().replace(/^the /, '');
export function raidZones(loot, config) {
  if (config.lootCouncil === false) return { ids: new Set(), raiding: false, repo: loot.source?.repo };
  const council = (config.raidZones || []).filter((z) => z?.loot !== false).map((z) => z?.name ?? z);
  const names = new Set([...council, ...(config.lootZones || [])].map(zoneKey));
  const ids = new Set(Object.entries(loot.zones || {}).filter(([, name]) => names.has(zoneKey(name))).map(([id]) => Number(id)));
  return { ids, raiding: names.size > 0, repo: loot.source?.repo };
}
// Dropped by one of the raids' bosses or sold by its token vendor (raid: raidZones), or a tier
// piece whose token drops there (tierToken's zone)
const tokenZone = (item, raid) => tierToken(raid.repo, item)?.zone;
const fromRaid = (item, raid) => (item?.sources || []).some((s) => (s.kind === 'drop' || s.kind === 'vendor') && raid.ids.has(s.zone))
  || raid.ids.has(tokenZone(item, raid));
// The raider's own to get, which no one competes for: crafted, quest and reputation items,
// dungeon and world drops (farmed as often as one likes), anything not from the guild's raids.
// An item WoWSims knows no source for counts as raid loot once raiding has started, so it's
// never hidden from the competition, unless it's green or white: raids don't drop those, so it's
// a world drop or bought (Master's Belt of Shadow Wrath, the Affliction guide's; user,
// 2026-12-19). token: a quest reward bought with a main raid's token (raidToken in
// loot-specs.mjs), which is raid loot where the token drops in one of the raids
const RARE = 3;
export function isOwn(item, raid, token = false) {
  if (token) return Boolean(token.zone) && !raid.ids.has(token.zone);
  // A tier piece: by where its token drops (Barrow Deeps' legs and gloves are the raider's own)
  if (tokenZone(item, raid)) return !fromRaid(item, raid);
  if (!item?.sources?.length) return !raid.raiding || (item?.quality ?? RARE) < RARE;
  return !fromRaid(item, raid);
}
// Raid loot that's no one's BiS, for the search's list and Denne IDen: epic or better, from
// the guild's raids or bought with a main raid's token
export const isRaidLoot = (item, raid, token = false) => Boolean(item) && item.quality >= 4 && (token ? !token.zone || raid.ids.has(token.zone) : fromRaid(item, raid));

// What one item is worth to a spec: its stats times the spec's weights, plus its weapon DPS
// times the weight for the slot it's in, plus a weapon's damage proc (Deathbringer's Shadow Bolt,
// user 2026-12-18): its average damage times WoWSims' procs per minute, as DPS valued like the
// main hand's weapon DPS (a point of either is about a point of damage per second; the proc
// fires from either hand). Null without weights or the item.
export function score(item, weights, slot) {
  if (!item || !weights) return null;
  let sum = 0;
  for (const [stat, value] of Object.entries(item.stats || {})) sum += value * (weights.stats[stat] || 0);
  if (item.dps) sum += item.dps * (slot === OFF_HAND ? weights.offHandDps : slot === RANGED ? weights.rangedDps : weights.mainHandDps);
  if (item.proc && slot !== RANGED) {
    const { min = 0, max = 0, dot = 0, front = 1, ppm } = item.proc;
    sum += ((min + max) / 2 + dot * PROC_DOT) * (weights.front ? front : 1) * (ppm / 60) * (weights.mainHandDps || 0) * (weights.proc ?? 1);
  }
  return sum;
}

// What the set bonuses of the gear worn (slot: item ID) are worth to a spec: those that are plain
// stats (loot.sets, scripts/wowsims.mjs setBonuses), at the spec's weights
function bonusScore(loot, weights, worn) {
  const pieces = new Map();
  for (const id of Object.values(worn)) {
    const set = loot.items[id]?.set?.id;
    if (loot.sets?.[set]) pieces.set(set, (pieces.get(set) || 0) + 1);
  }
  let sum = 0;
  for (const [set, n] of pieces) {
    for (const [need, stats] of Object.entries(loot.sets[set])) if (n >= need) sum += score({ stats }, weights);
  }
  return sum;
}

// A set piece whose % would be too low, often a loss, for want of its bonuses' worth (user,
// 2027-01-02): a tier piece (only its set's plain stats can be valued, not its effects), and one of
// any set with no bonus we can value (Eskhandar's Collar)
const unvalued = (loot, it) => Boolean(tierToken(loot.source.repo, it)
  || (it?.set && loot.sets?.[it.set.id] && !Object.keys(loot.sets[it.set.id]).length));

// A caster's weapon's enchant and proc (loot-specs.mjs cast), each as if enchanted: what the weapon
// can do for them, not what they've put on it
const castExtra = (loot, weights, id) => (weights.cast && loot.items[id]
  ? ((loot.items[id].hand === HAND_TWO ? weights.cast.two : weights.cast.one) + (weights.cast.procs?.[id] || 0)) * (weights.stats[SPELL_DAMAGE] || 0) : 0);

// The two sets of gear a BiS item is measured by: { full, now }, slot: item ID (bisUpgrade)
function bisSwap(loot, weights, worn, bis, slot, itemId = bis[slot]) {
  const target = loot.items[itemId];
  if (!target || !weights || target.type === TYPE_TRINKET) return null;
  const hand = slot === MAIN_HAND || slot === OFF_HAND;
  const two = (id) => loot.items[id]?.hand === HAND_TWO;
  if (slot === OFF_HAND && two(worn[MAIN_HAND])) return null;
  const pair = RING_SLOTS.includes(slot) ? RING_SLOTS : [slot];
  if ([...pair, ...(hand ? [MAIN_HAND, OFF_HAND] : [])].some((s) => worn[s] && !loot.items[worn[s]])) return null;
  const full = { ...bis, [slot]: itemId };
  const now = { ...full };
  if (hand) {
    if (slot === MAIN_HAND && (two(itemId) || two(worn[MAIN_HAND]))) Object.assign(now, { [MAIN_HAND]: worn[MAIN_HAND], [OFF_HAND]: worn[OFF_HAND] });
    else now[slot] = worn[slot];
  } else {
    // Of two rings, the weaker goes, but never one that's BiS itself
    const value = (s) => score(loot.items[worn[s]], weights, s) ?? 0;
    const spare = pair.filter((s) => !pair.some((b) => b !== slot && worn[s] && bis[b] === worn[s]));
    now[slot] = worn[(spare.length ? spare : pair).reduce((a, b) => (value(b) < value(a) ? b : a))];
  }
  return { full, now };
}

// How much a BiS item adds, as a share like upgrade's: full BiS gear (bis, slot: item ID) against the
// same gear with what they wear in that slot now (user, 2027-01-02: everyone's after full BiS, and no
// one should be behind for an item over the gear they happen to wear until then). So the rest of
// what they wear doesn't matter, a set piece swapped out costs its bonus, and hit counts only up to
// what their BiS has in all, which is what it's built to need: a sim gives Sageblade's hit nothing in
// BiS gear. itemId: another item than the slot's BiS, measured as if it were (heavierOption). Null as
// upgrade is, and for an off hand while they wear a two-hander
export function bisUpgrade(loot, weights, worn, bis, slot, itemId = bis[slot]) {
  const swap = bisSwap(loot, weights, worn, bis, slot, itemId);
  if (!swap) return null;
  const { full, now } = swap;
  const sum = (gear, w) => Object.entries(gear).reduce((n, [s, id]) => n + (score(loot.items[id], w, Number(s)) ?? 0), 0) + bonusScore(loot, w, gear);
  const hit = (gear) => sum(gear, { stats: { [HIT]: 1 }, mainHandDps: 0, offHandDps: 0, rangedDps: 0 });
  const cap = hit({ ...bis });
  const total = (gear) => sum(gear, weights) + castExtra(loot, weights, gear[MAIN_HAND]) - Math.max(0, hit(gear) - cap) * (weights.stats[HIT] || 0);
  const before = total(now);
  return before > 0 ? (total(full) - before) / before : null;
}

// How much the target adds to the whole character, as a share (0.014 = 1.4 %): its score
// minus what it replaces, over the score of everything they wear. Against the whole character
// rather than the slot, so it reads like a sim's gain (a slot alone made +20 % of a ring look
// huge) and compares across slots: a weapon counts for more than a ring. Rings and trinkets
// replace the weaker of the two worn; weapons compare as a set, a two-hander against main and
// off hand together. With the set bonuses it breaks or completes, where they're plain stats (user,
// 2026-12-23: Dal'Rend's 50 attack power, lost to a new main hand). Null for trinkets (weights can't value their use or proc), and whenever the slot's items or the weights are unknown. A worn item WoWSims
// doesn't know (a quest reward it skipped) is left out of the total. A one-hander for someone
// wearing a two-hander comes with pairOff, their BiS off hand: a one-hander alone against a
// two-hander reads as a big loss (Tore: Deathbringer −12 % against The Unstoppable Force, 2026-12-18)
// when the list means it with an off hand. For an item that's no one's BiS (takers); a BiS item goes
// by bisUpgrade
export function upgrade(loot, weights, worn, slot, targetId, pairOff = 0) {
  const target = loot.items[targetId];
  if (!target || !weights || target.type === TYPE_TRINKET) return null;
  const item = (s) => (worn[s] ? loot.items[worn[s]] : null);
  const known = (s) => !worn[s] || Boolean(loot.items[worn[s]]);
  const value = (s, it = item(s)) => (it ? score(it, weights, s) : 0);
  let before;
  let after;
  const next = { ...worn, [slot]: targetId };
  if (slot === MAIN_HAND || slot === OFF_HAND) {
    if (!known(MAIN_HAND) || !known(OFF_HAND)) return null;
    const wornTwoHand = item(MAIN_HAND)?.hand === HAND_TWO;
    before = value(MAIN_HAND) + value(OFF_HAND);
    const off = loot.items[pairOff];
    const paired = off && off.hand !== HAND_TWO ? value(OFF_HAND, off) : 0;
    if (slot === MAIN_HAND) {
      const alone = target.hand === HAND_TWO;
      after = value(MAIN_HAND, target) + (alone ? 0 : wornTwoHand ? paired : value(OFF_HAND));
      if (worn[MAIN_HAND]) { before += castExtra(loot, weights, worn[MAIN_HAND]); after += castExtra(loot, weights, targetId); }
      if (alone || wornTwoHand) next[OFF_HAND] = !alone && paired ? pairOff : null;
    } else if (wornTwoHand) return null;
    else after = value(MAIN_HAND) + value(OFF_HAND, target);
  } else {
    const pair = RING_SLOTS.includes(slot) ? RING_SLOTS : TRINKET_SLOTS.includes(slot) ? TRINKET_SLOTS : [slot];
    if (!pair.every(known)) return null;
    const weakest = pair.reduce((a, b) => (value(b) < value(a) ? b : a));
    before = value(weakest);
    after = value(slot, target);
    if (weakest !== slot) Object.assign(next, { [slot]: worn[slot], [weakest]: targetId });
  }
  const bonus = bonusScore(loot, weights, worn);
  const total = Object.keys(worn).reduce((sum, s) => sum + value(Number(s)), 0) + bonus;
  if (!(total > 0)) return null;
  return (after - before + bonusScore(loot, weights, next) - bonus) / total;
}

// The phase to act in: Pre-raid while the guild gears up from dungeons (no raids in config.json's
// raidZones yet), the latest of WoWSims' phases once raiding starts
export const actingPhase = (loot, config) => (!raidZones(loot, config).raiding && loot.phases.includes(PRE_RAID) ? PRE_RAID : loot.phases.at(-1));
// Who has a score (Pre-BiS's grid, the officers' Gear-score tile): a BiS list and stat weights
// from WoWSims for their spec. Slots whose BiS isn't out yet are left out of the score
export const scored = (row) => Boolean(row.set && row.weights);
// The enchant a raider's WoWSims list has for each slot, for the open view's info by
// "Mangler enchant" or by a worn enchant that isn't it: { WRIST: { name: 'Superior Agility',
// gives: 'Agility +9', weaker } }.
// Only enchants out in the game's phase and not in config.json's enchantsNotOut (WoWSims calls
// Forever's SAF-T scope out; the game doesn't have it). A worn enchant that's another:
//   weaker   provably worth less: by the spec's weights, or without them the same stats but
//            less of them (Intellect +8 against Major Intellect's +10)
//   differs  can't be told apart: a proc or run speed on either side (Crusader, Minor
//            Speed), or other stats without weights. Not called worse: it may not be
// One as good or better by the weights is neither. row: a lootTable row
export function enchantPicks(loot, row, config = {}) {
  const out = {};
  const wornBySlotKey = Object.fromEntries((row.member.gear || []).map((g) => [g.slot, g]));
  const stats = loot.enchantStats || {};
  const worth = (effect) => (stats[effect] ? score({ stats: stats[effect] }, row.weights) : null);
  (row.set?.enchants || []).forEach((id, i) => {
    const e = loot.enchants?.[id];
    if (!e || (loot.gamePhase && e.phase > loot.gamePhase) || config.enchantsNotOut?.includes(e.name)) return;
    const worn = wornBySlotKey[GEAR_SLOTS[i]]?.enchantId;
    const same = worn === e.effect || (stats[worn] && JSON.stringify(stats[worn]) === JSON.stringify(stats[e.effect]));
    const [mine, theirs] = [worth(worn), worth(e.effect)];
    const weighed = mine != null && theirs != null;
    // Without weights: every stat it gives, the list's gives as much of, or more
    const less = stats[worn] && stats[e.effect]
      && Object.entries(stats[worn]).every(([k, v]) => v <= (stats[e.effect][k] ?? -Infinity));
    const other = Boolean(worn) && !same;
    const weaker = other && (weighed ? mine < theirs : Boolean(less));
    const differs = other && !weaker && !weighed;
    out[GEAR_SLOTS[i]] = { name: e.name, ...(e.gives && { gives: e.gives }), ...(weaker && { weaker: true }), ...(differs && { differs: true }) };
  });
  return out;
}

// The slots one spec's WoWSims lists enchant (a Set): in its sets out in the game's phase,
// with an enchant that's out too (not a later phase, not in config.json's enchantsNotOut)
function listSlots(loot, specData, config) {
  const slots = new Set();
  for (const set of Object.values(specData?.sets || {})) for (const i of outEnchants(loot, set, config)) slots.add(GEAR_SLOTS[i]);
  return slots;
}
// The slot indexes a set enchants, if the set and the enchant are out in the game's phase
function outEnchants(loot, set, config) {
  const out = (phase) => !loot.gamePhase || (phase ?? 1) <= loot.gamePhase;
  if (!out(set.phase)) return [];
  return (set.enchants || []).flatMap((id, i) => {
    const e = loot.enchants?.[id];
    return e && out(e.phase) && !config.enchantsNotOut?.includes(e.name) ? [i] : [];
  });
}
// Whether a held off-hand item (a tome, an orb) can be enchanted: some list out now enchants
// one (Forever's Enchant Off-Hand - Superior Intellect, on the mage's). Then every caster's
// held item counts (needsEnchant), also where their own list leaves it bare (warlocks) or
// has no enchants at all (healers)
const HELD = 5; // WoWSims' WeaponType for a held off-hand item
function heldEnchantOut(loot, config) {
  return Object.values(loot.specs || {}).some((spec) => Object.values(spec.sets || {}).some((set) =>
    loot.items?.[set.items?.[OFF_HAND]]?.weapon === HELD && outEnchants(loot, set, config).includes(OFF_HAND)));
}
const inOrder = (slots) => GEAR_SLOTS.filter((s) => slots.has(s));

// The slots that take an enchant for anyone without a list of their own (needsEnchant): the
// ones every WoWSims list that enchants anything enchants, in GEAR_SLOTS order. No cloak (the
// caster lists leave it bare: its Agility is for physical specs), no shoulders in phase 1
// (their raid enchants are phase 2); the off hand when a held item takes one
// (heldEnchantOut). Null without lists
export function enchantSlots(loot, config = {}) {
  const lists = Object.values(loot.specs || {}).map((spec) => listSlots(loot, spec, config)).filter((s) => s.size);
  if (!lists.length) return null;
  const held = heldEnchantOut(loot, config);
  return GEAR_SLOTS.filter((slot) => lists.every((s) => s.has(slot)) || (held && slot === 'OFF_HAND'));
}
// A raider's own: the slots their spec's lists enchant (a hunter's cloak and scope, a mage's
// none of those), else null for enchantSlots'. row: a lootTable row
export function rowEnchantSlots(loot, row, config = {}) {
  const own = row.spec ? listSlots(loot, loot.specs[row.spec.folder], config) : new Set();
  if (own.size && heldEnchantOut(loot, config)) own.add('OFF_HAND');
  return own.size ? inOrder(own) : null;
}

// Each scored raider's score in the acting phase (gearShare), by slug, for the fetch's officer
// stats; config with the guild's faction, as the page has it
export function teamScores(loot, members, config) {
  const { rows } = lootTable({ loot, members, seen: null, phase: actingPhase(loot, config), config });
  return Object.fromEntries(rows.filter((r) => scored(r) && r.bis.share != null).map((r) => [r.member.slug, r.bis.share]));
}

// The weights for a raider's playstyle: the spec's WoWSims preset whose label has one of its
// `prefer` words or its spec's name ("Turret" for a ranged hunter, "Pre-BiS - Arms", "Combat
// Sinister", "Subtlety"), the shortest label when several do; else the spec's default; else,
// while WoWSims has none for the spec, our stand-in (loot-specs.mjs standIn), marked standIn
// so the score can say whose they are. With the spec's `cast`, what a weapon's proc is
// worth to it (PROC_WORTH) and whether it stands in front of the target (a tank), loot-specs.mjs
export function specWeights(specData, spec, name) {
  const own = (w) => {
    if (!w) return w;
    const extra = { ...(spec?.cast && { cast: spec.cast }), ...(PROC_WORTH[spec?.folder] && { proc: PROC_WORTH[spec.folder] }), ...(/\/protection$/.test(spec?.folder || '') && { front: true }) };
    return Object.keys(extra).length ? { ...w, ...extra } : w;
  };
  const words = [...(spec?.prefer || []), String(name || '').toLowerCase()].filter(Boolean);
  const labels = Object.keys(specData?.presets || {}).sort((a, b) => a.length - b.length);
  for (const w of words) {
    const label = labels.find((l) => l.split(/[^a-z0-9]+/).includes(w));
    if (label) return own(specData.presets[label]);
  }
  if (specData?.weights) return own(specData.weights);
  return specData && spec?.standIn ? own({ ...spec.standIn, standIn: true }) : null;
}

// How close what they wear is to their BiS, as a share of its worth (0.97 = 97 %): both scored
// with the spec's weights (score), so a near-BiS item counts for its stats, not its name. Each
// slot is measured against the better of the two, so an item that beats the list's (an
// unfinished WoWSims list puts healer shoulders on an Arms warrior) is that slot's 100 % and
// the whole never passes 1. Enchants are in neither (items only). Trinkets are left out
// (weights can't value a proc), as is any slot where the worn or the BiS item is unknown to
// WoWSims (a quest reward it skipped), on both sides. Weapons count slot by slot, so a
// two-hander against main and off hand adds up. Null without weights or anything to compare.
// targets: the BiS item per slot index (the cells' items, officers' picks included); null for
// a slot whose BiS isn't one (not out yet, the other faction's), left out on both sides, as
// there's nothing to measure against
export function gearShare(loot, weights, worn, targets) {
  if (!weights) return null;
  let mine = 0;
  let best = 0;
  for (let slot = 0; slot < GEAR_SLOTS.length; slot++) {
    if (TRINKET_SLOTS.includes(slot) || targets[slot] === null) continue;
    const have = worn[slot] ? loot.items[worn[slot]] : null;
    const want = targets[slot] ? loot.items[targets[slot]] : null;
    if ((worn[slot] && !have) || (targets[slot] && !want)) continue;
    const own = have ? score(have, weights, slot) : 0;
    mine += own;
    best += Math.max(own, want ? score(want, weights, slot) : 0);
  }
  return best > 0 ? mine / best : null;
}

// Specs whose list goes by the gear where config.json's roles doesn't say (see lootTable):
// feral druids, Feral (cat) or Guardian (bear)
const GEAR_PICKED = { 11: ['Feral', 'Guardian'] };

// What a raider wears now, by slot index ({ 0: itemId, ... })
const wornBySlot = (m) => Object.fromEntries((m.gear || []).map((g) => [GEAR_SLOTS.indexOf(g.slot), g.id]).filter(([s]) => s >= 0));

// The whole table for a phase: one row per tracked raider, sorted by name, and who wants
// each item. A cell's status is 'obtained' (raid loot they have), 'own' (theirs to get, isOwn:
// had or not; never competition), 'competition' (2+ still need it), 'open' (only they need it)
// or 'none' (no target).
// A Subtlety rogue's list by the main hand they fight with: a dagger is Backstab's, anything
// else (a sword, mace or axe, as Fezeles' Persuader) Hemorrhage's, whose main hand isn't a
// dagger either (Deathbringer). The talents alone can't tell the two apart
const DAGGER = 2;
function bladeFor(spec, who, loot, config) {
  if (!spec || specName(who, config) !== 'Subtlety' || !spec.prefer?.includes('hemo')) return spec;
  const main = who.gear?.find((g) => g.slot === 'MAIN_HAND');
  const weapon = main && loot.items[main.id]?.weapon;
  return weapon && weapon !== DAGGER ? { ...spec, prefer: ['hemo', ...spec.prefer.filter((p) => p !== 'hemo')] } : spec;
}

export function lootTable({ loot, members, seen, overrides = {}, phase, config, now = Date.now() }) {
  const repo = loot.source.repo;
  const group = (id) => itemGroup(repo, id);
  const reset = lastReset(config.region, now);
  const raid = raidZones(loot, config);
  // Every raid, whichever of them the loot is from: what picks a raider's list, so looking at one
  // raid never swaps it for another (Onyxia alone gave the warlocks the fire Demonology list, as
  // their own has nothing from there; user, 2027-01-02). listZones: every lootZones, where the page
  // has left some out of config for its raid menu (loot.js raidConfig). Quest tokens' rewards don't
  // make a list a raid one: WoWSims' pre-raid-level ones have Onyxia's too
  const anyRaid = raidZones(loot, { ...config, lootZones: config.listZones || config.lootZones, raidZones: (config.raidZones || []).map((z) => (typeof z === 'object' ? { ...z, loot: true } : z)) });

  const rows = tracked(members, config).sort((a, b) => a.name.localeCompare(b.name, 'nb')).map((m) => {
    const id = String(m.id);
    const mine = overrides.targets?.[phase]?.[id] || {};
    const worn = wornBySlot(m);
    const firstSeen = seen?.chars?.[id] || {};
    const marked = overrides.obtained?.[id] || {};
    // Everything they have, as item groups: worn now, ever worn, marked by an officer, or named in
    // config.json's has (a tier piece bought with its token but not worn yet: the fetch only
    // sees what's on at logout; user, 2026-12-23): an item ID, or { item, at } with the day they
    // got it, for BiS denne reseten (user, 2026-12-28)
    const had = (config.has?.[m.name] || []).map((h) => (typeof h === 'object' ? h : { item: h }));
    const owned = new Set([...Object.values(worn), ...Object.keys(firstSeen), ...Object.keys(marked), ...had.map((h) => h.item)].map((i) => group(Number(i))));
    // WoWSims' pick for a slot of a set: the guild's faction's version of it (forFaction),
    // unless it isn't out yet (released): then the slot has no target, for an officer to pick
    // one, and hidden says which and why ('faction': the other side's only; 'later': not out
    // yet). Someone who has it shows it's out
    const pick = (set, slot) => {
      const listed = set?.items[slot] || 0;
      const ours = listed && forFaction(loot, listed, config);
      const wowsims = ours && (released(loot, ours, config) || owned.has(group(ours))) ? ours : 0;
      return { wowsims, hidden: listed && !wowsims ? { item: listed, why: ours ? 'later' : 'faction' } : null };
    };
    // Their WoWSims spec, set and weights, by the spec they play (specName)
    const listFor = (who) => {
      const spec = bladeFor(wowsimsSpec(repo, who, config), who, loot, config);
      const specData = spec && loot.specs[spec.folder];
      const usable = raid.raiding ? (s) => s.items.some((i) => i && isRaidLoot(loot.items[i], anyRaid)) : null;
      const listed = specData ? pickSet(specData.sets, phase, { prefer: spec.prefer, only: spec.only, guide: spec.guide, usable, variant: overrides.sets?.[id] ?? spec.variant }) : null;
      // Our own picks over the list's, for its phase: the spec's (loot-specs.mjs picks), then the
      // raider's (config.json's bis, by slot name)
      const picks = listed && spec.picks?.[listed.phase];
      // kept: their old BiS, had before the list changed (user, 2026-12-27: no BiS wasted on
      // getting it again), as { slot: { item, now } }, now the list's new one
      const kept = listed && config.kept?.[m.name]?.[listed.phase];
      const own = listed && { ...config.bis?.[m.name]?.[listed.phase], ...Object.fromEntries(Object.entries(kept || {}).map(([slot, k]) => [slot, k.item])) };
      // manual: the slots they change, which the pages say aren't the list's own
      const items = listed?.items.map((i, slot) => own?.[GEAR_SLOTS[slot]] ?? picks?.[slot] ?? i);
      const set = listed ? { ...listed, items, kept: kept || {}, manual: items.flatMap((i, slot) => (i === listed.items[slot] ? [] : [slot])) } : listed;
      return { spec, set, weights: specWeights(specData, spec, specName(who, config)) };
    };
    // A feral druid without a role in config.json: the bear or cat list, whichever their gear
    // is closer to (gearShare, each against its own picks and weights). The talents don't say
    // (dungeon tanks raid as cat, and the other way round), nor do the weapons (a staff
    // either way), so the gear does
    const trees = roleOf(m, config) ? null : GEAR_PICKED[m.classId];
    const { spec, set, weights } = trees?.includes(m.spec?.name)
      ? trees.map((name) => listFor({ ...m, spec: { ...m.spec, name } }))
        .map((list) => ({ ...list, share: gearShare(loot, list.weights, worn, GEAR_SLOTS.map((_, s) => (pick(list.set, s).hidden ? null : pick(list.set, s).wowsims))) ?? -1 }))
        .reduce((a, b) => (b.share > a.share ? b : a))
      : listFor(m);
    // The weapons a one-hander is measured against: their last dual-wield pair (fetch.mjs) while
    // they wear a two-hander and their list dual-wields, else what they wear
    const listMain = loot.items[set?.items[MAIN_HAND]];
    const dualList = listMain && listMain.hand !== HAND_TWO && loot.items[set.items[OFF_HAND]]?.dps;
    const weaponWorn = loot.items[worn[MAIN_HAND]]?.hand === HAND_TWO && dualList && m.dualWield
      ? { ...worn, [MAIN_HAND]: m.dualWield.main, [OFF_HAND]: m.dualWield.off } : worn;

    const cells = GEAR_SLOTS.map((_, slot) => {
      const override = mine[slot];
      const { wowsims, hidden } = pick(set, slot);
      const item = override ? override.item : wowsims;
      return {
        slot,
        item,
        override: Boolean(override),
        wowsims,
        hidden,
        has: Boolean(item) && owned.has(group(item)),
        // The list's new item, where this is their old BiS kept (config.json's kept)
        kept: set?.kept[GEAR_SLOTS[slot]]?.item === item ? set.kept[GEAR_SLOTS[slot]].now : null,
        wornNow: Boolean(item) && Object.values(worn).some((w) => group(w) === group(item)),
        own: Boolean(item) && isOwn(loot.items[item], raid, raidToken(repo, item)),
        // An officer's award or mark for it ({ at, award }), if any
        marked: (item && marked[item]) || null,
      };
    });

    // When each item became theirs: first worn, awarded or marked by an officer, or had by
    // config.json's has, whichever
    // came first (an award, worn after the next fetch, stays the award's date). Had before
    // we watched (0) is never new loot
    const dates = new Map();
    for (const [i, t] of Object.entries(firstSeen)) if (t) dates.set(Number(i), Date.parse(t));
    for (const [i, mark] of Object.entries(marked)) {
      if (!mark?.at || firstSeen[i] === 0) continue;
      const t = Date.parse(mark.at);
      if (!(dates.get(Number(i)) <= t)) dates.set(Number(i), t);
    }
    for (const { item, at } of had) {
      if (!at || firstSeen[item] === 0) continue;
      // The evening of that day, after the reset on a reset day
      const t = Date.parse(`${at}T20:00:00Z`);
      if (!(dates.get(item) <= t)) dates.set(item, t);
    }
    // Raid loot that became theirs since the reset: their raid-loot BiS targets, and whatever an
    // officer awarded them (Tildel; BiS or not, so it can be taken back). Other raid drops
    // (upgrades no one's BiS, picked up without an award) aren't what the council tracks (user,
    // 2026-12-18); their own targets (isOwn: crafts, dungeon drops) aren't the officers' to hand out
    const dated = [...dates];
    const targets = new Set(cells.filter((c) => c.item && !c.own).map((c) => group(c.item)));
    const counted = (i) => targets.has(group(i)) || (marked[i]?.award && isRaidLoot(loot.items[i], raid, raidToken(repo, i)));
    const lockout = dated.filter(([i, t]) => t >= reset && counted(i)).map(([i]) => i);

    // key: who the row is on the page (the slug until the roster has IDs)
    // marked: their officer awards and marks, by item ID ({ at, award }); got: when each item
    // became theirs (ms; none for what they had before we watched); owned: the item groups
    // they have
    // healer: on the Loot Council with Wowhead's guide lists, but no upgrade % (user, 2026-12-19)
    // The raid BiS they have of their list's raid BiS (not their own: crafts, dungeon drops):
    // the fair-share numbers officers weigh a drop by (user, 2026-12-18: only BiS counts, and
    // lists hold more or fewer raid items)
    const raidCells = cells.filter((c) => c.item && !c.own);
    const raidBis = { have: raidCells.filter((c) => c.has).length, of: raidCells.length };
    return { member: m, id, key: m.id != null ? id : m.slug, spec, set, worn, weights, cells, lockout, marked, got: Object.fromEntries(dates), owned, raidBis, weaponWorn, healer: raidRole(m, config) === 'healer' };
  });

  // Who still needs each item group, a tier piece by its token (rivalKey), as the drop they'd
  // share (the rows themselves: an ID could be missing, from a roster fetched before IDs were
  // kept, and would make everyone one raider)
  const needs = new Map();
  for (const row of rows) {
    for (const c of row.cells) {
      if (!c.item || c.has || c.own) continue;
      const g = rivalKey(loot, c.item);
      if (!needs.has(g)) needs.set(g, new Set());
      needs.get(g).add(row);
    }
  }
  for (const row of rows) {
    const bis = bisOf(row);
    for (const c of row.cells) {
      // Whatever they have is green ("Ferdig"), raid loot or their own: a row all green is a raider
      // who needs nothing more (user, 2026-12-17); the colours are for what's still to get
      c.status = !c.item ? 'none' : c.has ? 'obtained' : c.own ? 'own' : (needs.get(rivalKey(loot, c.item))?.size ?? 0) > 1 ? 'competition' : 'open';
      c.ownArmor = ownArmor(loot.items[c.item], row.member.classId);
      // No % for healers (user, 2026-12-19): no healing weights to measure by
      // Nor for a set piece whose bonuses we can't value (unvalued). In line (byNeed) those go by
      // raid BiS, then gear
      // WoWSims' own answer where it's been simmed (user, 2027-01-02: the % has to be right), else by weights
      c.weighed = c.item && !c.has && !row.healer && !unvalued(loot, loot.items[c.item]) ? inDps(row, bisUpgrade(loot, aimWeights(row), row.weaponWorn, bis, c.slot)) : null;
      c.upgrade = c.weighed == null ? null : simUpgrade(loot, row, bis, c.slot) ?? c.weighed;
      c.heavier = c.status === 'competition' && c.ownArmor === false && c.upgrade != null ? heavierOption(loot, row, c, config) : null;
    }
    // BiS x/n: every target, their own included, as how far along their gear is (raid loot
    // alone would be 0/0 for everyone before raiding, when dungeons give the gear); share: what
    // they wear against it, by worth (gearShare), where the spec has weights
    const targets = row.cells.filter((c) => c.item);
    row.bis = {
      have: targets.filter((c) => c.has).length,
      of: targets.length,
      // WoWSims' picks that can't be a target (not out yet, the other faction's)
      hidden: row.cells.filter((c) => c.hidden).length,
      share: gearShare(loot, row.weights, row.worn, row.cells.map((c) => (c.hidden ? null : c.item))),
    };
  }
  // raid: raidZones, for the page's own raid-loot checks
  return { rows, reset, raid };
}

// Everyone with an item as a target in the table, for the side panel and the item dropped
// view: still needs first, then fewest BiS; those who have it last. Each entry is { row,
// cell }: a raider with the item in two slots (two of a ring) is listed once.
// The drop an item is shared as: a tier piece's token (everyone whose class shares it, for the
// slot), a raid quest's token (everyone who wants one of its rewards), else its item group
export const rivalKey = (loot, id) => loot.items[id]?.token ?? tierToken(loot.source.repo, loot.items[id])?.key ?? raidToken(loot.source.repo, id)?.key ?? itemGroup(loot.source.repo, id);

// An officer's award (Tildel) from this reset, which can still be undone where it was given
export const givenNow = (table, marked) => Boolean(marked?.award) && Date.parse(marked.at) >= table.reset;

export function wantedBy(table, loot, itemId) {
  const g = rivalKey(loot, itemId);
  const out = [];
  for (const row of table.rows) {
    const cell = row.cells.find((c) => c.item && rivalKey(loot, c.item) === g && !c.has) ||
      row.cells.find((c) => c.item && rivalKey(loot, c.item) === g);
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

// Whether an item is for a raider's role, by its stats (Blizzard's stat indexes, loot.stats):
// tank stats (Defense, Block, Dodge, Parry) only for tanks; spell power with no physical stats
// for those whose weights value spell damage (casters, and Enhancement or Retribution where
// WoWSims weighs it); physical stats or a melee weapon's DPS only for those who value them
// (user, 2026-12-18); a wand or bow with no stats is left to the class rules
const TANK_STATS = [22, 23, 24, 25, 26];
const SPELL_STATS = [5, 6, 7, 8, 9, 10, 11];
const PHYSICAL_STATS = [0, 1, 14, 15];
const ANY_ROLE = new Set([2, 27, 28, 29, 32, 33, 34, 35, 36]);
export function suits(row, it) {
  const has = (list) => list.some((s) => it?.stats?.[s] > 0);
  const tank = simRole(row.spec?.folder) === 'tank';
  if (has(TANK_STATS)) return tank;
  const w = row.weights;
  if (!w) return true;
  const values = (list) => list.some((s) => (w.stats[s] || 0) > 0);
  const physical = has(PHYSICAL_STATS) || (it?.dps && it.type === 13 && !has(SPELL_STATS));
  if (has(SPELL_STATS) && !physical) return values([5]) || SPELL_STATS.some((s) => (w.stats[s] || 0) > 0);
  if (physical) return tank || values(PHYSICAL_STATS) || (w.mainHandDps || 0) > 0;
  // Anything else (MP5, Intellect, Spirit): for those whose weights value one of them; stamina,
  // armour and resistances alone fit anyone
  const rest = Object.keys(it?.stats || {}).map(Number).filter((st) => it.stats[st] > 0 && !ANY_ROLE.has(st));
  return !rest.length || values(rest);
}

// How much of their raid BiS a raider has, 0 to 1 (0 without any raid BiS on their list)
export const raidShare = (row) => (row.raidBis.of ? row.raidBis.have / row.raidBis.of : 0);

// How close a raider's gear is to BiS, 0 to 1, for weighing who gets what; none for healers, as
// with the upgrade % (user, 2027-01-02)
export const gearWorth = (row) => (row.healer ? null : row.bis.share);
// The upgrade % as the page shows it, in tenths, so two that read the same are a tie
const shownUp = (cell) => (cell.upgrade == null ? null : Math.round(cell.upgrade * 1000));
export const isLoss = (cell) => shownUp(cell) < 0;

// Who was in the raids (nights: roster.json's raidNights, oldest first), put on the table's rows as
// row.raids: { there, of, missedLast: when the last one was, if they weren't in it }; null without
// nights. And row.lineBis, the raid BiS they count as having in line (byNeed):
// what they have, but one more, up to what's usual on the team, for whoever missed the last raid
// (user, 2027-01-02: Tore's 0 put them above those the item was better for, when there was nothing
// for them to get that night). Only the head start goes: no one is put behind for not being there
export function addAttendance(table, nights = []) {
  const last = nights.at(-1);
  const usual = median(table.rows.filter((r) => r.raidBis.of).map((r) => r.raidBis.have)) ?? 0;
  for (const r of table.rows) {
    const was = (n) => n.who.includes(r.member.name);
    r.raids = last ? { there: nights.filter(was).length, of: nights.length, missedLast: was(last) ? null : Date.parse(last.at) } : null;
    const { have } = r.raidBis;
    r.lineBis = r.raids?.missedLast ? Math.max(have, Math.min(have + 1, usual)) : have;
  }
  return table;
}

// Whether an armour piece is the heaviest its wearer's class can use (leather for a rogue): a warrior
// after the same leather has mail and plate to choose from too. Null for what isn't armour by type
// (cloaks, rings, weapons)
const ownArmor = (it, classId) => (ARMOR_SLOTS.has(it?.type) && it.armor ? it.armor === MAX_ARMOR[classId] : null);
// The weights a row's BiS items are measured by: its own, but a tank on an offensive list by what that
// list is after, not what keeps them alive (user, 2027-01-02: Klementin's leather head read as a loss
// to plate, by stamina and armour). Stamina, defense, block, dodge and parry rating, armour, health
const SURVIVAL = [2, 22, 23, 25, 26, 27, 28, 29, 38, 39];
export const aimWeights = (row) => (row.weights && /\boffensive\b/.test(row.set?.variant || '')
  ? { ...row.weights, stats: { ...row.weights.stats, ...Object.fromEntries(SURVIVAL.map((s) => [s, 0])) } } : row.weights);
// A sim's name for a set of gear (scripts/sims.mjs writes its dps under it in data/sims.json): a
// hash of the setup and the 17 items, so the public file doesn't list the council's targets
export function simKey(setup, gear) {
  const text = `${setup}|${Array.from({ length: 17 }, (_, s) => gear[s] || 0).join()}`;
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
const rowSetup = (row) => (row.set ? simSetup(row.spec?.folder, row.set.variant) : null);
// What the sims say a BiS item gives (loot.sims: data/sims.json), null until both sets are simmed
function simUpgrade(loot, row, bis, slot) {
  const setup = loot.sims && rowSetup(row);
  const swap = setup && bisSwap(loot, aimWeights(row), row.weaponWorn, bis, slot);
  const [full, now] = swap ? [swap.full, swap.now].map((g) => loot.sims.dps[simKey(setup, g)]) : [];
  return full && now ? full / now - 1 : null;
}
// Every set of gear the table's upgrade % need simmed: [{ key, setup, gear }], once each
export function simRuns(table, loot) {
  const runs = new Map();
  for (const row of table.rows) {
    const setup = rowSetup(row);
    if (!setup) continue;
    for (const c of row.cells) {
      const swap = c.upgrade != null && bisSwap(loot, aimWeights(row), row.weaponWorn, bisOf(row), c.slot);
      for (const gear of swap ? [swap.full, swap.now] : []) runs.set(simKey(setup, gear), { key: simKey(setup, gear), setup, gear });
    }
  }
  return [...runs.values()];
}
// An upgrade in the row's own dps (loot-specs.mjs DPS_SHARE), so people on an item compare
const inDps = (row, gain) => (gain == null ? null : gain * (DPS_SHARE[row.spec?.folder] ?? 1));
// What someone after lighter armour than their own could wear instead (user, 2027-01-02: plate has one
// only 1.5 % worse than the leather everyone wants): the best piece for the slot that's heavier than
// it, so those who can only wear the light one can't use it. Out in the game, for their role, and
// better than what they wear. { item, gap: how much less it gives, as the upgrade %'s share }, null
// where there's none
const armorPieces = new WeakMap();
// A row's BiS gear, slot: item ID
const bisOf = (row) => Object.fromEntries(row.cells.filter((c) => c.item).map((c) => [c.slot, c.item]));
function heavierOption(loot, row, cell, config) {
  const bis = bisOf(row);
  if (!armorPieces.has(loot)) armorPieces.set(loot, Object.entries(loot.items).filter(([, it]) => ARMOR_SLOTS.has(it.type) && it.armor > 1).map(([id]) => Number(id)));
  const light = loot.items[cell.item].armor;
  let best = null;
  for (const id of armorPieces.get(loot)) {
    const it = loot.items[id];
    if (it.armor <= light || !fitsSlot(it, cell.slot, row.member.classId) || !released(loot, id, config) || !suits(row, it)) continue;
    const gain = inDps(row, bisUpgrade(loot, aimWeights(row), row.weaponWorn, bis, cell.slot, id));
    if (gain > 0 && !(best?.gain >= gain)) best = { item: id, gain };
  }
  return best && { item: best.item, gap: cell.weighed - best.gain };
}
// Nearly as good: the user's example was 1.5 percentage points, when the % was a share of gear score,
// about twice what it is in dps (DPS_SHARE)
const NEARLY = 0.008;
export const nearOption = (cell) => (cell.heavier && cell.heavier.gap <= NEARLY ? cell.heavier : null);
// What having one takes off their upgrade in line, in tenths of a %: half a percentage point, a little
// factor that settles a close call and no more (user, 2027-01-02)
const OPTION_COST = 5;
const weighedUp = (cell) => (shownUp(cell) ?? -1e6) - (nearOption(cell) ? OPTION_COST : 0);

// Who a contested drop goes to first, a suggestion for the officers (user, 2027-01-02: who has had
// less, and who it helps now): the fewest raid BiS (lineBis), then the biggest upgrade (a little
// less for whoever has a heavier piece nearly as good, nearOption), then the gear
// furthest from BiS, then their own armour type, then the smaller share of their raid BiS. Anyone it's a loss for in what they
// wear now is last, however little they've had. No number (healers, trinkets, tier pieces, a spec without
// weights): after those with one on the same count. Entries are wantedBy's { row, cell }
export const byNeed = (a, b) => isLoss(a.cell) - isLoss(b.cell)
  || (a.row.lineBis ?? a.row.raidBis.have) - (b.row.lineBis ?? b.row.raidBis.have)
  || weighedUp(b.cell) - weighedUp(a.cell)
  || (gearWorth(a.row) ?? 1) - (gearWorth(b.row) ?? 1)
  || Boolean(b.cell.ownArmor) - Boolean(a.cell.ownArmor)
  || raidShare(a.row) - raidShare(b.row)
  || a.row.member.name.localeCompare(b.row.member.name, 'nb');

// More than one in five of the raids missed: enough to mention (user, 2027-01-02: only past a limit)
export const missedMany = (r) => Boolean(r.raids) && r.raids.of - r.raids.there > r.raids.of / 5;

// Who's being left behind (user, 2027-01-02: "getting left behind or not noticed"): fewer raid BiS
// than is usual on the team (the median), or no more than that and gear in the team's lowest
// quarter. Against the team rather than fixed numbers, so it holds as everyone gears up. Not those
// who have all their raid BiS, nor those who've missed too many raids (oftenThere). { have, gear: the usual ones, low: the
// lowest quarter's gear, behind: Set of rows, worst first }
// Whether they've been in enough raids for having got little to say anything (user, 2027-01-02: not
// behind when they weren't there): in the last one, and no more than one in five missed
const oftenThere = (r) => !r.raids || (!r.raids.missedLast && !missedMany(r));
const sorted = (list) => [...list].sort((a, b) => a - b);
const median = (list) => sorted(list)[Math.floor((list.length - 1) / 2)] ?? null;
export function standing(table) {
  const team = table.rows.filter((r) => r.raidBis.of);
  const gears = team.map(gearWorth).filter((g) => g != null);
  const have = median(team.map((r) => r.raidBis.have));
  const gear = median(gears);
  const low = sorted(gears)[Math.ceil(gears.length / 4) - 1];
  const behind = team.filter((r) => r.raidBis.have < r.raidBis.of && oftenThere(r) && (r.raidBis.have < have
    || (r.raidBis.have === have && gearWorth(r) != null && gearWorth(r) <= low && gearWorth(r) < gear)))
    .sort((a, b) => a.raidBis.have - b.raidBis.have || (gearWorth(a) ?? 1) - (gearWorth(b) ?? 1)
      || a.member.name.localeCompare(b.member.name, 'nb'));
  return { have, gear, low, behind: new Set(behind) };
}

// A melee who raids with a two-hander (their list's main hand), as Retribution: a one-hander or an
// off hand isn't for them, whatever its numbers say (user, 2026-12-23). Only the classes whose
// weapon is their damage: a feral druid's or a caster's one-hander with an off hand is fine
const WEAPON_CLASSES = new Set([1, 2, 7]);
const twoHander = (loot, row) => WEAPON_CLASSES.has(row.member.classId) && (row.weights?.mainHandDps || 0) > 0
  && loot.items[row.set?.items[MAIN_HAND]]?.hand === HAND_TWO;

// Who could take a raid drop that no one still needs as BiS (no lists yet, or it's no one's):
// raiders whose class can use it, in their own armour type, whose role it's for (suits), with the
// weapons they raid with (twoHander), who don't have it. Not healers (no healing weights to say
// it's an upgrade), nor anyone it's a known loss for. The biggest upgrade first, as the % shown
// (user, 2026-12-23), then the one with the least of their raid BiS (raidShare), then the least BiS
// this lockout. Each entry is { row, cell } as wantedBy's, the cell standing in
// for the slot it would go in: { slot, upgrade, has, marked }
export function takers(table, loot, itemId) {
  const it = loot.items[itemId];
  // A token is wanted only as the pieces it buys (wantedBy): no one "takes" the token itself
  if (it?.token) return [];
  const g = itemGroup(loot.source.repo, itemId);
  const out = [];
  for (const row of table.rows) {
    const classId = row.member.classId;
    if (ARMOR_SLOTS.has(it?.type) && it.armor && it.armor !== MAX_ARMOR[classId]) continue;
    const slot = SLOT_TYPE.findIndex((_, s) => fitsSlot(it, s, classId));
    if (slot < 0) continue;
    const has = row.owned.has(g);
    const marked = row.marked[itemId] || null;
    // Given it this reset: they stay, so it can be taken back (Angre)
    if (has && givenNow(table, marked)) {
      out.push({ row, cell: { slot, has, marked, upgrade: null } });
      continue;
    }
    if (has || row.healer || !suits(row, it)) continue;
    if ((slot === OFF_HAND || (slot === MAIN_HAND && it.hand !== HAND_TWO)) && twoHander(loot, row)) continue;
    const gain = unvalued(loot, it) ? null : inDps(row, upgrade(loot, row.weights, row.weaponWorn, slot, itemId, row.set?.items[OFF_HAND]));
    if (gain != null && gain < 0) continue;
    out.push({ row, cell: { slot, has, marked, upgrade: gain } });
  }
  return out.sort((a, b) => a.cell.has - b.cell.has
    || (b.cell.upgrade ?? -Infinity) - (a.cell.upgrade ?? -Infinity)
    || raidShare(a.row) - raidShare(b.row)
    || a.row.lockout.length - b.row.lockout.length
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

// A two-hander (it fills the off hand too)
export const isTwoHand = (item) => item?.hand === HAND.two;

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

// The items a raider could have as a slot's target, those matching every word of the search,
// out in the game (released, config: config.json's). The items the spec's WoWSims lists use for
// that kind of slot, in any of its sets for the phase they follow (the alternatives to their
// BiS; another phase's lists can be placeholders, as Forever's warrior phase 1 is), come first;
// then the rest. Each group best for their spec first, by the weights, without weights by item
// level (equal values by item level). Trinkets by their plain stats too (Behemoth Bones' attack
// power), though a proc isn't valued (Hand of Justice scores next to nothing): that's what
// WoWSims' picks leading the list is for. In the main hand a one-hander counts with the off
// hand it goes with (what they wear there, else their off-hand BiS), so a dagger and its
// off hand rank as the pair against a two-hander, not as half of it. Only the ranking: the BiS
// % (gearShare) measures slot by slot as before
export function slotCandidates(loot, row, slot, query = '', config = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const trinket = TRINKET_SLOTS.includes(slot);
  const kind = RING_SLOTS.includes(slot) ? RING_SLOTS : trinket ? TRINKET_SLOTS : [slot];
  // The spec's own playstyle's sets (loot-specs.mjs `only`), in the phase they follow
  const ownStyle = (s) => !row.spec?.only || row.spec.only.some((w) => setWords(s).includes(w));
  const sets = Object.values((row.spec && loot.specs[row.spec.folder]?.sets) || {}).filter((s) => (!row.set || s.phase === row.set.phase) && ownStyle(s));
  const listed = new Set(sets.flatMap((s) => kind.map((i) => s.items[i]).filter(Boolean)));
  const offId = row.worn?.[OFF_HAND] || row.cells?.[OFF_HAND]?.item || 0;
  const offScore = slot === MAIN_HAND && offId && loot.items[offId] ? score(loot.items[offId], row.weights, OFF_HAND) ?? 0 : 0;
  const value = (it) => {
    const own = score(it, row.weights, slot);
    if (trinket) return own ?? 0;
    if (own == null) return it.ilvl;
    return own + (slot === MAIN_HAND && !isTwoHand(it) ? offScore : 0);
  };
  return Object.entries(loot.items)
    .filter(([id, it]) => fitsSlot(it, slot, row.member.classId) && released(loot, id, config) && words.every((w) => it.name.toLowerCase().includes(w)))
    .map(([id, it]) => ({ id: Number(id), item: it, listed: listed.has(Number(id)), value: value(it) }))
    .sort((a, b) => b.listed - a.listed || b.value - a.value || b.item.ilvl - a.item.ilvl);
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

// config.json as the front page reads BiS lists (its %, enchant hints and BiS sheet), not by the
// Loot Council's own choices (user, 2026-12-19): everyone on the raider ranks, and raidTeam's too (pageTeam),
// and every raid's loot (not only the council's: Barrow Deeps', its tier tokens), so a list with
// Barrow Deeps items counts as a raid list here too. Shared by the fetch and the page, so the
// list shown is the one the % is against
export const pageConfig = (config) => ({
  ...config,
  raidTeam: undefined,
  pageTeam: config.raidTeam,
  raidZones: (config.raidZones || []).map((z) => (typeof z === 'object' ? { ...z, loot: true } : z)),
});

// Every spec's own list, for a raider who isn't ours (the addon's list, lewt-export.mjs): a table
// as lootTable's with a row per class and spec that has nothing yet. Each row's member: { classId,
// spec: { name } }
export function specTable({ loot, phase, config }) {
  const members = Object.entries(WOWSIMS_SPECS[loot.source.repo] || {}).flatMap(([classId, specs]) =>
    Object.entries(specs).filter(([, spec]) => !spec.alias).map(([name]) => ({
      id: `${classId} ${name}`, name: `${classId} ${name}`, slug: `${classId} ${name}`, classId: Number(classId), spec: { name },
      level: config.maxLevel || 60, rank: 0, gear: [],
    })));
  // Named in roles, so nothing is guessed from the gear (a feral's cat or bear list)
  const roles = Object.fromEntries(members.map((m) => [m.name, m.spec.name]));
  return lootTable({ loot, members, seen: null, phase, config: { ...config, raidTeam: undefined, roles, anyone: true } });
}

// A list's items had and in all, those not out yet among them (hidden): the BiS list's "5/16"
export const bisCount = (row) => ({ have: row.bis.have, of: row.bis.of + row.cells.filter((c) => !c.item && c.hidden?.item).length });

// The Loot Council's BiS for the front page, whose list must be the same (user, 2026-12-23). The
// officers' edits and the items ever worn are encrypted, so the fetch, which can read them, puts
// what differs on the roster: picks, each slot whose target isn't the list's own ({ slot: item ID }),
// and had, the targets they have but don't wear. row: with the council's data; plain: without
export function councilBis(row, plain) {
  const picks = Object.fromEntries(row.cells.filter((c) => c.item && c.item !== plain.cells[c.slot].item).map((c) => [c.slot, c.item]));
  const had = [...new Set(row.cells.filter((c) => c.has && !c.wornNow).map((c) => c.item))];
  return { ...(Object.keys(picks).length && { picks }), ...(had.length && { had }) };
}
// And back into lootTable's terms on the page (members' m.council)
export const fromCouncil = (members, phase) => ({
  overrides: { targets: { [phase]: Object.fromEntries(members.filter((m) => m.council?.picks).map((m) => [m.id, Object.fromEntries(Object.entries(m.council.picks).map(([slot, item]) => [slot, { item }]))])) } },
  seen: { chars: Object.fromEntries(members.filter((m) => m.council?.had).map((m) => [m.id, Object.fromEntries(m.council.had.map((id) => [id, 0]))])) },
});

// The log of raid BiS given out (each raider's raidBis, item by item): [{ row, item, at }], newest
// first, at when it became theirs (ms); those whose day isn't known (null) last
export const lootLog = (table, loot) => table.rows.flatMap((row) => {
  const group = (id) => itemGroup(loot.source.repo, id);
  const at = (id) => row.got[id] ?? Object.entries(row.got).find(([i]) => group(Number(i)) === group(id))?.[1] ?? null;
  return row.cells.filter((c) => c.item && !c.own && c.has).map((c) => ({ row, item: c.item, at: at(c.item) }));
}).sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.row.member.name.localeCompare(b.row.member.name, 'nb'));

// How many raid BiS each raider got the last reset they got any, and how long ago that is, by row
// key: { count, ago: 0 for this reset, 1 for the one before }. Only those with a known day
export function lastBis(table, loot) {
  const out = new Map();
  for (const { row, at } of lootLog(table, loot)) {
    if (!at) continue;
    const ago = at >= table.reset ? 0 : Math.ceil((table.reset - at) / (7 * DAY));
    const last = out.get(row.key);
    if (!last) out.set(row.key, { count: 1, ago });
    else if (last.ago === ago) last.count += 1;
  }
  return out;
}

// Whose list a set is: WoWSims', or a guide's site
export const listSite = (set) => (set?.source === 'wowhead' ? set.site || 'Wowhead' : 'WoWSims');

// A tier piece's (or token's) "Token (Paladin, Rogue, Priest)", '' for other items
export const tokenText = (loot, it) => {
  const classes = it?.tokenClasses || tierToken(loot.source.repo, it)?.classes;
  return classes ? `Token (${classes})` : '';
};
// Where an item comes from, for both pages: "Kathris the Haunted · Hyjal Summit".
// A source for the other side (an Alliance vendor or reputation) gives way to ours where the
// item has both. Reputation leads (the vendor is only where it's bought): "Reputation · Frostwolf
// Clan". A vendor in one of the guild's raids sells for tokens ("Token · Molten Core"), any other
// is named ("Grunnda Wolfheart · Alterac Valley"), a quest too ("Quest · Blackmaw
// Reclamation"). No source but binds when equipped: a world drop, "BoE" (scripts/wowsims.mjs
// asks Wowhead for both)
const SIDES = { alliance: 1, horde: 2 };
// faction: the guild's; raid: raidZones' (lootTable returns it); withToken: a tier piece's
// "Token (…)" at the end
export function sourceText(loot, it, { faction, raid, withToken = true } = {}) {
  const side = SIDES[String(faction || '').toLowerCase()];
  // A raid quest's reward: its token and where that drops ("Head of Onyxia · Onyxia's Lair")
  const quest = (RAID_TOKEN_QUESTS[loot.source.repo] || []).find((t) => t.items.some((id) => it && loot.items[id] === it));
  if (quest) return [quest.name, loot.zones[quest.zone]].filter(Boolean).join(' · ');
  const all = it?.sources || [];
  const ours = all.filter((s) => !s.side || !side || s.side === side);
  const sources = ours.length ? ours : all;
  if (!sources.length) {
    // A tier piece: where its token drops, then the token and the classes sharing it
    // ("Kathris the Haunted · Hyjal Summit · Token (Paladin, Rogue, Priest)")
    const token = tierToken(loot.source.repo, it);
    if (token) return [token.boss, loot.zones[token.zone], withToken && tokenText(loot, it)].filter(Boolean).join(' · ');
    return it?.boe ? 'BoE' : null;
  }
  const s = sources.find((x) => x.kind === 'rep') || sources[0];
  // A token's own sheet: where it drops only, the list under it shows who shares it (user, 2026-12-19)
  if (s.kind === 'drop') return [loot.bosses[s.boss] || s.name, loot.zones[s.zone]].filter(Boolean).join(' · ') || 'Drop';
  if (s.kind === 'quest') return ['Quest', s.name].filter(Boolean).join(' · ');
  if (s.kind === 'rep') return ['Reputation', loot.factions?.[s.faction]].filter(Boolean).join(' · ');
  if (s.kind === 'vendor') {
    if (s.zone && raid?.ids.has(s.zone)) return ['Token', loot.zones[s.zone]].filter(Boolean).join(' · ');
    return [s.npc, loot.zones[s.zone]].filter(Boolean).join(' · ') || 'Vendor';
  }
  return { crafted: 'Crafted', pvp: 'PvP' }[s.kind];
}
