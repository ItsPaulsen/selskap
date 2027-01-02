// Gear the fetch shouldn't take at face value. Logged out with a fishing pole in hand, Carrot on
// a Stick, the PvP trinket or a Winter Veil hat on, or a skinning knife out, a character isn't wearing that in a raid:
// their real gear stays what the last run saw (keepRealGear).

// A fishing pole, by Blizzard's item subclass (config.json's locale is English)
export const isFishingPole = (g) => g?.slot === 'MAIN_HAND' && g.subclass === 'Fishing Pole';
// Trinkets worn for something other than raiding, which never count as real gear either, however
// long they're worn: Carrot on a Stick (mount speed), Seal and Rune of the Dawn (Scourgestones
// in the Plaguelands)
const UTILITY_TRINKETS = new Set([11122, 13209, 19812]);
// The PvP trinket (breaks stuns), by name: Forever's Greater Insignia of the Horde/Alliance and
// Classic's class versions (Insignia of the Horde/Alliance) share it
const isPvpTrinket = (g) => /^TRINKET_/.test(g?.slot) && /^(Greater )?Insignia of the (Horde|Alliance)$/.test(g.name);
// An item the fetch never takes as real gear: a fishing pole, a utility or PvP trinket
// Necks worn for a quest or a door, not raiding: Amulet of Draconic Subversion (the Onyxia
// attunement's disguise) and Drakefire Amulet (Onyxia's key) (user, 2026-12-08)
const UTILITY_NECKS = new Set([16787, 16309]);
const isUtilityNeck = (g) => g?.slot === 'NECK' && UTILITY_NECKS.has(g.id);
// Holiday hats worn for fun: Winter Veil's Red and Green Winter Hat (user, 2026-12-17)
const HOLIDAY_HATS = new Set([21524, 21525]);
const isHolidayHat = (g) => g?.slot === 'HEAD' && HOLIDAY_HATS.has(g.id);
export const isUtility = (g) => isFishingPole(g) || UTILITY_TRINKETS.has(g?.id) || isPvpTrinket(g) || isUtilityNeck(g) || isHolidayHat(g);

// How far below the last run's item an item has to be to count as a utility swap (Carrot on a
// Stick and Nat Pagle's are item level 50, pre-BiS gear 58 to 65), and how long it's worn before
// it's taken as a real change (an item sold or lost, a worse one in its place)
export const DROP = 10;
export const ACCEPT_DAYS = 3;
const DAY = 864e5;

const WEAPONS = ['MAIN_HAND', 'OFF_HAND'];
const PAIRS = [['FINGER_1', 'FINGER_2'], ['TRINKET_1', 'TRINKET_2']];
// What isn't gear to measure: shirt, tabard, ammo
const SKIP = new Set(['SHIRT', 'TABARD', 'AMMO']);

// The gear with the last run's items where today's are a utility swap: a fishing pole or a
// utility trinket (isUtility), or an item DROP or more item levels below the one before. Weapons go as a set (a
// fishing pole or a knife leaves the off hand empty); rings and trinkets as pairs, whichever
// slot they're in, so a swap never shows one item twice. A lower item worn for ACCEPT_DAYS is
// taken as real; a utility item never is.
// previous: the last run's gear (what the site showed); held: { slot: { id, since } }, the
// lower items being held back and since when (the last run's); now: ms.
// Returns { gear, held }: the gear to show, in Blizzard's order, and what's held back now
export function keepRealGear(gear, previous, held = {}, now = Date.now()) {
  if (!gear || !previous?.length) return { gear, held: {} };
  const before = Object.fromEntries(previous.map((g) => [g.slot, g]));
  const out = Object.fromEntries(gear.map((g) => [g.slot, g]));
  const nextHeld = {};
  // Whether to hold an item back for another: a utility item (for a real one), or lower by DROP
  // or more and not worn for ACCEPT_DAYS yet. Notes it in nextHeld
  const hold = (slot, item, instead) => {
    const utility = isUtility(item) && !isUtility(instead);
    const lower = item?.ilvl != null && instead?.ilvl != null && instead.ilvl - item.ilvl >= DROP;
    if (!instead || item?.id === instead.id || !(utility || lower)) return false;
    const since = held[slot]?.id === item?.id ? held[slot].since : now;
    if (!utility && Date.parse(since) <= now - ACCEPT_DAYS * DAY) return false;
    nextHeld[slot] = { id: item?.id ?? null, since: typeof since === 'number' ? new Date(since).toISOString() : since };
    return true;
  };
  // Weapons: by the main hand, as a set
  if (out.MAIN_HAND && before.MAIN_HAND && hold('MAIN_HAND', out.MAIN_HAND, before.MAIN_HAND)) {
    for (const s of WEAPONS) {
      if (before[s]) out[s] = before[s];
      else delete out[s];
    }
  } else if (out.OFF_HAND && before.OFF_HAND && hold('OFF_HAND', out.OFF_HAND, before.OFF_HAND)) {
    out.OFF_HAND = before.OFF_HAND;
  }
  // Rings and trinkets: a low one gives way to the best real item of the last run's pair it isn't
  // wearing
  for (const pair of PAIRS) {
    const wornIds = new Set(pair.map((s) => out[s]?.id));
    const spare = pair.map((s) => before[s]).filter((g) => g && !wornIds.has(g.id) && !isUtility(g)).sort((a, b) => (b.ilvl ?? 0) - (a.ilvl ?? 0));
    for (const s of pair) {
      if (out[s] && spare.length && hold(s, out[s], spare[0])) out[s] = { ...spare.shift(), slot: s };
    }
  }
  // Every other slot against itself
  for (const [slot, item] of Object.entries(out)) {
    if (SKIP.has(slot) || WEAPONS.includes(slot) || PAIRS.flat().includes(slot)) continue;
    if (hold(slot, item, before[slot])) out[slot] = before[slot];
  }
  // In Blizzard's order, with a weapon slot the swap emptied or filled where it goes
  const order = gear.map((g) => g.slot);
  for (const s of WEAPONS) if (out[s] && !order.includes(s)) order.splice(order.indexOf('MAIN_HAND') + 1 || order.length, 0, s);
  return { gear: order.filter((s) => out[s]).map((s) => out[s]), held: nextHeld };
}

// The saved raid gear with the PvP weapons worn now: PvP gear is mostly hidden, but its weapons
// are usually a PvE upgrade (user, 2027-01-02). Main and off hand go as a set, so a two-hander
// never gets an off hand from another day; the ranged slot by itself.
// saved: the raid gear; worn: what they have on; isPvp: whether an item is from PvP.
// Returns saved itself when there is no PvP weapon to show
export function withPvpWeapons(saved, worn, isPvp) {
  const weapon = (slot) => worn?.some((g) => g.slot === slot && g.itemClass === 2 && isPvp(g));
  const slots = [...(WEAPONS.some(weapon) ? WEAPONS : []), ...(weapon('RANGED') ? ['RANGED'] : [])];
  if (!saved || !slots.length) return saved;
  const out = saved.filter((g) => !slots.includes(g.slot));
  // Where Blizzard has them: after the armour, before the tabard and ammo
  const end = out.findIndex((g) => ['TABARD', 'AMMO', ...(slots.includes('RANGED') ? [] : ['RANGED'])].includes(g.slot));
  const melee = out.findLastIndex((g) => WEAPONS.includes(g.slot)) + 1;
  out.splice(melee || (end < 0 ? out.length : end), 0, ...slots.map((s) => worn.find((g) => g.slot === s)).filter(Boolean));
  return out;
}
