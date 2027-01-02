// Tests for the fetch's gear checks (scripts/gear.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFishingPole, keepRealGear, withPvpWeapons } from '../scripts/gear.mjs';

const NOW = Date.parse('2026-11-25T12:00:00Z');
const DAY = 864e5;
const it = (slot, id, ilvl, extra = {}) => ({ slot, id, ilvl, name: `Item ${id}`, ...extra });
const pole = it('MAIN_HAND', 19022, 50, { subclass: 'Fishing Pole' });
const sword = it('MAIN_HAND', 1, 60);
const shield = it('OFF_HAND', 2, 60);
const head = it('HEAD', 3, 61);
const bow = it('RANGED', 4, 60);
const heart = it('TRINKET_1', 22321, 61);
const breadth = it('TRINKET_2', 13965, 63);
const carrot = (slot) => it(slot, 11122, 50);

test('a fishing pole keeps the last weapons, in their place, for as long as it takes', () => {
  assert.equal(isFishingPole(pole), true);
  assert.equal(isFishingPole(sword), false);
  const { gear, held } = keepRealGear([head, pole, bow], [head, sword, shield, bow], {}, NOW);
  assert.deepEqual(gear, [head, sword, shield, bow]);
  assert.deepEqual(held, { MAIN_HAND: { id: 19022, since: new Date(NOW).toISOString() } });
  // A week later, still fishing: still the sword (a fishing pole is never raid gear)
  const later = keepRealGear([head, pole, bow], gear, held, NOW + 7 * DAY);
  assert.deepEqual(later.gear, [head, sword, shield, bow]);
});

test('Carrot on a Stick gives way to the trinket it replaced, never showing one twice', () => {
  // Heart moved to the first slot, the carrot in the second: Blackhand's Breadth stays
  const { gear } = keepRealGear([head, { ...heart }, carrot('TRINKET_2')], [head, heart, breadth], {}, NOW);
  assert.deepEqual(gear.map((g) => [g.slot, g.id]), [['HEAD', 3], ['TRINKET_1', 22321], ['TRINKET_2', 13965]]);
});

test('the PvP trinket (Greater Insignia of the Horde) gives way to the trinket it replaced, however long', () => {
  const insignia = it('TRINKET_2', 274444, 1, { name: 'Greater Insignia of the Horde' });
  const first = keepRealGear([head, heart, insignia], [head, heart, breadth], {}, NOW);
  assert.deepEqual(first.gear.map((g) => g.id), [3, 22321, 13965]);
  const later = keepRealGear([head, heart, insignia], first.gear, first.held, NOW + 7 * DAY);
  assert.deepEqual(later.gear.map((g) => g.id), [3, 22321, 13965]);
});

test('the Onyxia quest necks (Draconic Subversion, Drakefire Amulet) give way to the real neck, however long', () => {
  const neck = it('NECK', 18723, 63);
  for (const id of [16787, 16309]) {
    const quest = it('NECK', id, id === 16787 ? 1 : 63);
    const first = keepRealGear([head, quest], [head, neck], {}, NOW);
    assert.deepEqual(first.gear.map((g) => g.id), [3, 18723]);
    const later = keepRealGear([head, quest], first.gear, first.held, NOW + 7 * DAY);
    assert.deepEqual(later.gear.map((g) => g.id), [3, 18723]);
  }
});

test('a Winter Veil hat gives way to the real head, however long', () => {
  const hat = it('HEAD', 21524, 1);
  const first = keepRealGear([hat, bow], [head, bow], {}, NOW);
  assert.deepEqual(first.gear.map((g) => g.id), [3, 4]);
  const later = keepRealGear([hat, bow], first.gear, first.held, NOW + 7 * DAY);
  assert.deepEqual(later.gear.map((g) => g.id), [3, 4]);
});

test('a much lower item worn for 3 days is taken as real; a small step down at once', () => {
  const low = it('HEAD', 9, 48);
  const day1 = keepRealGear([low], [head], {}, NOW);
  assert.deepEqual(day1.gear, [head]);
  const day3 = keepRealGear([low], day1.gear, day1.held, NOW + 3 * DAY);
  assert.deepEqual([day3.gear, day3.held], [[low], {}]);
  // 5 below: a real swap, shown now
  const step = it('HEAD', 8, 56);
  assert.deepEqual(keepRealGear([step], [head], {}, NOW).gear, [step]);
  // Nothing from last time: as it is
  assert.deepEqual(keepRealGear([low], null, {}, NOW).gear, [low]);
  assert.equal(keepRealGear(null, [head], {}, NOW).gear, null);
});

test('PvP weapons show in the saved raid gear, the rest of the PvP gear does not', () => {
  const pvp = (g) => g.id >= 900;
  const wpn = (slot, id) => it(slot, id, 68, { itemClass: 2 });
  const [axe, dagger, gun] = [wpn('MAIN_HAND', 10), wpn('OFF_HAND', 11), wpn('RANGED', 12)];
  const tabard = it('TABARD', 13, 1);
  const saved = [head, axe, dagger, gun, tabard];
  const pvpHead = it('HEAD', 900, 68, { itemClass: 4 });
  const ids = (gear) => gear.map((g) => g.id);

  // A PvP sword with the same off hand: in the axe's place, the bow and the head as saved
  assert.deepEqual(ids(withPvpWeapons(saved, [pvpHead, wpn('MAIN_HAND', 901), dagger, wpn('RANGED', 14)], pvp)), [3, 901, 11, 12, 13]);
  // A PvP two-hander: the saved off hand goes
  assert.deepEqual(ids(withPvpWeapons(saved, [wpn('MAIN_HAND', 902)], pvp)), [3, 902, 12, 13]);
  // A PvP bow: only the ranged slot
  assert.deepEqual(ids(withPvpWeapons(saved, [wpn('MAIN_HAND', 15), wpn('RANGED', 903)], pvp)), [3, 10, 11, 903, 13]);
  // No PvP weapon (armour, a PvP shield), or nothing worn: as saved
  assert.equal(withPvpWeapons(saved, [pvpHead, axe, it('OFF_HAND', 904, 68, { itemClass: 4 })], pvp), saved);
  assert.equal(withPvpWeapons(saved, null, pvp), saved);
});
