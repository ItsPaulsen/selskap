// Tests for the loot council: items seen (scripts/officer.mjs) and the grid rules
// (loot-rules.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateSeen } from '../scripts/officer.mjs';
import { lootTable, wantedBy, givenNow, targetItems, takers, lastReset, upgrade, bisUpgrade, aimWeights, isOwn, isRaidLoot, raidZones, gearShare, released, specWeights, teamScores, enchantPicks, enchantSlots, rowEnchantSlots, actingPhase, score, parseEdits, validEdit, editField, fitsSlot, slotCandidates, councilBis, fromCouncil, lootLog, lastBis, sourceText, addAttendance, byNeed, standing, missedMany, simKey, simRuns } from '../site/loot-rules.mjs';
import { DPS_SHARE, WOWSIMS_SPECS } from '../site/loot-specs.mjs';
import { handle } from '../api/loot.mjs';
import { handle as keepalive } from '../api/keepalive.mjs';
import { backupLootEdits } from '../scripts/loot-backup.mjs';
import { runSims, simRequest } from '../scripts/sims.mjs';
import { setBonuses } from '../scripts/wowsims.mjs';
import { decrypt } from '../scripts/officer.mjs';
import { pathToFileURL } from 'node:url';
import { authToken } from '../site/officer-auth.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { GEAR_SLOTS } from '../site/officer-rules.mjs';

const DAY = 864e5;
const NOW = Date.parse('2026-10-08T12:00:00Z'); // a Thursday
// The guild raids Molten Core (zone 1 in the test items); Stratholme (5) is a dungeon
const config = { region: 'eu', gearMinLevel: 60, maxLevel: 60, raidZones: [{ name: 'Molten Core', size: 40 }] };

test('seen items: the first fetch is "had before", later items are dated', () => {
  const ekta = { id: 7, slug: 'ekta', gear: [{ slot: 'HEAD', id: 1 }, { slot: 'SHIRT', id: 2 }] };
  let seen = updateSeen(null, [ekta], {}, '2026-10-01T10:00:00.000Z');
  assert.deepEqual(seen.chars, { 7: { 1: 0 } });
  ekta.gear.push({ slot: 'NECK', id: 3 });
  seen = updateSeen(seen, [ekta], {}, '2026-10-02T10:00:00.000Z');
  assert.deepEqual(seen.chars['7'], { 1: 0, 3: '2026-10-02T10:00:00.000Z' });
  // Taken off and back on: still the first date
  ekta.gear = [{ slot: 'NECK', id: 3 }];
  seen = updateSeen(seen, [ekta], {}, '2026-10-03T10:00:00.000Z');
  assert.equal(seen.chars['7']['3'], '2026-10-02T10:00:00.000Z');
  assert.equal(seen.chars['7']['1'], 0);
});

test('seen items start from the officer history, by character ID', () => {
  const members = [{ id: 7, slug: 'ekta', gear: [{ slot: 'HEAD', id: 5 }] }, { id: 8, slug: 'kua', gear: null }];
  const history = {
    '2026-09-02': { ekta: { gear: { HEAD: [1, 60] } } },
    '2026-09-01': { ekta: { gear: { HEAD: [9, 50] } }, gone: { gear: { HEAD: [1, 60] } } },
    '2026-09-03': { ekta: { gear: { HEAD: [1, 60], NECK: [4, 70] } } },
  };
  const seen = updateSeen(null, members, history, '2026-10-01T10:00:00.000Z');
  assert.deepEqual(seen.chars, { 7: { 9: 0, 1: '2026-09-02T00:00:00.000Z', 4: '2026-09-03T00:00:00.000Z', 5: '2026-10-01T10:00:00.000Z' } });
});

test('the weekly reset: Wednesday 04:00 UTC in the EU', () => {
  assert.equal(new Date(lastReset('eu', NOW)).toISOString(), '2026-10-07T04:00:00.000Z');
  assert.equal(new Date(lastReset('eu', Date.parse('2026-10-07T03:59:00Z'))).toISOString(), '2026-09-30T04:00:00.000Z');
  assert.equal(new Date(lastReset('eu', Date.parse('2026-10-07T04:00:00Z'))).toISOString(), '2026-10-07T04:00:00.000Z');
  assert.equal(new Date(lastReset('us', NOW)).toISOString(), '2026-10-06T15:00:00.000Z');
});

// A small loot.json: a mage spec with one phase-1 set, and items by ID
const item = (extra) => ({ name: 'x', icon: 'i', type: 1, quality: 4, ilvl: 70, stats: {}, sources: [{ kind: 'drop', zone: 1, boss: 2 }], ...extra });
const set = (bySlot) => GEAR_SLOTS.map((_, i) => bySlot[i] || 0);
const loot = {
  source: { repo: 'wowsims/test' },
  zones: { 1: 'Molten Core', 5: 'Stratholme' },
  specs: {
    mage: {
      weights: { stats: { 3: 1 }, mainHandDps: 0, offHandDps: 0, rangedDps: 0 },
      sets: { p1_fire: { phase: 1, variant: 'fire', items: set({ 0: 100, 1: 101, 10: 110, 11: 111, 12: 112 }) } },
    },
  },
  items: {
    100: item({ stats: { 3: 20 } }),
    101: item({ type: 2, sources: [{ kind: 'crafted' }] }),
    110: item({ type: 11, stats: { 3: 10 } }),
    111: item({ type: 11, stats: { 3: 12 } }),
    112: item({ type: 12, stats: { 3: 99 } }),
    200: item({ stats: { 3: 10 } }),
    210: item({ type: 11, stats: { 3: 5 } }),
    211: item({ type: 11, stats: { 3: 8 } }),
  },
};
// loot-specs.mjs has no table for the test repo: give these mages one through the real one
loot.source.repo = 'wowsims/sod';
const mage = (id, name, gear = []) => ({ id, name, slug: name.toLowerCase(), level: 60, rank: 2, classId: 8, spec: { name: 'Fire' }, gear });

test('the table: targets, what they have, competition and BiS counts', () => {
  const a = mage(1, 'Ana', [{ slot: 'HEAD', id: 200 }, { slot: 'FINGER_1', id: 210 }, { slot: 'FINGER_2', id: 211 }]);
  const b = mage(2, 'Ben', [{ slot: 'FINGER_2', id: 110 }]);
  const levelling = { ...mage(3, 'Cia'), level: 40 };
  const trial = { ...mage(4, 'Dag'), rank: 3 };
  const seen = { chars: { 1: { 112: '2026-10-07T20:00:00.000Z' }, 2: { 100: '2026-09-01T20:00:00.000Z' } } };
  const { rows } = lootTable({ loot, members: [b, a, levelling, trial], seen, phase: 1, config, now: NOW });

  assert.deepEqual(rows.map((r) => r.member.name), ['Ana', 'Ben']);
  const [ra, rb] = rows;
  const status = (row) => Object.fromEntries(row.cells.filter((c) => c.item).map((c) => [c.item, c.status]));
  // Head: Bb wore it once (in their bags now), so only Aa needs it
  assert.deepEqual(status(ra), { 100: 'open', 101: 'own', 110: 'open', 111: 'competition', 112: 'obtained' });
  // Bb wears ring 110 in the other ring slot: rings match in either slot
  assert.deepEqual(status(rb), { 100: 'obtained', 101: 'own', 110: 'obtained', 111: 'competition', 112: 'open' });
  // Every target counts toward BiS, the crafted neck (101) too. Worth: head 10 + rings 5 + 8
  // against BiS's head 20, neck 0, rings 10 + 12 (trinket 112 left out)
  assert.deepEqual(ra.bis, { have: 1, of: 5, share: 23 / 42, hidden: 0 });
  // Targets first worn since Wednesday's reset
  assert.deepEqual(ra.lockout, [112]);
  assert.deepEqual(rb.lockout, []);
  // Raid BiS had of the list's raid BiS: the fair-share numbers
  assert.deepEqual([ra.raidBis, rb.raidBis], [{ have: 1, of: 4 }, { have: 2, of: 4 }]);
});

test("config.json's has: an item had but not worn counts, for them only, and not in the worth", () => {
  const members = [mage(1, 'Ana'), mage(2, 'Ben')];
  const [ana, ben] = lootTable({ loot, members, seen: null, phase: 1, config: { ...config, has: { Ana: [100] } }, now: NOW }).rows;
  assert.equal(ana.cells[0].status, 'obtained');
  assert.equal(ana.bis.have, 1);
  assert.equal(ana.bis.share, 0);
  assert.deepEqual(ana.lockout, []);
  // Ben is alone in needing it now
  assert.equal(ben.cells[0].status, 'open');
});

test('officer overrides: a target per phase, obtained marks and the gear set', () => {
  const a = mage(1, 'Ana');
  const overrides = {
    targets: { 1: { 1: { 0: { item: 200 } } }, 2: { 1: { 1: { item: 100 } } } },
    obtained: { 1: { 110: { at: '2026-10-01T20:00:00.000Z' } } },
  };
  const [row] = lootTable({ loot, members: [a], seen: null, overrides, phase: 1, config, now: NOW }).rows;
  assert.deepEqual(row.cells[0], { ...row.cells[0], item: 200, override: true, wowsims: 100, status: 'open' });
  // The phase-2 override doesn't show in phase 1
  assert.equal(row.cells[1].item, 101);
  assert.equal(row.cells[10].status, 'obtained');
});

test('upgrade %: against the whole character, weakest ring, none for trinkets', () => {
  const w = loot.specs.mage.weights;
  assert.equal(score(loot.items[100], w, 0), 20);
  // Head 10 → 20, out of everything worn: 10 (head) + 8 + 5 (rings) = 23
  assert.equal(upgrade(loot, w, { 0: 200, 10: 211, 11: 210 }, 0, 100), 10 / 23);
  // A ring replaces the weaker one worn (5), whichever slot it's in
  assert.equal(upgrade(loot, w, { 10: 211, 11: 210 }, 10, 110), 5 / 13);
  assert.equal(upgrade(loot, w, { 10: 211, 11: 210 }, 11, 110), 5 / 13);
  assert.equal(upgrade(loot, w, {}, 12, 112), null);
  // A one-hander against a worn two-hander comes with the BiS off hand, when there is one
  const arms = { ...loot, items: { ...loot.items, 300: { hand: 4, dps: 10 }, 301: { hand: 1, dps: 6 }, 302: { hand: 1, dps: 3 } } };
  const ww = { stats: {}, mainHandDps: 1, offHandDps: 1 };
  assert.equal(upgrade(arms, ww, { 14: 300 }, 14, 301), -4 / 10);
  assert.equal(upgrade(arms, ww, { 14: 300 }, 14, 301, 302), -1 / 10);
  // An empty slot counts from nothing; with nothing worn at all, no number
  assert.equal(upgrade(loot, w, { 10: 211 }, 0, 100), 20 / 8);
  assert.equal(upgrade(loot, w, {}, 0, 100), null);
  // The slot's own item unknown: no number; another slot's unknown item is left out
  assert.equal(upgrade(loot, w, { 0: 999 }, 0, 100), null);
  assert.equal(upgrade(loot, w, { 0: 200, 1: 999 }, 0, 100), 1);
  assert.equal(upgrade(loot, null, { 0: 200 }, 0, 100), null);
});

