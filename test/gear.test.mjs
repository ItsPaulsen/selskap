// Tests for the fetch's gear checks (scripts/gear.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFishingPole, withoutFishingPole } from '../scripts/gear.mjs';

const pole = { slot: 'MAIN_HAND', id: 19022, name: "Nat Pagle's Extreme Angler FC-5000", subclass: 'Fishing Pole' };
const sword = { slot: 'MAIN_HAND', id: 1, name: 'Sword', subclass: 'Sword' };
const shield = { slot: 'OFF_HAND', id: 2, name: 'Shield', subclass: 'Shield' };
const head = { slot: 'HEAD', id: 3, name: 'Helm' };
const bow = { slot: 'RANGED', id: 4, name: 'Bow' };

test('a fishing pole in hand keeps the last run\'s weapons, in their place', () => {
  assert.equal(isFishingPole(pole), true);
  assert.equal(isFishingPole(sword), false);
  assert.deepEqual(withoutFishingPole([head, pole, bow], [head, sword, shield, bow]), [head, sword, shield, bow]);
  // No fishing pole: as it is
  const now = [head, sword, bow];
  assert.equal(withoutFishingPole(now, [head, pole]), now);
  // Nothing better from last time: the fishing pole stays
  assert.deepEqual(withoutFishingPole([head, pole], null), [head, pole]);
  assert.deepEqual(withoutFishingPole([head, pole], [head, pole]), [head, pole]);
  assert.deepEqual(withoutFishingPole([head, pole], [head]), [head, pole]);
  assert.equal(withoutFishingPole(null, [sword]), null);
});
