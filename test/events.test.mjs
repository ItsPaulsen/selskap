// Tests for what's new in the guild (scripts/events.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newEvents, masterTime } from '../scripts/events.mjs';

const cfg = { maxLevel: 60, gearMinLevel: 1 };
const raid = { id: 1, name: 'Hyjal Summit', bosses: [{ id: 10, name: 'Rage Winterchill' }, { id: 11, name: 'Archimonde' }] };
const at = '2026-11-10T18:17:00.000Z';
const member = (extra) => ({ name: 'Ekta', slug: 'ekta', level: 60, rank: 2, gear: [], ...extra });
const roster = (members, extra) => ({ raid, members, events: [], ...extra });

test('reaching max level, once; the first there is first', () => {
  const before = roster([member({ level: 59 })]);
  assert.deepEqual(newEvents(before, [member()], raid, cfg, at), [{ at, type: 'max', slug: 'ekta', name: 'Ekta', first: true }]);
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
  const before = roster([member({ parses: { avg: 90, best: [100, 80], kills: [3, 3] } })]);
  const now = [member({ parses: { avg: 96.5, best: [100, 100], kills: [3, 4] } })];
  assert.deepEqual(newEvents(before, now, raid, cfg, at), [
    { at, type: 'avg', slug: 'ekta', name: 'Ekta', raid: 1, raidName: 'Hyjal Summit', value: 96.5, step: 96 },
    { at, type: 'boss', slug: 'ekta', name: 'Ekta', raid: 1, raidName: 'Hyjal Summit', boss: 11, bossName: 'Archimonde', value: 100 },
  ]);
});

test('a first kill counts, for a raider whose parses were looked up last run', () => {
  const before = roster([member()]);
  const events = newEvents(before, [member({ parses: { avg: 100, best: [100, null], kills: [1, 0] } })], raid, cfg, at);
  assert.deepEqual(events.map((e) => e.type), ['avg', 'boss']);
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
  const before = roster([member({ parses: { avg: 90, best: [80, 100], kills: [2, 5] } })], { raid: { ...raid, bosses: [...raid.bosses].reverse() } });
  // Last run: Archimonde 80 (2 kills), Rage Winterchill 100 (5). Now Archimonde is the new 100
  const events = newEvents(before, [member({ parses: { avg: 90, best: [100, 100], kills: [5, 3] } })], raid, cfg, at);
  assert.deepEqual(events.map((e) => e.bossName), ['Archimonde']);
});

test('only the first to max level is first; the rest just reach it', () => {
  const bjarn = (level) => member({ name: 'Bjarn', slug: 'bjarn', level });
  // Two in the same run share it
  const both = newEvents(roster([member({ level: 59 }), bjarn(58)]), [member(), bjarn(60)], raid, cfg, at);
  assert.deepEqual(both.map((e) => e.first), [true, true]);
  // Someone was there already
  const later = newEvents(roster([member(), bjarn(59)]), [member(), bjarn(60)], raid, cfg, at);
  assert.deepEqual(later, [{ at, type: 'max', slug: 'bjarn', name: 'Bjarn' }]);
  // Or the first is logged (they've left the raid team since)
  const logged = roster([bjarn(59)], { events: [{ at, type: 'max', slug: 'ekta', name: 'Ekta', first: true }] });
  assert.deepEqual(newEvents(logged, [bjarn(60)], raid, cfg, at).map((e) => e.first), [undefined]);
});

test('the average: 95, then each new whole number, never the same one twice', () => {
  const avg = (value, step) => ({ at, type: 'avg', slug: 'ekta', name: 'Ekta', raid: 1, raidName: 'Hyjal Summit', value, step });
  // Each run here is after a raid: one more kill
  const run = (was, now, events = []) => newEvents(roster([member({ parses: { avg: was, best: [90, 90], kills: [1, 1] } })], { events }),
    [member({ parses: { avg: now, best: [90, 90], kills: [2, 1] } })], raid, cfg, at);
  assert.deepEqual(run(94.9, 95.0), [avg(95, 95)]);
  // 95.1, 95.2, ... say nothing; 96 does
  assert.deepEqual(run(95.0, 95.9, [avg(95, 95)]), []);
  assert.deepEqual(run(95.9, 96.2, [avg(95, 95)]), [avg(96.2, 96)]);
  // Two at once: the highest
  assert.deepEqual(run(95.5, 97.4, [avg(95, 95)]), [avg(97.4, 97)]);
  // A dip and back is nothing new, even to a step under the best logged
  assert.deepEqual(run(95.8, 96.1, [avg(95, 95), avg(97.4, 97)]), []);
  assert.deepEqual(run(96.8, 97.3, [avg(97.4, 97)]), []);
  assert.deepEqual(run(97.9, 98.0, [avg(97.4, 97)]), [avg(98, 98)]);
  // Already there when tracking started: only what's above it
  assert.deepEqual(run(97.2, 97.6), []);
  assert.deepEqual(run(97.6, 99.0), [avg(99, 99)]);
});

test('a side raid of the current season counts too; an older tier does not', () => {
  const deeps = { id: 3, name: 'Barrow Deeps', size: 10, current: true, bosses: [{ id: 30, name: 'Gravelord' }] };
  const old = { id: 4, name: 'Naxxramas', bosses: [{ id: 40, name: 'Kel\'Thuzad' }] };
  const before = roster([member({ pastParses: { 3: { avg: 94, best: [94], kills: [1] }, 4: { avg: 90, best: [90], kills: [1] } } })], { pastRaids: [deeps, old] });
  const now = [member({ pastParses: { 3: { avg: 100, best: [100], kills: [2] }, 4: { avg: 100, best: [100], kills: [2] } } })];
  assert.deepEqual(newEvents(before, now, raid, cfg, at, [deeps, old]), [
    { at, type: 'avg', slug: 'ekta', name: 'Ekta', raid: 3, raidName: 'Barrow Deeps', value: 100, step: 100 },
    { at, type: 'boss', slug: 'ekta', name: 'Ekta', raid: 3, raidName: 'Barrow Deeps', boss: 30, bossName: 'Gravelord', value: 100 },
  ]);
  // Not tracked last run: nothing
  assert.deepEqual(newEvents(roster(before.members), now, raid, cfg, at, [deeps, old]), []);
});