test('upgrade %: weapons as a set', () => {
  const items = {
    1: { type: 13, hand: 4, stats: { 3: 30 } }, // two-hander
    2: { type: 13, hand: 1, stats: { 3: 15 } },
    3: { type: 13, hand: 3, stats: { 3: 5 } },
    4: { type: 13, hand: 1, stats: { 3: 20 } },
  };
  const l = { items };
  const w = { stats: { 3: 1 }, mainHandDps: 0, offHandDps: 0, rangedDps: 0 };
  // A two-hander against main and off hand together (20 worn in all)
  assert.equal(upgrade(l, w, { 14: 2, 15: 3 }, 14, 1), 10 / 20);
  // A main hand keeps the off hand
  assert.equal(upgrade(l, w, { 14: 2, 15: 3 }, 14, 4), 5 / 20);
  // From a two-hander to a main hand alone
  assert.equal(upgrade(l, w, { 14: 1 }, 14, 4), (20 - 30) / 30);
  // An off hand next to a two-hander doesn't add up
  assert.equal(upgrade(l, w, { 14: 1 }, 15, 3), null);
});

test("the raider's own and raid loot: only the guild's raids are the officers' to hand out", () => {
  const raid = raidZones(loot, config);
  assert.deepEqual([...raid.ids], [1]);
  assert.equal(raid.raiding, true);
  // Names as Warcraft Logs spells them, any case; a zone ID-only entry matches nothing here
  assert.deepEqual([...raidZones(loot, { raidZones: [{ name: 'molten core' }, 1005] }).ids], [1]);
  const drop = (zone) => ({ quality: 4, sources: [{ kind: 'drop', zone }] });
  assert.equal(isOwn({ sources: [{ kind: 'crafted' }, { kind: 'quest' }] }, raid), true);
  // A dungeon drop is farmed, not handed out; a raid drop is
  assert.equal(isOwn(drop(5), raid), true);
  assert.equal(isOwn(drop(1), raid), false);
  assert.equal(isOwn({ sources: [{ kind: 'crafted' }, { kind: 'drop', zone: 1 }] }, raid), false);
  // No known source: raid loot while raiding, so it's never hidden from the competition
  assert.equal(isOwn({}, raid), false);
  // A quest reward bought with a main raid's token is raid loot
  assert.equal(isOwn({ quality: 4, sources: [{ kind: 'quest' }] }, raid, true), false);
  assert.equal(isRaidLoot({ quality: 4, sources: [{ kind: 'quest' }] }, raid, true), true);
  assert.equal(isRaidLoot(drop(1), raid), true);
  assert.equal(isRaidLoot(drop(5), raid), false);
  assert.equal(isRaidLoot({ quality: 3, sources: [{ kind: 'drop', zone: 1 }] }, raid), false);
  assert.equal(isRaidLoot({ quality: 4, sources: [{ kind: 'vendor', npc: 'Quartermaster' }] }, raid), false);
  // Before raiding (no raidZones): everything is the raider's own, nothing is raid loot
  const none = raidZones(loot, {});
  assert.equal(none.raiding, false);
  assert.equal(isOwn(drop(1), none), true);
  assert.equal(isOwn({}, none), true);
  assert.equal(isRaidLoot(drop(1), none), false);
  // "The" aside, and lootZones' raids (no parses) too
  const named = { zones: { 1: 'The Barrow Deeps', 2: "Onyxia's Lair", 3: 'Mount Hyjal' } };
  assert.deepEqual([...raidZones(named, { raidZones: [{ name: 'Barrow Deeps' }], lootZones: ["Onyxia's Lair"] }).ids], [1, 2]);
  // lootCouncil false: raids set for the parses, the page still Pre-BiS
  const pre = raidZones(loot, { raidZones: [{ name: 'molten core' }], lootCouncil: false });
  assert.equal(pre.raiding, false);
  assert.equal(isRaidLoot(drop(1), pre), false);
});

test("gear's worth against BiS: near-BiS counts for its stats, better than BiS counts in full, unknown items and trinkets left out", () => {
  const w = { stats: { 3: 1 }, mainHandDps: 0, offHandDps: 0, rangedDps: 0 };
  const targets = set({ 0: 100, 10: 110, 12: 112 });
  // Head 200 (10) for BiS 100 (20), ring 110 itself (10); the trinket isn't counted
  assert.equal(gearShare(loot, w, { 0: 200, 10: 110 }, targets), 20 / 30);
  // An item WoWSims doesn't know leaves its slot out on both sides
  assert.equal(gearShare(loot, w, { 0: 999, 10: 110 }, targets), 10 / 10);
  // Better than BiS in a slot: that slot counts in full, and the whole never passes 1
  assert.equal(gearShare(loot, w, { 0: 100, 10: 111 }, targets), 1);
  assert.equal(gearShare(loot, w, { 0: 200, 10: 111 }, targets), 22 / 32);
  // A slot whose BiS is hidden (null) isn't measured at all, rather than counting in full
  const hiddenHead = [...targets];
  hiddenHead[0] = null;
  assert.equal(gearShare(loot, w, { 0: 200, 10: 110 }, hiddenHead), 10 / 10);
  assert.equal(gearShare(loot, null, { 0: 100 }, targets), null);
  assert.equal(gearShare(loot, w, {}, set({})), null);
});

test("items not out yet (a later phase than WoWSims' current one) are no one's target or pick", () => {
  // Head 100 comes out in phase 2; the game is in phase 1
  const later = { ...loot, gamePhase: 1, items: { ...loot.items, 100: { ...loot.items[100], phase: 2 } } };
  assert.equal(released(later, 100), false);
  assert.equal(released(later, 110), true);
  assert.equal(released({ ...later, gamePhase: null }, 100), true);
  const a = mage(1, 'Ana');
  const [row] = lootTable({ loot: later, members: [a], seen: null, phase: 1, config, now: NOW }).rows;
  assert.deepEqual([row.cells[0].item, row.cells[0].hidden], [0, { item: 100, why: 'later' }]);
  assert.equal(row.bis.of, 4);
  assert.equal(row.bis.hidden, 1);
  assert.ok(!slotCandidates(later, row, 0).some((c) => c.id === 100));
  // PvP rank gear waits for config.json's pvpGear, or for someone in the guild to wear it
  const pvp = { ...loot, items: { ...loot.items, 300: item({ sources: [{ kind: 'pvp' }] }) } };
  assert.equal(released(pvp, 300), false);
  assert.equal(released(pvp, 300, { pvpGear: true }), true);
  assert.equal(released({ ...pvp, worn: [300] }, 300), true);
  // A battleground's reputation reward (a quest too) is out
  const rep = { ...loot, items: { ...loot.items, 301: item({ sources: [{ kind: 'quest' }, { kind: 'pvp' }] }) } };
  assert.equal(released(rep, 301), true);
  assert.equal(released({ ...later, worn: [100] }, 100), true);
  // Someone has it: it's out
  const b = mage(2, 'Ben', [{ slot: 'HEAD', id: 100 }]);
  const [rowB] = lootTable({ loot: later, members: [b], seen: null, phase: 1, config, now: NOW }).rows;
  assert.deepEqual([rowB.cells[0].item, rowB.cells[0].status], [100, 'obtained']);
});

test("the other faction's gear: the BiS swapped for our version, picks without theirs", () => {
  // Head 100 is Alliance's; 120 is the Horde version. The guild is Horde
  const sides = { ...loot, items: { ...loot.items, 100: { ...loot.items[100], faction: 1, twin: 120 }, 120: { ...loot.items[100], faction: 2, twin: 100 }, 110: { ...loot.items[110], faction: 1 } } };
  const horde = { ...config, faction: 'Horde' };
  const [row] = lootTable({ loot: sides, members: [mage(1, 'Ana')], seen: null, phase: 1, config: horde, now: NOW }).rows;
  assert.equal(row.cells[0].item, 120);
  // Ring 110 has no Horde version: no target, and why
  assert.deepEqual([row.cells[10].item, row.cells[10].hidden], [0, { item: 110, why: 'faction' }]);
  const heads = slotCandidates(sides, row, 0, '', horde).map((c) => c.id);
  assert.ok(heads.includes(120) && !heads.includes(100));
  // An Alliance guild keeps them
  const [rowA] = lootTable({ loot: sides, members: [mage(1, 'Ana')], seen: null, phase: 1, config: { ...config, faction: 'Alliance' }, now: NOW }).rows;
  assert.equal(rowA.cells[0].item, 100);
});

test('a raider in another spec than their role is measured in the gear last seen in it', () => {
  const roleGear = { at: '2026-11-20T10:00:00.000Z', gear: [{ slot: 'HEAD', id: 100 }] };
  const ana = { ...mage(1, 'Ana', [{ slot: 'HEAD', id: 200 }]), roleGear };
  // Ana heals by config.json's roles; a mage has no healing spec, so Fire isn't her role
  const roles = { ...config, roles: { Ana: 'healer' } };
  const [row] = lootTable({ loot, members: [ana], seen: null, phase: 1, config: roles, now: NOW }).rows;
  assert.equal(row.member.gear[0].id, 100);
  assert.equal(row.cells[0].has, true);
  // Without a role: what she wears now
  const [plain] = lootTable({ loot, members: [ana], seen: null, phase: 1, config, now: NOW }).rows;
  assert.equal(plain.member.gear[0].id, 200);
});

test("a playstyle's weights: the preset named for the spec's prefer word or name, else the default", () => {
  const w = (n) => ({ stats: { 0: n } });
  const data = { weights: w(0), presets: { weave: w(1), turret: w(2), 'pre-bis - fury': w(3), 'pre-bis - fury 2h': w(4), subtlety: w(5) } };
  assert.equal(specWeights(data, { prefer: ['turret'] }, 'Marksmanship').stats[0], 2);
  assert.equal(specWeights(data, { prefer: ['fury'] }, 'Fury').stats[0], 3);
  assert.equal(specWeights(data, { prefer: ['backstab', 'hemo'] }, 'Subtlety').stats[0], 5);
  assert.equal(specWeights(data, { prefer: ['muti'] }, 'Assassination').stats[0], 0);
  assert.equal(specWeights({ weights: w(7) }, { prefer: ['turret'] }, 'Marksmanship').stats[0], 7);
});

test("our stand-in weights only while WoWSims has none for the spec, marked as ours", () => {
  const w = (n) => ({ stats: { 0: n } });
  const mage = { prefer: ['arcane'], standIn: w(9) };
  // WoWSims' mage sim ships empty weights: ours, marked
  assert.deepEqual(specWeights({ weights: null, sets: {} }, mage, 'Arcane'), { stats: { 0: 9 }, standIn: true });
  // Once WoWSims has weights (or a preset), theirs win
  assert.equal(specWeights({ weights: w(1) }, mage, 'Arcane').stats[0], 1);
  assert.equal(specWeights({ weights: null, presets: { arcane: w(2) } }, mage, 'Arcane').stats[0], 2);
  // No spec data: nothing to score
  assert.equal(specWeights(undefined, mage, 'Arcane'), null);
});

