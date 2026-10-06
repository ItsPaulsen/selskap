// Tests for what's new in the guild (scripts/events.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newEvents } from '../scripts/events.mjs';

const cfg = { maxLevel: 60, gearMinLevel: 1 };
const raid = { id: 1, name: 'Hyjal Summit', bosses: [{ id: 10, name: 'Rage Winterchill' }, { id: 11, name: 'Archimonde' }] };
const at = '2026-11-10T18:17:00.000Z';
const member = (extra) => ({ name: 'Ekta', slug: 'ekta', level: 60, rank: 2, gear: [], ...extra });
const roster = (members, extra) => ({ raid, members, events: [], ...extra });

test('reaching max level, once', () => {
  const before = roster([member({ level: 59 })]);
  assert.deepEqual(newEvents(before, [member()], raid, cfg, at), [{ at, type: 'max', slug: 'ekta', name: 'Ekta' }]);
  // Already in the log (a level lost and regained can't happen, but a re-run can)
  const logged = roster([member({ level: 59 })], { events: [{ at, type: 'max', slug: 'ekta', name: 'Ekta' }] });
  assert.deepEqual(newEvents(logged, [member()], raid, cfg, at), []);
});

test('the first to a milestone, and only the first', () => {
  const before = roster([member({ level: 18 }), member({ name: 'Bjarn', slug: 'bjarn', level: 19 })]);
  const now = [member({ level: 21 }), member({ name: 'Bjarn', slug: 'bjarn', level: 22 })];
  // Both got there in the same run: both are first
  assert.deepEqual(newEvents(before, now, raid, cfg, at), [
    { at, type: 'first', slug: 'ekta', name: 'Ekta', level: 20 },
    { at, type: 'first', slug: 'bjarn', name: 'Bjarn', level: 20 },
  ]);
  // Someone was there already, or it's logged: nobody else gets it
  const later = roster([member({ level: 21 }), member({ name: 'Bjarn', slug: 'bjarn', level: 19 })]);
  assert.deepEqual(newEvents(later, [member({ level: 21 }), member({ name: 'Bjarn', slug: 'bjarn', level: 20 })], raid, cfg, at), []);
  const logged = roster([member({ level: 19 })], { events: [{ at, type: 'first', slug: 'bjarn', name: 'Bjarn', level: 20 }] });
  assert.deepEqual(newEvents(logged, [member({ level: 20 })], raid, cfg, at), []);
});

test('a jump past two milestones in one run counts both; past ones are never handed out', () => {
  assert.deepEqual(newEvents(roster([member({ level: 9 })]), [member({ level: 21 })], raid, cfg, at).map((e) => e.level), [10, 20]);
  // Switching games with the team at 40: 10 to 40 are gone
  const late = roster([member({ level: 40 }), member({ name: 'Bjarn', slug: 'bjarn', level: 35 })]);
  assert.deepEqual(newEvents(late, [member({ level: 51 }), member({ name: 'Bjarn', slug: 'bjarn', level: 41 })], raid, cfg, at)
    .map((e) => [e.name, e.level]), [['Ekta', 50]]);
});

test('nothing on the first run, or for someone new to the roster', () => {
  assert.deepEqual(newEvents(null, [member()], raid, cfg, at), []);
  assert.deepEqual(newEvents(roster([]), [member({ parses: { avg: 99, best: [100, 98] } })], raid, cfg, at), []);
});

test('an average reaching 95 and a 100 on a boss', () => {
  const before = roster([member({ parses: { avg: 90, best: [100, 80] } })]);
  const now = [member({ parses: { avg: 96.5, best: [100, 100] } })];
  assert.deepEqual(newEvents(before, now, raid, cfg, at), [
    { at, type: 'avg', slug: 'ekta', name: 'Ekta', raid: 1, raidName: 'Hyjal Summit', value: 96.5 },
    { at, type: 'perfect', slug: 'ekta', name: 'Ekta', raid: 1, raidName: 'Hyjal Summit', boss: 11, bossName: 'Archimonde' },
  ]);
});

test('a first kill counts, for a raider whose parses were looked up last run', () => {
  const before = roster([member()]);
  const events = newEvents(before, [member({ parses: { avg: 100, best: [100, null] } })], raid, cfg, at);
  assert.deepEqual(events.map((e) => e.type), ['avg', 'perfect']);
});

test('an average back over 95 after a dip says nothing new', () => {
  const before = roster([member({ parses: { avg: 94, best: [94, 94] } })], {
    events: [{ at, type: 'avg', slug: 'ekta', name: 'Ekta', raid: 1, raidName: 'Hyjal Summit', value: 95 }],
  });
  assert.deepEqual(newEvents(before, [member({ parses: { avg: 95.5, best: [95, 96] } })], raid, cfg, at), []);
});

test('parses from before joining the raid team, or from a tier the last run didn\'t track, are not news', () => {
  const now = [member({ parses: { avg: 99, best: [100, 98] } })];
  assert.deepEqual(newEvents(roster([member({ rank: 4 })]), now, raid, cfg, at), []);
  assert.deepEqual(newEvents(roster([member()], { raid: { id: 2, bosses: [] } }), now, raid, cfg, at), []);
});

test('bosses are matched by id, so a reordered tier compares the right ones', () => {
  const before = roster([member({ parses: { avg: 90, best: [80, 100] } })], { raid: { ...raid, bosses: [...raid.bosses].reverse() } });
  // Last run: Archimonde 80, Rage Winterchill 100. Now Archimonde is the new 100
  const events = newEvents(before, [member({ parses: { avg: 90, best: [100, 100] } })], raid, cfg, at);
  assert.deepEqual(events.map((e) => e.bossName), ['Archimonde']);
});
