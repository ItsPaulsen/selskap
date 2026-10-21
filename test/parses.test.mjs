// Tests for turning Warcraft Logs' answers into parses (scripts/parses.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tierParses } from '../scripts/parses.mjs';

const raid = { id: 1, name: 'Hyjal Summit', bosses: [{ id: 10, name: 'Rage Winterchill' }, { id: 11, name: 'Archimonde' }] };
const members = [{ name: 'Ekta', slug: 'ekta' }];
const answer = (kills) => ({
  zone: 1,
  bestPerformanceAverage: 97,
  rankings: kills.map((k, i) => ({ encounter: { id: 10 + i }, totalKills: k, rankPercent: 99.4 })),
});
const kept = { ekta: { avg: 97, best: [99, 99], kills: [3, 2] } };

test('an answer with more kills replaces last run', () => {
  assert.deepEqual(tierParses(raid, members, { ekta: answer([3, 3]) }, kept), { ekta: { avg: 97, best: [99, 99], kills: [3, 3] } });
});

test('a failed lookup keeps last run', () => {
  assert.deepEqual(tierParses(raid, members, { ekta: undefined }, kept), kept);
});

// Warcraft Logs sometimes answers without some or all of a character's kills; taking that
// would make old 99s news again once the rest comes back
test('an answer with fewer kills, or none, keeps last run', () => {
  assert.deepEqual(tierParses(raid, members, { ekta: answer([3, 0]) }, kept), kept);
  assert.deepEqual(tierParses(raid, members, { ekta: { zone: 1, rankings: [] } }, kept), kept);
  assert.deepEqual(tierParses(raid, members, { ekta: null }, kept), kept);
});

test('no parses before and none now is nothing', () => {
  assert.deepEqual(tierParses(raid, members, { ekta: null }, null), {});
});
