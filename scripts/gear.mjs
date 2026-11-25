// Gear the fetch shouldn't take at face value. A character logged out with a fishing pole in
// hand (Nat Pagle's Extreme Angler FC-5000, a plain Strong Fishing Pole) isn't wielding it in
// a raid: their real weapons stay what the last run saw, until they log out with weapons again.

// A fishing pole, by Blizzard's item subclass (config.json's locale is English)
export const isFishingPole = (g) => g?.slot === 'MAIN_HAND' && g.subclass === 'Fishing Pole';

// The gear with the last run's weapons (main and off hand, a fishing pole being two-handed) in
// place of a fishing pole. As it is when there's no fishing pole, or nothing better from last
// time (no previous gear, or a fishing pole then too)
export function withoutFishingPole(gear, previous) {
  if (!gear?.some(isFishingPole)) return gear;
  const weapons = (previous || []).filter((g) => g.slot === 'MAIN_HAND' || g.slot === 'OFF_HAND');
  if (!weapons.length || weapons.some(isFishingPole)) return gear;
  // In the fishing pole's place, so the gear stays in Blizzard's order
  return gear.flatMap((g) => (g.slot === 'MAIN_HAND' ? weapons : g.slot === 'OFF_HAND' ? [] : [g]));
}
