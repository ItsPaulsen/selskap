// Tests for turning Warcraft Logs' answers into parses (scripts/parses.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { query, tierParses, logKills, raidNights } from '../scripts/parses.mjs';

const raid = { id: 1, name: 'Hyjal Summit', bosses: [{ id: 10, name: 'Rage Winterchill' }, { id: 11, name: 'Archimonde' }] };
const members = [{ name: 'Ekta', slug: 'ekta' }];
const answer = (kills) => ({
  zone: 1,
  bestPerformanceAverage: 97,
  rankings: kills.map((k, i) => ({ encounter: { id: 10 + i }, totalKills: k, rankPercent: 99.4 })),
});
const kept = { ekta: { avg: 97, best: [99, 99], kills: [3, 2] } };

test('an answer with more kills replaces last run', () => {
  assert.deepEqual(tierParses(raid, members, { ekta: answer([3, 3]) }, kept), { ekta: { avg: 99.4, best: [99, 99], kills: [3, 3] } });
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

// Dying 30 s or more before the boss voids that kill for the player (runs: kills per boss ID)
const ranked = (pcts) => ({ zone: 1, rankings: pcts.map((p, i) => ({ encounter: { id: 10 + i }, totalKills: p == null ? 0 : 2, rankPercent: p })) });

test('a voided best kill gives way to the best that counts', () => {
  const runs = { ekta: { 10: [{ p: 98.2, ok: false }, { p: 80.5, ok: true }], 11: [{ p: 90.4, ok: true }] } };
  assert.deepEqual(tierParses(raid, members, { ekta: ranked([98.6, 90.9]) }, null, runs), { ekta: { avg: 85.7, best: [80, 90], kills: [2, 2] } });
});

test('when the best kill counts, Warcraft Logs\' figure for it is used', () => {
  const runs = { ekta: { 10: [{ p: 97.1, ok: true }, { p: 60, ok: false }] } };
  assert.deepEqual(tierParses(raid, members, { ekta: ranked([98.6, null]) }, null, runs).ekta.best, [98, null]);
});

test('a boss with every kill voided says so and leaves the average', () => {
  const runs = { ekta: { 10: [{ p: 99, ok: false }], 11: [{ p: 70.2, ok: true }] } };
  assert.deepEqual(tierParses(raid, members, { ekta: ranked([99, 70.2]) }, null, runs), { ekta: { avg: 70.2, best: [null, 70], kills: [2, 2], void: [true, false] } });
});

test('every kill voided keeps the kills, with no average', () => {
  const runs = { ekta: { 10: [{ p: 99, ok: false }] } };
  assert.deepEqual(tierParses(raid, members, { ekta: ranked([99, null]) }, null, runs), { ekta: { avg: null, best: [null, null], kills: [2, 0], void: [true, false] } });
});

test('kills not looked up yet count as Warcraft Logs has them', () => {
  assert.deepEqual(tierParses(raid, members, { ekta: ranked([95.5, 91]) }, null, {}).ekta, { avg: 93.3, best: [95, 91], kills: [2, 2] });
});

test('a tank or healer keeps their role, and last run in another role isn\'t kept', () => {
  const tank = tierParses(raid, members, { ekta: ranked([60, null]) }, kept, {}, { ekta: 'tank' }).ekta;
  assert.equal(tank.role, 'tank');
  assert.deepEqual(tank.best, [60, null]);
  // Same role, fewer kills: last run's stays
  assert.deepEqual(tierParses(raid, members, { ekta: ranked([60, null]) }, { ekta: tank, x: 1 }, {}, { ekta: 'tank' }).ekta, tank);
});

// Warcraft Logs out of database points, resetting in resetIn seconds (null: it doesn't say)
function outOfPoints(t, resetIn, { after = { ok: true } } = {}) {
  const waits = [];
  let asked = 0;
  t.mock.method(console, 'log', () => {});
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { waits.push(ms); queueMicrotask(fn); });
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    const spent = { data: { x: null }, errors: [{ message: 'no database points remaining' }] };
    if (JSON.parse(body).query.includes('pointsResetIn')) return Response.json(resetIn == null ? spent : { data: { rateLimitData: { pointsResetIn: resetIn } } });
    asked += 1;
    return Response.json(asked > 1 && after ? { data: after } : spent);
  });
  return { waits, asked: () => asked };
}

test('out of points just before the reset: waits for it and asks again', async (t) => {
  const wcl = outOfPoints(t, 13);
  assert.deepEqual(await query('https://wcl.test', 'token', '{ x }'), { ok: true });
  assert.deepEqual(wcl.waits, [18000]);
});

test('out of points with the reset far off, or unknown: no wait', async (t) => {
  for (const resetIn of [56 * 60, null]) {
    const wcl = outOfPoints(t, resetIn);
    await assert.rejects(query('https://wcl.test', 'token', '{ x }'), /points remaining/);
    assert.deepEqual([wcl.waits, wcl.asked()], [[], 1]);
    t.mock.restoreAll();
  }
});

test('still out of points after the wait: asks once more only', async (t) => {
  const wcl = outOfPoints(t, 0, { after: null });
  await assert.rejects(query('https://wcl.test', 'token', '{ x }'), /points remaining/);
  assert.deepEqual([wcl.waits, wcl.asked()], [[5000], 2]);
});

test('raid nights: one a night whoever logged it, no pugs, only those in at least half the bosses', () => {
  const raid = { bosses: [{ id: 1 }, { id: 2 }, { id: 3 }] };
  const names = ['Ana', 'Ben', 'Cia', 'Dan', 'Pug'];
  const report = (start, fights) => ({ startTime: start, masterData: { actors: names.map((name, id) => ({ id, name })) },
    fights: fights.map(([encounterID, friendlyPlayers], id) => ({ id, encounterID, startTime: id * 6e5, friendlyPlayers })) });
  const [one, two] = [Date.parse('2026-10-01T18:00:00Z'), Date.parse('2026-10-08T18:00:00Z')];
  const logs = {
    // Two logs of the same night, the second from a boss later; 99 is a dungeon boss
    a: logKills(report(one, [[99, [0, 1]], [1, [0, 1, 2, 4]], [2, [0, 1, 2]], [3, [0, 1]]]), raid),
    b: logKills(report(one + 9e5, [[2, [0, 1, 2]], [3, [0, 1]]]), raid),
    // Ana's pug, then the next week without Ben, Dan there for one boss of three
    pug: logKills(report(one + 3 * 864e5, [[1, [0, 4]]]), raid),
    c: logKills(report(two, [[1, [0, 2, 3]], [2, [0, 2]], [3, [0, 2]]]), raid),
  };
  assert.deepEqual(raidNights(logs, ['Ana', 'Ben', 'Cia', 'Dan']), [
    { at: new Date(one + 6e5).toISOString(), bosses: 3, who: ['Ana', 'Ben', 'Cia'] },
    { at: new Date(two).toISOString(), bosses: 3, who: ['Ana', 'Cia'] },
  ]);
  assert.deepEqual(raidNights(undefined, ['Ana']), []);
});
