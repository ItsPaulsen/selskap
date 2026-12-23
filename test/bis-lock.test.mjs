// Tests for holding the BiS lists as approved (scripts/bis-lock.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdLists, describe } from '../scripts/bis-lock.mjs';

const items = (first) => [first, ...Array(16).fill(0)];
const set = (first, extra = {}) => ({ phase: 1, variant: '', items: items(first), ...extra });
const approved = { mage: { bis: set(1), wowhead: set(5) } };
const lootOf = (sets, sha = 'a') => ({ source: { sha }, phases: [0, 1, 2], specs: { mage: { weights: null, sets } } });

test('a changed item waits: the approved one stays, enchants follow the site', () => {
  const loot = lootOf({ bis: set(2, { enchants: [9] }), wowhead: set(5) });
  const waiting = holdLists(loot, approved);
  assert.equal(loot.specs.mage.sets.bis.items[0], 1);
  assert.deepEqual(loot.specs.mage.sets.bis.enchants, [9]);
  assert.deepEqual(loot.phases, [1]);
  assert.deepEqual(Object.keys(waiting.specs.mage), ['bis']);
  assert.deepEqual(describe(waiting.specs, approved, { 1: { name: 'Old' }, 2: { name: 'New' } }), ['mage bis HEAD: Old → New']);
});

test('new and removed lists, and a new phase, wait too', () => {
  const loot = lootOf({ bis: set(1, { phase: 2 }), p2: set(3, { phase: 2 }) });
  const waiting = holdLists(loot, approved);
  assert.deepEqual(Object.keys(loot.specs.mage.sets), ['bis', 'wowhead']);
  assert.equal(loot.specs.mage.sets.bis.phase, 1);
  assert.deepEqual(Object.keys(waiting.specs.mage).sort(), ['bis', 'p2', 'wowhead']);
  assert.equal(waiting.specs.mage.wowhead, null);
});

test('what waits stays waiting while WoWSims is unchanged, and goes once approved', () => {
  const first = holdLists(lootOf({ bis: set(2), wowhead: set(6) }), approved);
  // The next run starts from loot.json, which has the approved lists; the guide is read again
  const next = holdLists(lootOf({ bis: set(1), wowhead: set(5) }), approved, first);
  assert.deepEqual(Object.keys(next.specs.mage), ['bis']);
  // Approved (accept puts it in loot.json too): nothing waits
  assert.deepEqual(holdLists(lootOf({ bis: set(2), wowhead: set(5) }), { mage: { bis: set(2), wowhead: set(5) } }, first).specs, {});
  // A new commit speaks for itself: WoWSims took the change back
  assert.deepEqual(holdLists(lootOf({ bis: set(1), wowhead: set(5) }, 'b'), approved, first).specs, {});
});
