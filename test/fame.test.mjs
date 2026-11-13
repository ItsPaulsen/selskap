// Tests for the hall of fame (scripts/fame.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateFame } from '../scripts/fame.mjs';

const hyjal = { id: 1, name: 'Hyjal Summit' };
const barrow = { id: 2, name: 'Barrow Deeps' };
const at = '2026-11-10T18:17:00.000Z';
const later = '2026-12-01T18:17:00.000Z';
const cfg = { maxLevel: 60, gearMinLevel: 1 };
// On the raid team (rank 2, with gear) unless rank says otherwise
const member = (name, classId, avg, rank = 2) => ({ name, slug: name.toLowerCase(), classId, level: 60, rank, gear: [], ...(avg != null && { parses: { avg } }) });
const ding = (name, when) => ({ at: when, type: 'max', slug: name.toLowerCase(), name });
const names = (list) => list.map((e) => `${e.place} ${e.name}`);

test('the race: the raid team first three max events, equals sharing a place, kept for those who left', () => {
  const members = ['Ekta', 'Bjarn', 'Runa', 'Sitro'].map((n) => member(n, 1));
  const events = [ding('Ekta', at), ding('Bjarn', later), ding('Runa', later), ding('Sitro', '2026-12-02T18:17:00.000Z')];
  const fame = updateFame({ members }, members, null, [], events, cfg, at);
  assert.deepEqual(names(fame.race), ['1 Ekta', '2 Bjarn', '2 Runa']);
  assert.deepEqual(fame.race[0], { place: 1, slug: 'ekta', name: 'Ekta', classId: 1, at });
  // Ekta leaves: still first, with the class they had
  assert.deepEqual(updateFame({ fame }, members.slice(1), null, [], events, cfg, later).race[0], fame.race[0]);
});

test('the race counts a ding in the run that logs it, and only for the raid team', () => {
  const members = [member('Ekta', 1), member('Alt', 2, null, 5), member('Bjarn', 3)];
  const first = updateFame({ members }, members, null, [], [ding('Ekta', at), ding('Alt', at)], cfg, at);
  assert.deepEqual(names(first.race), ['1 Ekta']);
  // Bjarn dings later: added. Alt joining the raid team later doesn't bring back their old ding
  const raiding = [member('Ekta', 1), member('Alt', 2), member('Bjarn', 3)];
  const next = updateFame({ fame: first }, raiding, null, [], [ding('Ekta', at), ding('Alt', at), ding('Bjarn', later)], cfg, later);
  assert.deepEqual(names(next.race), ['1 Ekta', '2 Bjarn']);
});

test('an open raid: best three by average, and someone gone keeps their place', () => {
  const members = [member('Ekta', 1, 97.1), member('Bjarn', 2, 95), member('Runa', 3, 94.2), member('Sitro', 4, 80)];
  const fame = updateFame({ members }, members, hyjal, [], [], cfg, at);
  assert.deepEqual(fame.raids, [{ id: 1, name: 'Hyjal Summit', top: [
    { place: 1, slug: 'ekta', name: 'Ekta', classId: 1, avg: 97.1 },
    { place: 2, slug: 'bjarn', name: 'Bjarn', classId: 2, avg: 95 },
    { place: 3, slug: 'runa', name: 'Runa', classId: 3, avg: 94.2 },
  ] }]);
  // Ekta leaves, Sitro climbs past Runa: Ekta stays first
  const next = [member('Bjarn', 2, 95), member('Runa', 3, 94.2), member('Sitro', 4, 96)];
  assert.deepEqual(names(updateFame({ fame }, next, hyjal, [], [], cfg, later).raids[0].top), ['1 Ekta', '2 Sitro', '3 Bjarn']);
});

test('a raid locks once it is no longer current, and stays as it was', () => {
  const members = [member('Ekta', 1, 97.1)];
  const fame = updateFame({ members }, members, hyjal, [], [], cfg, at);
  // The next tier comes: Hyjal is an older tier now, so it locks
  const moved = updateFame({ fame }, members, barrow, [hyjal], [], cfg, later);
  assert.deepEqual(moved.raids.map((r) => [r.name, r.lockedAt]), [['Barrow Deeps', undefined], ['Hyjal Summit', later]]);
  // Locked: a better average later changes nothing, nor does the fetch dropping the tier
  const better = [member('Ekta', 1, 99)];
  assert.equal(updateFame({ fame: moved }, better, barrow, [hyjal], [], cfg, later).raids[1].top[0].avg, 97.1);
  assert.deepEqual(updateFame({ fame: moved }, better, barrow, [], [], cfg, later).raids[1], moved.raids[1]);
});

test('an older tier marked current stays open', () => {
  const members = [{ ...member('Ekta', 1), pastParses: { 1: { avg: 90 } } }];
  const fame = updateFame({ members }, members, barrow, [{ ...hyjal, current: true }], [], cfg, at);
  assert.equal(fame.raids[1].lockedAt, undefined);
  assert.equal(fame.raids[1].top[0].avg, 90);
});

test('nothing yet: no places', () => {
  assert.deepEqual(updateFame(null, [member('Ekta', 1)], hyjal, [], [], cfg, at), { race: [], raids: [{ id: 1, name: 'Hyjal Summit', top: [] }] });
});

test('the race goes by the minute they reached max level when the event has it', () => {
  const members = ['Ekta', 'Bjarn'].map((n) => member(n, 1));
  const events = [{ ...ding('Ekta', at), reached: '2026-11-10T17:50:00.000Z' }, { ...ding('Bjarn', at), reached: '2026-11-10T17:31:00.000Z' }];
  const fame = updateFame({ members }, members, null, [], events, cfg, at);
  assert.deepEqual(names(fame.race), ['1 Bjarn', '2 Ekta']);
  assert.equal(fame.race[0].at, '2026-11-10T17:31:00.000Z');
});