test("the officers' Gear-score: each scored raider's share, in the phase the page acts in", () => {
  const a = mage(1, 'Ana', [{ slot: 'HEAD', id: 100 }]);
  const phased = { ...loot, phases: [1] };
  assert.equal(actingPhase(phased, config), 1);
  assert.deepEqual(teamScores(phased, [a], config), { ana: 20 / 42 });
  // No weights, no score
  const noWeights = { ...phased, specs: { mage: { ...loot.specs.mage, weights: null } } };
  assert.deepEqual(teamScores(noWeights, [a], config), {});
});

test('before raiding: no competition, nothing new this lockout, BiS still counted', () => {
  const a = mage(1, 'Ana', [{ slot: 'HEAD', id: 100 }]);
  const b = mage(2, 'Ben');
  const seen = { chars: { 1: { 100: new Date(NOW - 3600e3).toISOString() } } };
  const { rows } = lootTable({ loot, members: [a, b], seen, phase: 1, config: { ...config, raidZones: [] }, now: NOW });
  assert.ok(rows.every((r) => r.cells.every((c) => !c.item || c.status === (c.has ? 'obtained' : 'own'))));
  assert.deepEqual(rows[0].lockout, []);
  assert.deepEqual(rows[0].bis, { have: 1, of: 5, share: 20 / 42, hidden: 0 });
});

test('wanted by: needs first, fewest BiS first, has-it last; search counts', () => {
  const a = mage(1, 'Ana');
  const b = mage(2, 'Ben', [{ slot: 'HEAD', id: 100 }]);
  const c = mage(3, 'Cia', [{ slot: 'FINGER_1', id: 110 }]);
  const table = lootTable({ loot, members: [a, b, c], seen: null, phase: 1, config, now: NOW });
  assert.deepEqual(wantedBy(table, loot, 100).map((w) => [w.row.member.name, w.cell.has]), [['Ana', false], ['Cia', false], ['Ben', true]]);
  assert.deepEqual(wantedBy(table, loot, 110).map((w) => w.row.member.name), ['Ana', 'Ben', 'Cia']);
  const counts = Object.fromEntries(targetItems(table).map((t) => [t.item, [t.need, t.want]]));
  assert.deepEqual(counts[100], [2, 3]);
});

test('an award counts from when it was given, and a later sighting changes nothing', () => {
  const a = mage(1, 'Ana');
  const iso = (daysAgo) => new Date(NOW - daysAgo * DAY).toISOString();
  const overrides = parseEdits({ [editField.obtained(1, 100)]: { at: iso(0.2), award: true } });
  let [row] = lootTable({ loot, members: [a], seen: null, overrides, phase: 1, config, now: NOW }).rows;
  assert.equal(row.cells[0].status, 'obtained');
  assert.deepEqual(row.cells[0].marked, { at: iso(0.2), award: true });
  assert.deepEqual(row.lockout, [100]);
  // The next fetch sees it worn: still the award's date, still one item
  [row] = lootTable({ loot, members: [a], seen: { chars: { 1: { 100: iso(0.1) } } }, overrides, phase: 1, config, now: NOW }).rows;
  assert.deepEqual(row.lockout, [100]);
  // Had before we watched: a mark doesn't make it new loot
  [row] = lootTable({ loot, members: [a], seen: { chars: { 1: { 100: 0 } } }, overrides, phase: 1, config, now: NOW }).rows;
  assert.deepEqual(row.lockout, []);
});

test('edits: only the fields and values the page makes', () => {
  assert.equal(validEdit('obtained:12:345', { at: '2026-10-07T20:00:00Z', award: true }), true);
  assert.equal(validEdit('obtained:12:345', { at: 'yesterday' }), false);
  assert.equal(validEdit('target:8:12:16', { item: 5 }), true);
  assert.equal(validEdit('target:8:12:17', { item: 5 }), false);
  assert.equal(validEdit('set:12', { variant: 'frost' }), true);
  assert.equal(validEdit('__proto__', { variant: 'x' }), false);
  assert.deepEqual(parseEdits({ 'target:8:12:3': { item: 5 }, 'obtained:12:9': { at: 'x' }, 'set:12': { variant: 'frost' }, nope: {} }),
    { targets: { 8: { 12: { 3: { item: 5 } } } }, obtained: { 12: { 9: { at: 'x' } } }, sets: { 12: 'frost' } });
});

test('the API: the right token reads and writes, anything else is refused', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'loot-api-'));
  const env = { OFFICER_PASSWORD: 'hunter2', LOOT_STORE_FILE: path.join(dir, 'store.json') };
  const base = await webcrypto.subtle.importKey('raw', new TextEncoder().encode('hunter2'), 'PBKDF2', false, ['deriveKey']);
  const good = await authToken(webcrypto.subtle, base);
  const req = (method, token, body) => new Request('http://x/api/loot', { method, headers: { Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  const field = editField.obtained(7, 100);
  const value = { at: '2026-10-07T20:00:00.000Z', award: true };

  assert.equal((await handle('GET', req('GET', 'wrong'), env)).status, 401);
  assert.equal((await handle('POST', req('POST', 'wrong', { field, value }), env)).status, 401);
  assert.equal((await handle('POST', req('POST', good, { field: 'evil', value }), env)).status, 400);
  assert.equal((await handle('POST', req('POST', good, { field, value: { at: 'never' } }), env)).status, 400);
  assert.equal((await handle('POST', req('POST', good, { field, value }), env)).status, 200);
  assert.deepEqual(await (await handle('GET', req('GET', good), env)).json(), { edits: { [field]: value } });
  assert.equal((await handle('POST', req('POST', good, { field, value: null }), env)).status, 200);
  assert.deepEqual(await (await handle('GET', req('GET', good), env)).json(), { edits: {} });
  // No password on the server: nothing gets in (only the local server opens it up)
  assert.equal((await handle('GET', req('GET', good), { LOOT_STORE_FILE: env.LOOT_STORE_FILE })).status, 503);
  await fs.rm(dir, { recursive: true, force: true });
});

test('the keep-alive: only the cron with its secret gets the database touched', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'loot-keepalive-'));
  const env = { CRON_SECRET: 's3cret', LOOT_STORE_FILE: path.join(dir, 'store.json') };
  const req = (auth) => new Request('http://x/api/keepalive', { headers: auth ? { Authorization: auth } : {} });
  assert.equal((await keepalive(req('Bearer s3cret'), { LOOT_STORE_FILE: env.LOOT_STORE_FILE })).status, 503);
  assert.equal((await keepalive(req(), env)).status, 401);
  assert.equal((await keepalive(req('Bearer wrong'), env)).status, 401);
  const res = await keepalive(req('Bearer s3cret'), env);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
  await fs.rm(dir, { recursive: true, force: true });
});

