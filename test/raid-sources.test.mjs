// Raid sources from the Lewt addon's data (scripts/raid-sources.mjs)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { raidSources, addRaidSources } from '../scripts/raid-sources.mjs';

const INSTANCES = `ns.INSTANCES = {
    [36] = {
        name = "Deadmines",
        bosses = {
            { name = "Rhahk'Zor", encounters = { 1 } },
        },
    },
    [3052] = {
        name = "The Barrow Deeps",
        raid = true,
        bosses = {
            { name = "Chillhowl", encounters = { 3491 } },
            { name = "Del'lynar Songwood", encounters = { 3487 } },
        },
    },
}`;
const LOOT = `ns.LOOT = {
    [36] = { -- Deadmines
        { 872 },
    },
    [3052] = { -- The Barrow Deeps
        { 100, 101 },
        { 278945 },
    },
}`;

test('raid sources: raids only, each item by its boss', () => {
  assert.deepEqual(raidSources(INSTANCES, LOOT), { 100: ['The Barrow Deeps', 'Chillhowl'], 101: ['The Barrow Deeps', 'Chillhowl'], 278945: ['The Barrow Deeps', "Del'lynar Songwood"] });
});

test('addRaidSources: a drop with no raid takes the raid and boss; one with a raid stays', async () => {
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'rs-')), 'map.json');
  await fs.writeFile(file, JSON.stringify(raidSources(INSTANCES, LOOT)));
  const loot = {
    zones: { 16871: 'The Barrow Deeps' },
    bosses: { 7: 'Chillhowl' },
    items: {
      100: { sources: [{ kind: 'drop', zone: 16597, boss: 1 }] },
      101: {},
      278945: { sources: [{ kind: 'drop', zone: null, boss: null, name: "Del'lynar's Effects" }] },
    },
  };
  assert.equal(await addRaidSources(loot, file), true);
  assert.deepEqual(loot.items[100].sources, [{ kind: 'drop', zone: 16597, boss: 1 }]);
  assert.deepEqual(loot.items[101].sources, [{ kind: 'drop', zone: 16871, boss: 7 }]);
  assert.deepEqual(loot.items[278945].sources, [{ kind: 'drop', zone: 16871, boss: null, name: "Del'lynar Songwood" }]);
});
