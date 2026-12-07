// What the open view's 3D character (Wowhead's model viewer, site/model3d.mjs) needs from
// the fetch, with config.json's `modelviewer` set: each character's look (Blizzard's
// appearance) and, per worn item, the viewer's slot and the display ID (Wowhead's) of the
// item it looks like: its transmog's, if it has one.

// The viewer's slot for a worn item, by its inventory type; null for what it doesn't draw
// (neck, rings, trinkets, ranged, which hangs out of sight in the standing pose).
// One-handers go by the hand they're in: main hand 21, off hand 22
const SLOTS = {
  HEAD: 1, SHOULDER: 3, BODY: 4, CHEST: 5, ROBE: 20, WAIST: 6, LEGS: 7, FEET: 8, WRIST: 9,
  HAND: 10, CLOAK: 16, TABARD: 19, TWOHWEAPON: 17, WEAPONMAINHAND: 21, WEAPONOFFHAND: 22,
  SHIELD: 14, HOLDABLE: 23,
};
export function modelSlot(it) {
  const type = it.inventory_type?.type;
  if (type === 'WEAPON') return it.slot?.type === 'OFF_HAND' ? 22 : 21;
  return SLOTS[type] ?? null;
}

// Transmogged to nothing: the game's "Hidden Helm", "Hidden Shoulder" and so on (by name, in
// config.json's English locale), so the 3D character shows that slot bare, as in the game
export const hiddenByTransmog = (it) => /^Hidden /.test(it.transmog?.item?.name || '');

// The Guild Tabard (worn, or as a transmog): the game paints the guild's crest on it, and
// Wowhead's viewer can't take a crest, so it would show a blank tabard. Left off instead
const GUILD_TABARD = 5976;
export const looksLikeGuildTabard = (it) => (it.transmog?.item?.id ?? it.item?.id) === GUILD_TABARD;

// A character's look: race, gender and every customization choice (skin, face, hair...)
export function slimLook(appearance) {
  if (!appearance?.playable_race) return null;
  return {
    race: appearance.playable_race.id,
    female: appearance.gender?.type === 'FEMALE',
    custom: (appearance.customizations || []).map((c) => [c.option.id, c.choice.id]),
  };
}

// An item's display ID (the model the viewer loads) from Wowhead's item XML, which has
// WoW Forever's items too (Blizzard's item data doesn't, nor any display IDs). game:
// Wowhead's database (config.json's wowhead), Classic without one. Null when it has none
export async function displayId(id, game = 'classic') {
  const res = await fetch(`https://www.wowhead.com/${game}/item=${id}&xml`);
  if (!res.ok) throw new Error(`Wowhead: ${res.status}`);
  const match = /<icon displayId="(\d+)"/.exec(await res.text());
  return match ? Number(match[1]) : null;
}