test('a 99 on a boss is news, and a 100 there later is news again', () => {
  // A kill on each boss between the runs
  const run = (was, now) => newEvents(roster([member({ parses: { avg: 90, best: was, kills: [1, 1] } })]),
    [member({ parses: { avg: 90, best: now, kills: [2, 2] } })], raid, cfg, at).map((e) => `${e.bossName} ${e.value}`);
  assert.deepEqual(run([98, 80], [99, 80]), ['Rage Winterchill 99']);
  assert.deepEqual(run([99, 80], [100, 80]), ['Rage Winterchill 100']);
  // Straight to 100: only the 100; a 99 kept, or anything under it, says nothing
  assert.deepEqual(run([null, 80], [100, 80]), ['Rage Winterchill 100']);
  assert.deepEqual(run([99, 97], [99, 98]), []);
});

test('a percentile that moves on its own, without a kill, is not news', () => {
  const before = roster([member({ parses: { avg: 95.9, best: [98, 94], kills: [4, 4] } })]);
  // Warcraft Logs' daily update: the 98 is a 99 now and the average 96, no one raided
  assert.deepEqual(newEvents(before, [member({ parses: { avg: 96.1, best: [99, 94], kills: [4, 4] } })], raid, cfg, at), []);
  // A kill on the other boss: the average counts, but not the 99 nobody earned tonight
  const events = newEvents(before, [member({ parses: { avg: 96.1, best: [99, 94], kills: [4, 5] } })], raid, cfg, at);
  assert.deepEqual(events.map((e) => e.type), ['avg']);
  // Parses stored before kills were: nothing is news until the next run has them
  const old = roster([member({ parses: { avg: 90, best: [98, 80] } })]);
  assert.deepEqual(newEvents(old, [member({ parses: { avg: 99, best: [100, 100], kills: [9, 9] } })], raid, cfg, at), []);
});

test("max level's minute: the Master <Class> achievement, only within the last day", () => {
  const ach = (name, ms) => ({ achievements: [{ achievement: { name: 'Novice Hunter' }, completed_timestamp: 1 }, { achievement: { name }, completed_timestamp: ms }] });
  const ms = Date.parse(at) - 40 * 6e4;
  assert.equal(masterTime(ach('Master Hunter', ms), 'Hunter', at), new Date(ms).toISOString());
  // Another class's, not earned, an alt's from days ago, or no answer: none
  assert.equal(masterTime(ach('Master Rogue', ms), 'Hunter', at), null);
  assert.equal(masterTime(ach('Master Hunter', null), 'Hunter', at), null);
  assert.equal(masterTime(ach('Master Hunter', Date.parse(at) - 3 * 864e5), 'Hunter', at), null);
  assert.equal(masterTime(null, 'Hunter', at), null);
});

test('max level in the same run: the earlier minute is first, and the time is kept', () => {
  const bjarn = (level) => member({ name: 'Bjarn', slug: 'bjarn', level });
  const before = roster([member({ level: 59 }), bjarn(59)]);
  const reached = { ekta: '2026-11-10T17:50:00.000Z', bjarn: '2026-11-10T17:31:00.000Z' };
  assert.deepEqual(newEvents(before, [member(), bjarn(60)], raid, cfg, at, [], reached), [
    { at, type: 'max', slug: 'ekta', name: 'Ekta', reached: reached.ekta },
    { at, type: 'max', slug: 'bjarn', name: 'Bjarn', reached: reached.bjarn, first: true },
  ]);
  // Without a time, one with a time is ahead
  assert.deepEqual(newEvents(before, [member(), bjarn(60)], raid, cfg, at, [], { bjarn: reached.bjarn }).map((e) => e.first), [undefined, true]);
});

test("max level's minute never goes before someone already logged (that race is told)", () => {
  const logged = roster([member({ name: 'Bjarn', slug: 'bjarn', level: 59 })], { events: [{ at: '2026-11-10T17:17:00.000Z', type: 'max', slug: 'ekta', name: 'Ekta', first: true }] });
  const [e] = newEvents(logged, [member({ name: 'Bjarn', slug: 'bjarn' })], raid, cfg, at, [], { bjarn: '2026-11-10T16:59:00.000Z' });
  assert.equal(e.reached, '2026-11-10T17:17:00.000Z');
});

test("on the raid team by name, not by rank: their old parses aren't news the first time, new ones are", () => {
  const team = { ...cfg, raidTeam: ['Ekta'] };
  const low = (parses) => member({ rank: 4, ...(parses && { parses }) });
  const first = { avg: 97, best: [100, 94], kills: [3, 3] };
  assert.deepEqual(newEvents(roster([low()]), [low(first)], raid, team, at), []);
  const next = { avg: 98.2, best: [100, 100], kills: [4, 4] };
  assert.deepEqual(newEvents(roster([low(first)]), [low(next)], raid, team, at).map((e) => [e.type, e.value]), [['avg', 98.2], ['boss', 100]]);
  // On a raider rank the first parses are news, as before; on neither, nothing is
  assert.equal(newEvents(roster([member()]), [member({ parses: first })], raid, cfg, at).length, 2);
  assert.deepEqual(newEvents(roster([low(first)]), [low(next)], raid, cfg, at), []);
});