test('the loot backup: encrypted, only rewritten on a change, never emptied', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'loot-backup-'));
  const dataDir = pathToFileURL(`${dir}/`);
  const env = { OFFICER_PASSWORD: 'hunter2', KV_REST_API_URL: 'x', KV_REST_API_READ_ONLY_TOKEN: 'y' };
  const file = path.join(dir, 'loot-edits.enc.json');
  const one = { 'obtained:7:100': '{"at":"2026-10-07T20:00:00.000Z","award":true}' };
  const run = (edits, e = env) => backupLootEdits(dataDir, { env: e, readEdits: async () => edits });
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(await run(one), true);
    const box = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.equal(JSON.stringify(box).includes('obtained'), false);
    assert.deepEqual(await decrypt('hunter2', box), { edits: one });
    // Unchanged: left alone (no commit every hour)
    assert.equal(await run(one), false);
    // A wiped database doesn't empty the backup
    assert.equal(await run({}), false);
    assert.deepEqual(await decrypt('hunter2', JSON.parse(await fs.readFile(file, 'utf8'))), { edits: one });
    // Upstash failing, or the secrets missing: nothing written, and no throw
    assert.equal(await backupLootEdits(dataDir, { env, readEdits: async () => { throw new Error('down'); } }), false);
    assert.equal(await run(one, { OFFICER_PASSWORD: 'hunter2' }), false);
  } finally {
    console.log = log;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('which items fit a slot for a class', () => {
  const MAGE = 8, WARRIOR = 1, HUNTER = 3, PRIEST = 5;
  assert.equal(fitsSlot({ type: 1, armor: 1 }, 0, MAGE), true);
  assert.equal(fitsSlot({ type: 1, armor: 4 }, 0, MAGE), false);
  assert.equal(fitsSlot({ type: 1, armor: 4 }, 0, WARRIOR), true);
  assert.equal(fitsSlot({ type: 1 }, 1, MAGE), false); // a helm isn't a neck
  assert.equal(fitsSlot({ type: 11 }, 11, MAGE), true); // rings in either ring slot
  assert.equal(fitsSlot({ type: 5, armor: 1, classes: [9] }, 4, MAGE), false); // a warlock's tier
  assert.equal(fitsSlot({ type: 13, hand: 4 }, 14, MAGE), true); // a staff in the main hand
  assert.equal(fitsSlot({ type: 13, hand: 4 }, 15, MAGE), false);
  assert.equal(fitsSlot({ type: 13, hand: 2 }, 15, MAGE), false); // no dual wield
  assert.equal(fitsSlot({ type: 13, hand: 2 }, 15, WARRIOR), true);
  assert.equal(fitsSlot({ type: 13, hand: 3, weapon: 7 }, 15, MAGE), false); // no shields
  assert.equal(fitsSlot({ type: 13, hand: 3, weapon: 5 }, 15, MAGE), true); // held in off hand
  assert.equal(fitsSlot({ type: 14, ranged: 8 }, 16, PRIEST), true); // wand
  assert.equal(fitsSlot({ type: 14, ranged: 8 }, 16, HUNTER), false);
  assert.equal(fitsSlot({ type: 14, ranged: 1 }, 16, HUNTER), true);
});

test('candidates for a slot: best for the spec first, and the search narrows them', () => {
  const [row] = lootTable({ loot, members: [mage(1, 'Ana')], seen: null, phase: 1, config, now: NOW }).rows;
  assert.deepEqual(slotCandidates(loot, row, 0).map((c) => c.id), [100, 200]);
  assert.deepEqual(slotCandidates(loot, row, 10).map((c) => c.id), [111, 110, 211, 210]);
  // A ring the spec's lists don't use comes after those it does, however good its stats
  const rings = { ...loot, items: { ...loot.items, 212: item({ type: 11, stats: { 3: 50 } }) } };
  assert.deepEqual(slotCandidates(rings, row, 10).map((c) => c.id), [111, 110, 212, 211, 210]);
  // Main hand: a one-hander ranks with the off hand worn beside it, against a two-hander alone
  const weapons = { ...loot, items: { ...loot.items,
    400: item({ type: 13, hand: 4, stats: { 3: 30 } }), // staff, 30
    401: item({ type: 13, hand: 2, stats: { 3: 20 } }), // dagger, 20 + the off hand's 15
    402: item({ type: 13, hand: 3, stats: { 3: 15 } }) } };
  const [armed] = lootTable({ loot: weapons, members: [mage(1, 'Ana', [{ slot: 'OFF_HAND', id: 402 }])], seen: null, phase: 1, config, now: NOW }).rows;
  assert.deepEqual(slotCandidates(weapons, armed, 14).map((c) => c.id), [401, 400]);
  // Trinkets: the ones the spec's lists use first (112), then by plain stats (113's), procs
  // without stats after by item level (114, 115)
  const trinkets = { ...loot, items: { ...loot.items, 113: item({ type: 12, ilvl: 60, stats: { 3: 40 } }), 114: item({ type: 12, ilvl: 80 }), 115: item({ type: 12, ilvl: 75 }) } };
  assert.deepEqual(slotCandidates(trinkets, row, 12).map((c) => c.id), [112, 113, 114, 115]);
  loot.items[200].name = 'Hood of Testing';
  assert.deepEqual(slotCandidates(loot, row, 0, 'hood').map((c) => c.id), [200]);
});

test('competition without character IDs (a roster from before they were kept)', () => {
  const a = { ...mage(1, 'Ana') };
  const b = { ...mage(2, 'Ben') };
  delete a.id;
  delete b.id;
  const { rows } = lootTable({ loot, members: [a, b], seen: null, phase: 1, config, now: NOW });
  assert.equal(rows[0].cells[0].status, 'competition');
});

test('search: a partly typed item name matches that item only, not its words spread out', async () => {
  const { searchTerms, itemSearch, rowMatches, itemHits } = await import('../site/search.mjs');
  const names = ['Cloak of Draconic Might', 'Cloak of the Gathering Storm', 'Choker of the Fire Lord', 'Dragonslayer\'s Signet'];
  const s = itemSearch(searchTerms('cloak of dra'), names);
  assert.deepEqual(s, { words: ['cloak', 'of', 'dra'], together: true });
  // A shaman with the Storm cloak and Dragonslayer's: every word somewhere, but not on one item
  assert.equal(rowMatches(searchTerms('cloak of dra'), s, 'Ekta Shaman Elemental', ['Cloak of the Gathering Storm', 'Dragonslayer\'s Signet']), false);
  assert.equal(rowMatches(searchTerms('cloak of dra'), s, 'Fezwar Warrior Fury', ['Cloak of Draconic Might', 'Choker of the Fire Lord']), true);
  // Only that cloak lights up, not everything with "of"
  assert.deepEqual([...itemHits(s, [[1, 'Cloak of Draconic Might'], [2, 'Choker of the Fire Lord']])], [1]);
  // A class and an item still work together; an item word alone lights its items
  const t = itemSearch(searchTerms('warrior choker'), names);
  assert.equal(t.together, false);
  assert.equal(rowMatches(searchTerms('warrior choker'), t, 'Fezwar Warrior Fury', ['Choker of the Fire Lord']), true);
  assert.deepEqual([...itemHits(t, [[1, 'Cloak of Draconic Might'], [2, 'Choker of the Fire Lord']])], [2]);
  // A name-only search: no item words, nothing dims
  assert.equal(itemHits(itemSearch(searchTerms('fezwar'), names), [[1, 'Cloak of Draconic Might']]), null);
  // From the start of a word: "ring" isn't in "Gathering", "eles" isn't in "Fezeles"
  const r = itemSearch(searchTerms('ring'), [...names, 'Signet Ring of the Bronze Dragonflight']);
  assert.deepEqual([...itemHits(r, [[1, 'Cloak of the Gathering Storm'], [2, 'Signet Ring of the Bronze Dragonflight']])], [2]);
  assert.equal(rowMatches(searchTerms('eles'), itemSearch(searchTerms('eles'), names), 'Fezeles Rogue Combat', []), false);
  assert.equal(rowMatches(searchTerms('fez'), itemSearch(searchTerms('fez'), names), 'Fezeles Rogue Combat', []), true);
});

test('a crafted item they have is done (green) like raid loot, still no one else\'s to need', () => {
  const a = mage(1, 'Ana', [{ slot: 'NECK', id: 101 }]);
  const [row] = lootTable({ loot, members: [a], seen: null, phase: 1, config, now: NOW }).rows;
  assert.equal(row.cells[1].has, true);
  assert.equal(row.cells[1].status, 'obtained');
  assert.equal(row.cells[1].own, true);
  // It counts toward BiS (how far along their gear is)
  assert.deepEqual(row.bis, { have: 1, of: 5, share: 0, hidden: 0 });
  // Nor new loot this lockout, worn for the first time today
  const seen = { chars: { 1: { 101: new Date(NOW - 3600e3).toISOString() } } };
  assert.deepEqual(lootTable({ loot, members: [a], seen, phase: 1, config, now: NOW }).rows[0].lockout, []);
});

test('raid drops no one has as BiS: in Denne IDen, and offered to whoever can use them', () => {
  const iso = (daysAgo) => new Date(NOW - daysAgo * DAY).toISOString();
  const plate = { ...item({ armor: 4, stats: { 3: 30 } }) };
  const lootPlus = { ...loot, items: { ...loot.items, 300: plate } };
  const a = mage(1, 'Ana', [{ slot: 'HEAD', id: 200 }]);
  const b = mage(2, 'Ben');
  const c = mage(3, 'Cia');
  const warrior = { ...mage(4, 'Dag'), classId: 1 };
  // Ana was given 200 (a drop, no one's BiS) this lockout; Ben got his BiS head
  const overrides = parseEdits({
    [editField.obtained(1, 200)]: { at: iso(0.2), award: true },
    [editField.obtained(2, 100)]: { at: iso(0.2), award: true },
  });
  const table = lootTable({ loot: lootPlus, members: [a, b, c, warrior], seen: null, overrides, phase: 1, config, now: NOW });
  const row = (name) => table.rows.find((r) => r.member.name === name);
  assert.deepEqual(row('Ana').lockout, [200]);
  // Cloth head 200: Ana was given it this reset and stays, to take it back; fewest items this lockout first (Cia, Dag),
  // then fewest BiS
  assert.deepEqual(takers(table, lootPlus, 200).map((t) => [t.row.member.name, t.cell.has]), [['Cia', false], ['Dag', false], ['Ben', false], ['Ana', true]]);
  // Given last reset: no candidate any more, and nothing to undo there
  const old = lootTable({ loot: lootPlus, members: [a, b, c, warrior], seen: null, overrides: parseEdits({ [editField.obtained(1, 200)]: { at: iso(8), award: true } }), phase: 1, config, now: NOW });
  assert.equal(takers(old, lootPlus, 200).some((t) => t.row.member.name === 'Ana'), false);
  assert.deepEqual([givenNow(table, row('Ana').marked[200]), givenNow(old, old.rows[0].marked[200]), givenNow(table, null), givenNow(table, { at: iso(0.2) })], [true, false, false, false]);
  // Plate: only the warrior; not the mages, though anyone could put cloth on
  assert.deepEqual(takers(table, lootPlus, 300).map((t) => t.row.member.name), ['Dag']);
  // A raid drop that's not their BiS, picked up without an award, doesn't count; nor a craft
  const seen = { chars: { 3: { 210: iso(0.1), 101: iso(0.1) } } };
  assert.deepEqual(lootTable({ loot: lootPlus, members: [c], seen, phase: 1, config, now: NOW }).rows[0].lockout, []);
  // A dungeon drop worn this lockout isn't new raid loot
  const dungeon = { ...lootPlus, items: { ...lootPlus.items, 400: item({ sources: [{ kind: 'drop', zone: 5 }] }) } };
  const farmed = { chars: { 3: { 400: iso(0.1) } } };
  assert.deepEqual(lootTable({ loot: dungeon, members: [c], seen: farmed, phase: 1, config, now: NOW }).rows[0].lockout, []);
});

test('enchantPicks: the list\'s enchant per slot, weaker worn ones marked, later ones left out', () => {
  const loot = {
    gamePhase: 1,
    enchants: { 1: { name: 'Greater Agility', gives: 'Agility +7', effect: 10, phase: 1 }, 2: { name: 'Crusader', effect: 20, phase: 1 }, 3: { name: 'Accurascope', effect: 30, phase: 2 }, 4: { name: 'SAF-T', effect: 40, phase: 1 } },
    enchantStats: { 10: { 1: 7 }, 11: { 1: 9 }, 12: { 3: 7 }, 13: { 1: 5 } },
  };
  const enchants = Array(17).fill(0);
  enchants[6] = 1; // hands
  enchants[5] = 1; // wrist
  enchants[9] = 1; // feet
  enchants[14] = 2; // main hand
  enchants[16] = 3; // ranged
  enchants[0] = 4; // head
  const row = {
    weights: { stats: { 1: 1, 3: 0 } },
    set: { enchants },
    member: { gear: [
      { slot: 'HANDS', enchantId: 12 }, // Intellect on an agility spec: weaker
      { slot: 'WRIST', enchantId: 11 }, // more agility than the list's: fine
      { slot: 'FEET', enchantId: 10 }, // the list's own
      { slot: 'MAIN_HAND', enchantId: 11 }, // a proc on the list's side: can't tell, so differs
    ] },
  };
  const picks = enchantPicks(loot, row, { enchantsNotOut: ['SAF-T'] });
  assert.deepEqual(picks, {
    HANDS: { name: 'Greater Agility', gives: 'Agility +7', weaker: true },
    WRIST: { name: 'Greater Agility', gives: 'Agility +7' },
    FEET: { name: 'Greater Agility', gives: 'Agility +7' },
    MAIN_HAND: { name: 'Crusader', differs: true },
  });
  // Without weights: less of the same stat is weaker, another stat only differs
  const unweighted = { ...row, weights: null, member: { gear: [{ slot: 'HANDS', enchantId: 13 }, { slot: 'WRIST', enchantId: 12 }] } };
  const plain = enchantPicks(loot, unweighted);
  assert.equal(plain.HANDS.weaker, true);
  assert.equal(plain.WRIST.differs, true);
});

test("enchantSlots: the slots every WoWSims list enchants, and each spec's own", () => {
  const sets = (enchants, phase = 1) => ({ sets: { a: { phase, enchants } } });
  const at = (pairs) => Object.assign(Array(17).fill(0), pairs);
  const loot = {
    gamePhase: 1,
    enchants: { 1: { name: 'Spell Power', phase: 1 }, 2: { name: 'Agility', phase: 1 }, 3: { name: 'Zandalar Signet of Mojo', phase: 2 }, 4: { name: 'SAF-T', phase: 1 } },
    specs: {
      // A caster: neck only. A hunter: neck, cloak, a scope that isn't out, a later list's chest
      mage: sets(at({ 1: 1, 2: 3 })),
      hunter: { sets: { a: { phase: 1, enchants: at({ 1: 2, 3: 2, 16: 4 }) }, later: { phase: 2, enchants: at({ 4: 2 }) } } },
      healer: sets(at({})),
    },
  };
  const config = { enchantsNotOut: ['SAF-T'] };
  // Everyone without a list of their own: what every list with enchants enchants
  assert.deepEqual(enchantSlots(loot, config), ['NECK']);
  assert.deepEqual(rowEnchantSlots(loot, { spec: { folder: 'hunter' } }, config), ['NECK', 'BACK']);
  assert.deepEqual(rowEnchantSlots(loot, { spec: { folder: 'mage' } }, config), ['NECK']);
  // A list without enchants (WoWSims' healers) or no list: the guild's
  assert.equal(rowEnchantSlots(loot, { spec: { folder: 'healer' } }, config), null);
  assert.equal(rowEnchantSlots(loot, { spec: null }, config), null);
  assert.equal(enchantSlots({ ...loot, specs: {} }), null);
});

test("enchantSlots: once a list enchants a held off-hand item (Forever's mage tome), everyone's off hand counts", () => {
  const at = (pairs) => Object.assign(Array(17).fill(0), pairs);
  const loot = {
    gamePhase: 1,
    items: { 10: { type: 13, weapon: 5 }, 11: { type: 13, weapon: 7 } },
    enchants: { 1: { name: 'Spell Power', phase: 1 }, 5: { name: 'Enchant Off-Hand - Superior Intellect', phase: 1 } },
    specs: {
      mage: { sets: { a: { phase: 1, items: at({ 15: 10 }), enchants: at({ 1: 1, 15: 5 }) } } },
      warlock: { sets: { a: { phase: 1, items: at({}), enchants: at({ 1: 1 }) } } },
      healer: { sets: { a: { phase: 1, items: at({}), enchants: at({}) } } },
    },
  };
  // Healers (the guild's slots) and warlocks (their own list leaves it bare) too
  assert.deepEqual(enchantSlots(loot), ['NECK', 'OFF_HAND']);
  assert.deepEqual(rowEnchantSlots(loot, { spec: { folder: 'warlock' } }), ['NECK', 'OFF_HAND']);
  // A shield's enchant says nothing about held items
  const shieldOnly = { ...loot, specs: { ...loot.specs, mage: { sets: { a: { phase: 1, items: at({ 15: 11 }), enchants: at({ 1: 1, 15: 5 }) } } } } };
  assert.deepEqual(rowEnchantSlots(shieldOnly, { spec: { folder: 'warlock' } }), ['NECK']);
  assert.deepEqual(enchantSlots(shieldOnly), ['NECK']);
});

test('a feral druid without a role: the bear or cat list, whichever their gear is closer to', () => {
  const w = (stat) => ({ stats: { [stat]: 1 }, mainHandDps: 0, offHandDps: 0, rangedDps: 0 });
  const druids = {
    ...loot,
    source: { repo: 'wowsims/forever' },
    specs: {
      'specs/druid/feralcat': { weights: w(1), sets: { cat: { phase: 1, variant: 'cat', items: set({ 0: 300 }) } } },
      'specs/druid/feralbear': { weights: w(2), sets: { bear: { phase: 1, variant: 'bear', items: set({ 0: 301 }) } } },
    },
    items: { ...loot.items, 300: item({ stats: { 1: 20 } }), 301: item({ stats: { 2: 20 } }), 302: item({ stats: { 2: 15 } }) },
  };
  // Feral talents in a tanking helm: the bear list
  const eti = { id: 9, name: 'Eti', slug: 'eti', level: 60, rank: 2, classId: 11, spec: { name: 'Feral' }, gear: [{ slot: 'HEAD', id: 302 }] };
  const [row] = lootTable({ loot: druids, members: [eti], seen: null, phase: 1, config, now: NOW }).rows;
  assert.equal(row.spec.folder, 'specs/druid/feralbear');
  assert.equal(row.bis.share, 15 / 20);
  // A role in config.json decides it
  const dps = { ...config, roles: { Eti: 'dps' } };
  assert.equal(lootTable({ loot: druids, members: [eti], seen: null, phase: 1, config: dps, now: NOW }).rows[0].spec.folder, 'specs/druid/feralcat');
});

test('a weapon damage proc adds its DPS at the main hand weight', async () => {
  const { procDamage, parseWeaponProcs } = await import('../scripts/wowsims.mjs');
  assert.deepEqual(procDamage('<span>Chance on hit: Sends a shadowy bolt at the enemy, causing 105 to 175 Shadow damage.</span>'), { min: 105, max: 175 });
  assert.equal(procDamage('Chance on hit: Increases your attack speed by 20% for 10 sec.'), null);
  assert.equal(procDamage('Chance on hit: Increases Attack Power by 60 for 10 sec. This effect is doubled against Demons.'), null);
  assert.equal(procDamage('Chance on hit: Increases damage and healing done by magical spells and effects by up to 50 for 10 sec.'), null);
  assert.deepEqual(procDamage('Chance on hit: Blasts a target for 84 Frost damage. In Snowy areas, also deals an additional 1 to 167 Fire damage.'), { min: 84, max: 84 });
  assert.deepEqual(procDamage('Chance on hit: Wounds the target for 50 to 150 damage and deals an additional 13 damage every 1 sec for 10 sec.'), { min: 50, max: 150, dot: 130 });
  assert.deepEqual(procDamage('Chance on hit: Poisons target for 7 Nature damage every 2 sec for 30 sec.'), { min: 0, max: 0, dot: 105 });
  const split = procDamage('Chance on hit: Split the target in two, inflicting 70 Shadow damage over 5 sec. Deals 3 times as much damage if applied while in front of the target.');
  assert.deepEqual(split, { min: 0, max: 0, dot: 70, front: 3 });
  // From in front only for who stands there
  const inFront = (front) => score({ proc: { ppm: 2, ...split } }, { stats: {}, mainHandDps: 3, front }, 14);
  assert.ok(inFront(true) > 0 && Math.abs(inFront(true) - 3 * inFront(false)) < 1e-9);
  assert.deepEqual(parseWeaponProcs('{\n\t\tItemID:  17068,\n\t\tSpellID: 1305398,\n\t\tPPM:     1.95,'), { 17068: 1.95 });
  const w = { stats: {}, mainHandDps: 3, offHandDps: 1 };
  const axe = { dps: 10, proc: { ppm: 2, min: 50, max: 70 } };
  // 60 damage twice a minute: 2 DPS, worth 3 each, from either hand
  assert.equal(score(axe, w, 14), 30 + 6);
  assert.equal(score(axe, w, 15), 10 + 6);
});

test('a dual-wield list measures a one-hander against the last pair, not a worn two-hander', () => {
  const w = { stats: {}, mainHandDps: 1, offHandDps: 1 };
  const items = { ...loot.items, 300: { hand: 4, dps: 10 }, 301: { hand: 1, dps: 6 }, 302: { hand: 1, dps: 3 }, 303: { hand: 1, dps: 5 }, 304: { hand: 1, dps: 2 } };
  const dual = { ...loot, items, specs: { ...loot.specs } };
  const folder = Object.keys(loot.specs)[0];
  const set = Object.values(loot.specs[folder].sets).find((s) => s.phase === 1);
  dual.specs[folder] = { ...loot.specs[folder], weights: w, sets: { only: { ...set, items: set.items.map((id, i) => (i === 14 ? 301 : i === 15 ? 302 : id)) } } };
  const ana = { ...mage(1, 'Ana', [{ slot: 'MAIN_HAND', id: 300 }]), dualWield: { main: 303, off: 304 } };
  const [row] = lootTable({ loot: dual, members: [ana], seen: null, phase: 1, config, now: NOW }).rows;
  assert.deepEqual([row.weaponWorn[14], row.weaponWorn[15]], [303, 304]);
});

test('a searched item goes to the roles it is for', async () => {
  const { suits } = await import('../site/loot-rules.mjs');
  const caster = { spec: { folder: 'specs/mage/dps' }, weights: { stats: { 3: 0.3, 5: 1 }, mainHandDps: 0 } };
  const rogue = { spec: { folder: 'specs/rogue/dps' }, weights: { stats: { 1: 1, 14: 0.5 }, mainHandDps: 4 } };
  const tank = { spec: { folder: 'specs/warrior/protection' }, weights: { stats: { 0: 1, 22: 1 }, mainHandDps: 2 } };
  const sword = { type: 13, dps: 50, stats: {} };
  const spell = { stats: { 3: 10, 5: 20 } };
  const defense = { stats: { 2: 10, 22: 8 } };
  const mp5 = { stats: { 31: 6 } };
  const stamina = { stats: { 2: 20 } };
  assert.deepEqual([sword, spell, defense, mp5, stamina].map((it) => [caster, rogue, tank].map((r) => suits(r, it))), [
    [false, true, true], [true, false, false], [false, false, true], [false, false, false], [true, true, true],
  ]);
});

test('pickSet: while raiding, a list with raid items wins, a guide for one spec only for it', async () => {
  const { pickSet } = await import('../site/loot-specs.mjs');
  const sets = {
    p1_bis: { phase: 1, variant: 'bis', items: [1] },
    bis_balanced: { phase: 1, variant: 'bis balanced', items: [2] },
    wowhead: { phase: 1, variant: 'aff', source: 'wowhead', items: [3] },
  };
  const usable = (s) => s.items.includes(2) || s.items.includes(3);
  assert.equal(pickSet(sets, 1, { prefer: ['bis', 'balanced'] }).file, 'p1_bis');
  assert.equal(pickSet(sets, 1, { prefer: ['bis', 'balanced'], usable }).file, 'bis_balanced');
  // The Affliction guide: Affliction's, not another spec's of the folder
  const lock = { aff_wrack: { phase: 1, variant: 'aff wrack', items: [1] }, destro: { phase: 1, variant: 'destro', items: [1] }, wowhead: sets.wowhead };
  assert.equal(pickSet(lock, 1, { prefer: ['aff'], usable }).file, 'wowhead');
  assert.equal(pickSet(lock, 1, { prefer: ['destro'], usable }).file, 'destro');
});

test('tier tokens: a set piece by its slot and its class\'s group', async () => {
  const { tierToken } = await import('../site/loot-specs.mjs');
  const piece = (classId, type) => ({ quality: 4, ilvl: 72, type, classes: [classId], set: { id: 1 } });
  const paladin = tierToken('wowsims/forever', piece(2, 5));
  assert.equal(paladin.key, tierToken('wowsims/forever', piece(5, 5)).key); // Priest's chest: the same token
  assert.notEqual(paladin.key, tierToken('wowsims/forever', piece(3, 5)).key); // Hunter's: another
  assert.equal(paladin.boss, 'The Wild King');
  // Not a set piece, or one with a known source: no token
  assert.equal(tierToken('wowsims/forever', { ...piece(2, 5), set: null }), null);
  assert.equal(tierToken('wowsims/forever', { ...piece(2, 5), sources: [{ kind: 'drop' }] }), null);
});

test('tokens as items: a token is wanted by every class sharing it, as their own pieces', async () => {
  const { addTokenItems } = await import('../site/loot-specs.mjs');
  const data = { source: { repo: 'wowsims/forever' }, items: {} };
  assert.equal(addTokenItems(data), true);
  assert.equal(data.items[279025].name, 'Corrupted Chestguard of the Sentinel');
  assert.equal(data.items[279025].tokenClasses, 'Paladin, Rogue, Priest');
  assert.equal(data.items[279025].sources[0].zone, 16597);
  // Again: nothing new
  assert.equal(addTokenItems(data), false);
});

test('tierToken: a piece with its token boss as source is still a token piece; a quest one is not', async () => {
  const { tierToken } = await import('../site/loot-specs.mjs');
  const piece = { set: 1, quality: 4, ilvl: 70, type: 3, classes: [1] };
  assert.equal(tierToken('wowsims/forever', { ...piece, sources: [{ kind: 'drop', zone: 16597, boss: 250077 }] })?.key, 'token:3:1-7-9');
  assert.equal(tierToken('wowsims/forever', { ...piece, sources: [{ kind: 'quest', name: 'x' }] }), null);
});

test("a spec's own picks: over WoWSims' list, for that phase only (Enhancement's wrist)", () => {
  const items = Object.fromEntries([500, 501, 278948].map((id) => [id, item({ type: 6 })]));
  const shaman = { ...mage(7, 'Eli'), classId: 7, spec: { name: 'Enhancement' } };
  const at = (phase, extra = {}) => lootTable({
    loot: { ...loot, source: { repo: 'wowsims/forever' }, items, specs: { 'specs/shaman/enhancement': { weights: null, sets: { bis: { phase, variant: 'bis', items: set({ 0: 501, 5: 500 }) } } } } },
    members: [shaman], seen: null, phase, config: { ...config, ...extra }, now: NOW,
  }).rows[0].set.items;
  assert.equal(at(1)[5], 278948);
  // A raider's own (config.json's bis) over both, by slot name
  assert.equal(at(1, { bis: { Eli: { 1: { WRIST: 501 } } } })[5], 501);
  assert.equal(at(1, { bis: { Ana: { 1: { WRIST: 501 } } } })[5], 278948);
  assert.equal(at(1)[0], 501);
  assert.equal(at(2)[5], 500);
});

test("config.json's has with a day: BiS this reset, until the next one", () => {
  const at = new Date(NOW).toISOString().slice(0, 10);
  const run = (has, now = NOW, seen = null) => lootTable({ loot, members: [mage(1, 'Ana')], seen, phase: 1, config: { ...config, has: { Ana: [has] } }, now }).rows[0];
  assert.deepEqual([run({ item: 100, at }).cells[0].has, run({ item: 100, at }).lockout], [true, [100]]);
  assert.deepEqual(run(100).lockout, []);
  assert.deepEqual(run({ item: 100, at }, NOW + 8 * 864e5).lockout, []);
  // Worn a week later: still the day they got it, not new again. Had before we watched: never new
  const later = NOW + 8 * 864e5;
  assert.deepEqual(run({ item: 100, at }, later, { chars: { 1: { 100: new Date(later).toISOString() } } }).lockout, []);
  assert.deepEqual(run({ item: 100, at }, NOW, { chars: { 1: { 100: 0 } } }).lockout, []);
});

test("config.json's raidTeam: a name on it counts whatever their rank, others don't", () => {
  const members = [{ ...mage(1, 'Ana'), rank: 4 }, mage(2, 'Ben'), { ...mage(3, 'Cai'), rank: 4, gear: null }];
  const names = (raidTeam) => lootTable({ loot, members, seen: null, phase: 1, config: { ...config, raidTeam }, now: NOW }).rows.map((r) => r.member.name);
  assert.deepEqual(names(['Ana', 'Cai']), ['Ana']);
  assert.deepEqual(names(undefined), ['Ben']);
});

test("config.json's kept: an old BiS stays theirs, with the list's new item for the reason", () => {
  const members = [mage(1, 'Ana', [{ slot: 'HEAD', id: 200 }]), mage(2, 'Ben')];
  const kept = { Ana: { 1: { HEAD: { item: 200, now: 100 } } } };
  const [ana, ben] = lootTable({ loot, members, seen: null, phase: 1, config: { ...config, kept }, now: NOW }).rows;
  assert.deepEqual([ana.cells[0].item, ana.cells[0].kept, ana.cells[0].status], [200, 100, 'obtained']);
  assert.deepEqual([ben.cells[0].item, ben.cells[0].kept], [100, null]);
  // An officer's change wins over it, and isn't a kept item
  const overrides = { targets: { 1: { 1: { 0: { item: 110 } } } } };
  const cell = lootTable({ loot, members, seen: null, overrides, phase: 1, config: { ...config, kept }, now: NOW }).rows[0].cells[0];
  assert.deepEqual([cell.item, cell.kept], [110, null]);
});

test("the council's BiS on the front page: the same targets and checks, from the roster alone", () => {
  const ana = mage(1, 'Ana', [{ slot: 'HEAD', id: 200 }]);
  const args = { loot, members: [ana, mage(2, 'Ben')], phase: 1, config, now: NOW };
  const council = { overrides: { targets: { 1: { 1: { 0: { item: 200 }, 10: { item: 210 } } } } }, seen: { chars: { 1: { 210: '2026-10-07T20:00:00.000Z', 211: 0 } } } };
  const full = lootTable({ ...args, ...council }).rows;
  const plain = lootTable({ ...args, seen: null }).rows;
  assert.deepEqual(councilBis(full[0], plain[0]), { picks: { 0: 200, 10: 210 }, had: [210] });
  assert.deepEqual(councilBis(full[1], plain[1]), {});
  const members = [{ ...ana, council: councilBis(full[0], plain[0]) }, mage(2, 'Ben')];
  const page = lootTable({ ...args, members, ...fromCouncil(members, 1) }).rows;
  const seen = (rows) => rows.map((r) => r.cells.map((c) => [c.item, c.has]));
  assert.deepEqual(seen(page), seen(full));
  assert.equal(page[0].bis.share, full[0].bis.share);
});

test('a new target over a BiS they have: the council and the front page both chase it', () => {
  const plainOf = (gear) => lootTable({ loot, members: [mage(1, 'Ana', gear)], seen: null, phase: 1, config, now: NOW }).rows[0];
  const own = plainOf([]).cells.find((c) => c.item);
  const gear = [{ slot: GEAR_SLOTS[own.slot], id: own.item }];
  const plain = plainOf(gear);
  assert.equal(plain.cells[own.slot].has, true);
  const next = Number(Object.keys(loot.items).find((id) => Number(id) !== own.item && !plain.cells.some((c) => c.item === Number(id))));
  const member = mage(1, 'Ana', gear);
  const row = lootTable({ loot, members: [member], seen: null, phase: 1, config, now: NOW, overrides: parseEdits({ [editField.target(1, 1, own.slot)]: { item: next } }) }).rows[0];
  assert.equal(row.cells[own.slot].item, next);
  assert.equal(row.cells[own.slot].has, false);
  assert.equal(row.bis.have, plain.bis.have - 1);
  const council = councilBis(row, plain);
  assert.deepEqual(council.picks, { [own.slot]: next });
  const members = [{ ...member, council }];
  const page = lootTable({ loot, members, ...fromCouncil(members, 1), phase: 1, config, now: NOW }).rows[0];
  assert.equal(page.cells[own.slot].item, next);
  assert.deepEqual([page.bis.have, page.bis.of], [row.bis.have, row.bis.of]);
});

test("set bonuses: a piece that breaks one counts it as lost, one that completes it as won", () => {
  const sword = (stats, set) => item({ type: 13, hand: 2, dps: 40, stats, ...(set && { set: { id: 41, name: 'Pair' } }) });
  const items = { 1: sword({}, true), 2: sword({}, true), 3: sword({ 14: 10 }) };
  const weights = { stats: { 14: 1 }, mainHandDps: 10, offHandDps: 5 };
  const base = { items, sets: { 41: { 2: { 14: 50 } } } };
  const worn = { 14: 1, 15: 2 };
  // 600 of weapons and 50 of bonus: +10 of its own, -50 of the pair's
  assert.equal(upgrade(base, weights, worn, 14, 3).toFixed(4), (-40 / 650).toFixed(4));
  assert.equal(upgrade(base, weights, { 14: 1, 15: 3 }, 15, 2).toFixed(4), ((50 - 10) / 610).toFixed(4));
  // Without what it's worth: as before
  assert.equal(upgrade({ items }, weights, worn, 14, 3).toFixed(4), (10 / 600).toFixed(4));
});

test('set bonuses from a tooltip: plain stats as the items have them, the rest left out', () => {
  const names = ['Strength', 'AttackPower', 'RangedAttackPower', 'CritRating', 'SpellDamage', 'HealingPower'];
  const tip = '<span>(2) Set&nbsp;: <a href="#">+50 Attack Power.</a></span><br><span>(3) Set : Improves your chance to get a critical strike by 1%.</span><span>(4) Set : Increases Attack Power against Undead by 40.</span><span>(5) Set : Increases damage and healing done by magical spells and effects by up to 23.</span><div>Sell Price: 5</div>';
  assert.deepEqual(setBonuses(tip, names), { 2: { 1: 50, 2: 50 }, 3: { 3: 14 }, 5: { 4: 23, 5: 23 } });
  assert.deepEqual(setBonuses('No set', names), {});
});

test('who a drop is good for: the biggest upgrade first; no one-hander for a two-hand paladin', () => {
  const blade = (hand, dps) => item({ type: 13, hand, dps, stats: { 0: 5 } });
  const items = { 1: blade(4, 60), 2: blade(2, 41), 3: blade(2, 30), 4: blade(2, 55), 5: blade(4, 70) };
  const plain = { ...loot, items, sets: {} };
  const weights = { stats: { 0: 2 }, mainHandDps: 10, offHandDps: 5 };
  const row = (name, classId, main, listMain) => ({ member: { name, classId }, owned: new Set(), marked: {}, lockout: [], weights, spec: { folder: 'x' }, set: { items: Array.from({ length: 17 }, (_, s) => (s === 14 ? listMain : 0)) }, raidBis: { have: 0, of: 4 }, weaponWorn: { 14: main } });
  const table = { rows: [row('Good', 1, 2, 4), row('Best', 1, 3, 4), row('Ret', 2, 2, 5)] };
  assert.deepEqual(takers(table, plain, 4).map((t) => t.row.member.name), ['Best', 'Good']);
  assert.deepEqual(takers(table, plain, 5).map((t) => t.row.member.name).includes('Ret'), true);
});

test('loot log: raid BiS given out, newest first, with who got it', () => {
  const [older, newer] = [9, 2].map((d) => new Date(NOW - d * DAY).toISOString());
  // Ana and Ben have their BiS head (100); Ana's raid drop that's no one's BiS (200) isn't in it;
  // Cia had hers before we watched: last, without a day
  const seen = { chars: { 1: { 100: older, 200: newer }, 2: { 100: newer }, 3: { 100: 0 } } };
  const table = lootTable({ loot, members: [mage(1, 'Ana'), mage(2, 'Ben'), mage(3, 'Cia')], seen, phase: 1, config, now: NOW });
  assert.deepEqual(lootLog(table, loot).map(({ row, item: id, at }) => [row.member.name, id, at]), [['Ben', 100, Date.parse(newer)], ['Ana', 100, Date.parse(older)], ['Cia', 100, null]]);
  // Before raiding: nothing to hand out, no one listed
  assert.deepEqual(lootLog(lootTable({ loot, members: [mage(1, 'Ana')], seen, phase: 1, config: { ...config, raidZones: [] }, now: NOW }), loot), []);
});

test("a raider's list stays the same whichever raid is looked at", () => {
  // Ana's list (the first by name) has raid items only from Molten Core, the other only from Onyxia
  const items = { 1: item({}), 2: item({ sources: [{ kind: 'drop', zone: 2, boss: 9 }] }) };
  const sets = { a_own: { phase: 1, variant: 'a own', items: set({ 0: 1 }) }, b_other: { phase: 1, variant: 'b other', items: set({ 0: 2 }) } };
  const [folder] = Object.keys(loot.specs);
  const two = { ...loot, items, zones: { ...loot.zones, 1: 'Molten Core', 2: "Onyxia's Lair" }, specs: { [folder]: { ...loot.specs[folder], sets } } };
  const at = (core) => lootTable({ loot: two, members: [mage(1, 'Ana')], seen: null, phase: 1, now: NOW,
    config: { ...config, raidZones: [{ name: 'Molten Core', size: 40, loot: core }], lootZones: core ? [] : ["Onyxia's Lair"], listZones: ["Onyxia's Lair"] } }).rows[0];
  assert.equal(at(true).set.file, 'a_own');
  assert.equal(at(false).set.file, 'a_own');
});

test('Head of Onyxia: its three rewards are Onyxia loot, and one drop to compete for', async () => {
  const { addTokenItems } = await import('../site/loot-specs.mjs');
  const quest = (type) => item({ type, sources: [{ kind: 'quest', name: 'For All To See' }] });
  const data = {
    ...loot, source: { repo: 'wowsims/forever' }, zones: { 2159: "Onyxia's Lair", 16597: 'Hyjal Summit' }, bosses: {},
    items: { 5: item({ type: 5, sources: [{ kind: 'drop', zone: 16597, boss: 1 }] }), 18403: quest(11), 18404: quest(2) },
    specs: {
      'specs/paladin/holy': { weights: null, sets: { bis: { phase: 1, variant: 'bis', items: set({ 4: 5, 11: 18403 }) } } },
      'specs/shaman/enhancement': { weights: null, sets: { bis: { phase: 1, variant: 'bis', items: set({ 1: 18404, 4: 5 }) } } },
    },
  };
  addTokenItems(data);
  const members = [{ ...mage(1, 'Ana'), classId: 2, spec: { name: 'Holy' } }, { ...mage(2, 'Ben'), classId: 7, spec: { name: 'Enhancement' } }];
  const at = (raidZones, lootZones, overrides) => lootTable({ loot: data, members, seen: null, phase: 1, now: NOW, overrides, config: { ...config, raidZones, lootZones } });
  const table = at([{ name: 'Hyjal Summit' }], ["Onyxia's Lair"]);
  const [ana, ben] = table.rows;
  // Not their own: both want the head, for different rewards
  assert.deepEqual([ana.cells[11].own, ana.cells[11].status, ben.cells[1].status], [false, 'competition', 'competition']);
  // Looked up by the head: each with the reward they'd take, which Tildel saves
  assert.deepEqual(wantedBy(table, data, 18422).map(({ row, cell }) => [row.member.name, cell.item]), [['Ana', 18403], ['Ben', 18404]]);
  assert.equal(sourceText(data, data.items[18403]), "Head of Onyxia · Onyxia's Lair");
  // Given: in the log, and Ben alone still wants a head
  const given = at([{ name: 'Hyjal Summit' }], ["Onyxia's Lair"], { obtained: { 1: { 18403: { at: new Date(NOW).toISOString(), award: true } } } });
  assert.deepEqual(lootLog(given, data).map((e) => [e.row.member.name, e.item]), [['Ana', 18403]]);
  assert.equal(given.rows[1].cells[1].status, 'open');
  // Another raid alone: not its loot
  assert.equal(at([{ name: 'Hyjal Summit' }], []).rows[0].cells[11].own, true);
});

// Rows as lootTable's, as far as who's next goes: raid BiS had and in all, the gear's worth, and a
// cell with the upgrade
const standingRow = (name, have, of, share, extra = {}) => ({ member: { name }, raidBis: { have, of }, bis: { share }, ...extra });

test('who a contested drop goes to: fewest raid BiS, then the biggest upgrade; a loss is last', () => {
  const up = (row, upgrade) => ({ row, cell: { upgrade } });
  const list = [
    up(standingRow('Much', 3, 9, 0.7), 0.05),
    up(standingRow('Loss', 0, 9, 0.7), -0.027),
    up(standingRow('Small', 1, 10, 0.7), 0.005),
    up(standingRow('Healer', 1, 6, 0.5, { healer: true }), null),
    up(standingRow('Big', 1, 10, 0.9), 0.05),
    up(standingRow('None', 0, 9, 0.9), 0.001),
    // Reads the same as Big's (+5,0 %), so the gear furthest from BiS decides
    up(standingRow('Worse', 1, 10, 0.8), 0.0498),
  ];
  assert.deepEqual(list.sort(byNeed).map((x) => x.row.member.name), ['None', 'Worse', 'Big', 'Small', 'Healer', 'Much', 'Loss']);
});

test('left behind: fewer raid BiS than usual, or the usual number and gear in the lowest quarter', () => {
  const rows = [
    standingRow('Zero', 0, 9, 0.95), standingRow('Poor', 1, 9, 0.6), standingRow('A', 1, 9, 0.8), standingRow('B', 1, 9, 0.81),
    standingRow('C', 1, 9, 0.82), standingRow('D', 2, 9, 0.83), standingRow('Lots', 3, 9, 0.55), standingRow('E', 2, 9, 0.84),
    // Healers by their count only; no raid BiS on the list: not in it
    standingRow('Healer', 1, 6, 0.3, { healer: true }), standingRow('NoList', 0, 0, null),
  ];
  const team = standing({ rows });
  assert.deepEqual([...team.behind].map((r) => r.member.name), ['Zero', 'Poor']);
  assert.equal(team.have, 1);
  // Missed the last raid, or more than one in five: not on it. One in five, and back since: on it
  const zeroAfter = (there, of, missedLast = null) => { rows[0].raids = { there, of, missedLast }; return [...standing({ rows }).behind].includes(rows[0]); };
  assert.deepEqual([zeroAfter(4, 4), zeroAfter(3, 4), zeroAfter(4, 5), zeroAfter(4, 5, NOW), zeroAfter(3, 5), zeroAfter(8, 10)], [true, false, true, false, false, true]);
  // Everyone alike, or no one to compare with: no one is behind
  assert.equal(standing({ rows: [standingRow('A', 0, 9, 0.8), standingRow('B', 0, 9, 0.8)] }).behind.size, 0);
  assert.equal(standing({ rows: [] }).behind.size, 0);
});

test('attendance: having missed the last raid takes the head start of a low count, and no more', () => {
  const nights = [1, 2, 3].map((d) => ({ at: `2026-10-0${d}T18:00:00.000Z`, who: ['There', 'Big', 'Small', 'Lots', ...(d < 3 ? ['Away', 'AwayLots'] : [])] }));
  const rows = [standingRow('Away', 0, 9, 0.7), standingRow('There', 0, 9, 0.8), standingRow('Big', 1, 9, 0.8), standingRow('Small', 1, 9, 0.8), standingRow('AwayLots', 3, 9, 0.8), standingRow('Lots', 3, 9, 0.8)];
  const gives = { Away: 0.01, There: 0.001, Big: 0.05, Small: 0.005, AwayLots: 0.03, Lots: 0.02 };
  const order = () => rows.map((row) => ({ row, cell: { upgrade: gives[row.member.name] } })).sort(byNeed).map((x) => x.row.member.name);
  addAttendance({ rows }, nights);
  assert.deepEqual(rows.slice(0, 2).map((r) => r.raids), [{ there: 2, of: 3, missedLast: Date.parse(nights[2].at) }, { there: 3, of: 3, missedLast: null }]);
  // Away's 0 counts as the usual 1, so the upgrade decides; AwayLots, over the usual, stays put
  assert.deepEqual(order(), ['There', 'Big', 'Away', 'Small', 'AwayLots', 'Lots']);
  // No logs: what they have
  addAttendance({ rows });
  assert.equal(rows[0].raids, null);
  assert.deepEqual(order(), ['Away', 'There', 'Big', 'Small', 'AwayLots', 'Lots']);
});

test('armour type: a heavier piece nearly as good puts its wearer a little further back, no more', () => {
  const up = (name, upgrade, gap = null, have = 1) => ({ row: standingRow(name, have, 9, 0.8), cell: { upgrade, heavier: gap == null ? null : { item: 1, gap } } });
  const list = [up('PlateNear', 0.007, 0.004), up('Leather', 0.003), up('PlateFar', 0.006, 0.015), up('PlateBig', 0.05, 0.01), up('LeatherMore', 0.05, null, 2)];
  assert.deepEqual(list.sort(byNeed).map((x) => x.row.member.name), ['PlateBig', 'PlateFar', 'Leather', 'PlateNear', 'LeatherMore']);
});

test('the heavier piece: the best one for the slot they can wear that is out, against the lighter BiS', () => {
  // Two paladins after the same leather head: plate 300 is a little worse, 301 isn't out, 302 is
  // lighter still, 303 for another class
  const head = (str, armor, extra = {}) => item({ stats: { 0: str }, armor, ...extra });
  const data = { ...loot, gamePhase: 1, items: { ...loot.items, 290: head(20, 2), 300: head(19, 4), 301: head(30, 4, { phase: 2 }), 302: head(30, 1), 303: head(30, 4, { classes: [1] }), 310: head(1, 4), 311: item({ type: 5, stats: { 0: 100 }, armor: 4 }) },
    specs: { ...loot.specs, 'retribution_paladin': { weights: { stats: { 0: 1 }, mainHandDps: 1, offHandDps: 0, rangedDps: 0 }, sets: { p1: { phase: 1, variant: 'p1', items: set({ 0: 290, 4: 311 }) } } } } };
  const paladin = (id, name) => ({ ...mage(id, name, [{ slot: 'HEAD', id: 310 }, { slot: 'CHEST', id: 311 }]), classId: 2, spec: { name: 'Retribution' } });
  const { rows } = lootTable({ loot: data, members: [paladin(1, 'Ana'), paladin(2, 'Ben')], seen: null, phase: 1, config, now: NOW });
  if (!rows[0].set) assert.fail('no list for the test paladins');
  const { heavier, ownArmor } = rows[0].cells[0];
  assert.equal(ownArmor, false);
  assert.equal(heavier.item, 300);
  assert.ok(Math.abs(heavier.gap - 1 / 101) < 1e-9);
});

test("a tier piece, or one of a set with no bonus we can value, has no upgrade %", () => {
  const data = {
    ...loot, source: { repo: 'wowsims/forever' }, zones: { 16597: 'Hyjal Summit' }, bosses: {}, sets: { 2: {}, 3: { 2: { 0: 5 } } },
    items: {
      7: item({ type: 2, stats: { 0: 5 }, set: { id: 2 }, sources: [{ kind: 'drop', zone: 16597, boss: 1 }] }), 8: item({ type: 8, stats: { 0: 5 }, set: { id: 3 }, sources: [{ kind: 'drop', zone: 16597, boss: 1 }] }),
      1: item({ type: 5, stats: { 0: 50 }, sources: [{ kind: 'crafted' }] }), 2: item({ type: 1, stats: { 0: 10 }, sources: [{ kind: 'crafted' }] }),
      5: item({ type: 5, ilvl: 72, stats: { 0: 40 }, classes: [7], set: { id: 1 }, sources: [] }),
      6: item({ type: 1, stats: { 0: 20 }, sources: [{ kind: 'drop', zone: 16597, boss: 1 }] }),
    },
    specs: { 'specs/shaman/enhancement': { weights: { stats: { 0: 1 }, mainHandDps: 1, offHandDps: 0, rangedDps: 0 }, sets: { bis: { phase: 1, variant: 'bis', items: set({ 0: 6, 1: 7, 4: 5, 7: 8 }) } } } },
  };
  const ana = { ...mage(1, 'Ana', [{ slot: 'CHEST', id: 1 }, { slot: 'HEAD', id: 2 }]), classId: 7, spec: { name: 'Enhancement' } };
  const { cells } = lootTable({ loot: data, members: [ana], seen: null, phase: 1, config: { ...config, raidZones: [{ name: 'Hyjal Summit' }] }, now: NOW }).rows[0];
  assert.equal(cells[4].item, 5);
  assert.equal(cells[4].upgrade, null);
  assert.equal(cells[1].upgrade, null);
  // No set, or one whose bonus we can value: as before
  assert.ok(cells[0].upgrade > 0);
  assert.ok(cells[7].upgrade > 0);
});

test("a caster's staff counts its bigger enchant and its proc against main and off hand", () => {
  const weapon = (o) => item({ type: 13, sources: [], ...o });
  const data = { ...loot, sets: {}, items: { 1: weapon({ hand: 1, stats: { 5: 94 } }), 2: weapon({ hand: 3, stats: { 5: 29 } }), 3: weapon({ hand: 4, stats: { 5: 120 } }), 4: weapon({ hand: 4, stats: { 5: 110 } }) } };
  const weights = { stats: { 5: 1 } };
  const cast = { two: 65, one: 62, procs: { 3: 12 } };
  assert.ok(upgrade(data, weights, { 14: 1, 15: 2 }, 14, 3) < 0);
  assert.equal(upgrade(data, { ...weights, cast }, { 14: 1, 15: 2 }, 14, 3), 12 / 123);
  // Staff for staff: the same enchant on both, so only the proc
  assert.equal(upgrade(data, { ...weights, cast }, { 14: 4 }, 14, 3), 22 / 110);
  assert.equal(specWeights({ weights: { stats: {} } }, { cast }, 'Arcane').cast, cast);
});

test('attendance is mentioned only past one raid in five missed', () => {
  assert.equal(missedMany({ raids: null }), false);
  assert.equal(missedMany({ raids: { there: 4, of: 5 } }), false);
  assert.equal(missedMany({ raids: { there: 3, of: 4 } }), true);
  assert.equal(missedMany({ raids: { there: 3, of: 5 } }), true);
});

test('when a raider last got raid BiS: how many that reset, and how many resets ago', () => {
  const reset = Date.UTC(2026, 11, 30, 4);
  const data = { source: { repo: 'x' }, items: {} };
  const row = (key, got) => ({ key, member: { name: key }, got, cells: Object.keys(got).map((id) => ({ item: Number(id), has: true })) });
  const at = (day, hour = 20) => Date.UTC(2026, 11, day, hour);
  const last = lastBis({ reset, rows: [row('now', { 1: at(30), 2: at(27) }), row('two', { 1: at(27), 2: at(28), 3: at(20) }), row('old', { 1: at(17) }), row('edge', { 1: at(23, 4) }), row('none', {}), row('unknown', { 1: null })] }, data);
  assert.deepEqual(Object.fromEntries(last), { now: { count: 1, ago: 0 }, two: { count: 2, ago: 1 }, old: { count: 1, ago: 2 }, edge: { count: 1, ago: 1 } });
});

test('a BiS item is measured in full BiS gear, against what they wear in its slot', () => {
  const it = (type, o) => item({ type, sources: [], ...o });
  const data = { ...loot, sets: { 9: { 2: { 0: 20 } } }, items: {
    1: it(1, { stats: { 0: 100 } }), 2: it(8, { stats: { 0: 20, 17: 10 } }), 3: it(8, { stats: { 0: 22 } }), 4: it(8, { stats: { 0: 15, 17: 30 } }),
    5: it(11, { stats: { 0: 10 } }), 6: it(11, { stats: { 0: 30 } }), 7: it(11, { stats: { 0: 5 } }),
    8: it(3, { stats: { 0: 10 }, set: { id: 9 } }), 9: it(5, { stats: { 0: 10 }, set: { id: 9 } }),
    20: it(13, { hand: 4, dps: 40, stats: { 0: 50 } }), 21: it(13, { hand: 1, stats: { 0: 20 } }), 22: it(13, { hand: 1, stats: { 0: 10 } }),
  } };
  const w = { stats: { 0: 1, 17: 1 }, mainHandDps: 0, offHandDps: 0, rangedDps: 0 };
  const bis = { 0: 1, 7: 2 };
  // The BiS belt's hit counts: 130 against 122. What they wear elsewhere doesn't matter
  assert.equal(bisUpgrade(data, w, { 7: 3 }, bis, 7), 8 / 122);
  assert.equal(bisUpgrade(data, w, { 0: 3, 7: 3 }, bis, 7), 8 / 122);
  // Hit past what BiS has gives nothing: 15 and 10 of its 30
  assert.equal(bisUpgrade(data, w, { 7: 4 }, bis, 7), 5 / 125);
  // Two rings: never the one that's BiS already, though it's the weaker
  assert.equal(bisUpgrade(data, w, { 10: 7, 11: 5 }, { 0: 1, 10: 6, 11: 7 }, 10), 20 / 115);
  // A set piece swapped out costs the bonus
  assert.equal(bisUpgrade(data, w, {}, { 0: 1, 2: 8, 4: 9 }, 2), 30 / 110);
  // A two-hander against main and off hand together, and the other way round
  assert.equal(bisUpgrade(data, w, { 14: 21, 15: 22 }, { 0: 1, 14: 20 }, 14), 20 / 130);
  assert.equal(bisUpgrade(data, w, { 14: 20 }, { 0: 1, 14: 21, 15: 22 }, 14), -20 / 150);
  assert.equal(bisUpgrade(data, w, { 14: 20 }, { 0: 1, 14: 21, 15: 22 }, 15), null);
  assert.equal(bisUpgrade(data, w, { 7: 999 }, bis, 7), null);
  assert.equal(bisUpgrade(data, null, { 7: 3 }, bis, 7), null);
});

test("a tank on an offensive list is measured by threat, not by what keeps them alive", () => {
  const weights = { stats: { 0: 1, 2: 1.15, 24: 0.9, 27: 0.08 }, mainHandDps: 1 };
  assert.deepEqual(aimWeights({ weights, set: { variant: 'bis balanced' } }), weights);
  const aim = aimWeights({ weights, set: { variant: 'bis offensive' } });
  assert.deepEqual([0, 2, 24, 27].map((s) => aim.stats[s]), [1, 0, 0.9, 0]);
  assert.equal(aimWeights({ weights: null, set: null }), null);
});

test("every upgrade % is in dps: a folder on the team has its share of gear score", () => {
  const folders = new Set(Object.values(WOWSIMS_SPECS).flatMap((c) => Object.values(c)).map((x) => x.folder).filter((f) => f && !/heal|holy|restoration/.test(f)));
  assert.deepEqual([...folders].filter((f) => !(DPS_SHARE[f] > 0 && DPS_SHARE[f] < 1)), []);
});

test('upgrade % from the sims: what a BiS item gives is the two sets\' dps, and the weights only until they are simmed', async () => {
  const rogue = { ...mage(1, 'Ana', [{ slot: 'HEAD', id: 401 }, { slot: 'NECK', id: 402 }]), classId: 4, spec: { name: 'Subtlety' } };
  const head = (n) => item({ stats: { 1: n } });
  const data = { ...loot, items: { ...loot.items, 400: head(20), 401: head(10), 402: head(5) },
    specs: { ...loot.specs, 'specs/rogue/dps': { weights: { stats: { 1: 1 }, mainHandDps: 1, offHandDps: 0, rangedDps: 0 }, sets: { hemo: { phase: 1, variant: 'hemo', items: set({ 0: 400, 1: 402 }) } } } },
    source: { ...loot.source, repo: 'wowsims/forever' } };
  const table = (sims) => lootTable({ loot: { ...data, sims }, members: [rogue], seen: null, phase: 1, config, now: NOW });
  const cell = (t) => t.rows[0].cells[0];
  const plain = table(null);
  const runs = simRuns(plain, data);
  const key = (gear) => simKey('hemo', gear);
  const [full, now] = [{ 0: 400, 1: 402 }, { 0: 401, 1: 402 }];
  assert.ok(runs.some((r) => r.key === key(full)) && runs.some((r) => r.key === key(now)));
  assert.equal(new Set(runs.map((r) => r.key)).size, runs.length);
  assert.equal(cell(table({ dps: { [key(full)]: 1030, [key(now)]: 1000 } })).upgrade.toFixed(6), '0.030000');
  // One of the two missing: as before
  assert.equal(cell(table({ dps: { [key(full)]: 1030 } })).upgrade, cell(plain).upgrade);
  // The request: the gear with its enchants, a caster's weapon enchant by the weapon
  const setup = { enchants: [1, ...Array(16).fill(0)], request: { raid: { parties: [{ players: [{ name: 'x' }] }] } } };
  const worn = (req) => req.raid.parties[0].players[0].equipment.items;
  const items = { 400: {}, 500: { hand: 4 }, 501: { hand: 2 }, 502: { type: 14 } };
  assert.deepEqual(worn(simRequest(setup, { setup: 'hemo', gear: full }, items)).slice(0, 3), [{ id: 400, enchant: 1 }, { id: 402 }, {}]);
  assert.deepEqual(worn(simRequest(setup, { setup: 'arcane', gear: { 14: 500 } }, items)).slice(14, 16), [{ id: 500, enchant: 7662 }, {}]);
  assert.deepEqual(worn(simRequest(setup, { setup: 'arcane', gear: { 14: 501, 15: 502 } }, items)).slice(14, 16), [{ id: 501, enchant: 8217 }, { id: 502, enchant: 7661 }]);
});

test('the sims: only new sets are run, unused ones go, and a failure keeps what was there', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'simtest-'));
  const file = path.join(dir, 'sims.json');
  try {
    await fs.writeFile(file, JSON.stringify({ version: 'old', dps: { gone: 5 } }));
    assert.equal(await runSims({ rows: [] }, loot, file, { cli: 'no-such-program' }), 0);
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')).dps, {});
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
