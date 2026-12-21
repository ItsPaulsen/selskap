// Tests for the officer stats: the item level average, best gear and the tile rules.
// Run: node --test (no packages needed)

import { test, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exactIlvl, gearMap, gearItems, bestGear, decrypt, updateOfficerData } from '../scripts/officer.mjs';
import { needsEnchant, gearSpec, roleOf, specName, inRole, officerCounts, levelling, GEAR_SLOTS } from '../site/officer-rules.mjs';

const DAY = 864e5;

// An item as the fetch has it (scripts/fetch.mjs slimItem, plus its item level)
let nextId = 1;
const item = (slot, ilvl, extra = {}) => ({
  slot, id: nextId++, name: `${slot} item`, quality: 'EPIC', icon: 'inv_misc_questionmark',
  itemClass: 4, subclass: 'Plate', enchant: 'Stats', ilvl, ...extra,
});
// A full set at one item level: every slot but the weapons, plus the weapons given
const kit = (ilvl, weapons = [item('MAIN_HAND', ilvl, { itemClass: 2, subclass: 'Sword' }), item('OFF_HAND', ilvl, { itemClass: 4, subclass: 'Shield' })]) => [
  ...GEAR_SLOTS.filter((s) => !['MAIN_HAND', 'OFF_HAND', 'RANGED'].includes(s)).map((s) => item(s, ilvl)),
  item('SHIRT', 1), item('TABARD', 20),
  ...weapons,
];
const swap = (gear, slot, replacement) => gear.filter((g) => g.slot !== slot).concat(replacement ? [replacement] : []);
const ilvlOf = (gear) => exactIlvl(gearItems(gearMap(gear)));
const twoHander = (ilvl) => item('MAIN_HAND', ilvl, { itemClass: 2, subclass: 'Staff', twoHand: true });
const bow = (ilvl) => item('RANGED', ilvl, { itemClass: 2, subclass: 'Bow', enchant: null });
const fishingPole = () => item('MAIN_HAND', 10, { itemClass: 2, subclass: 'Fishing Pole', twoHand: true, enchant: null });

describe('exactIlvl (Blizzard\'s equipped_item_level, to two decimals)', () => {
  test('16 slots, shirt and tabard left out', () => {
    assert.equal(ilvlOf(kit(80)), 80);
  });

  test('a two-hander counts for the off hand too', () => {
    assert.equal(ilvlOf(kit(80, [twoHander(96)])), (14 * 80 + 2 * 96) / 16);
  });

  test('an empty slot counts 0', () => {
    assert.equal(ilvlOf(swap(kit(80), 'HEAD')), (15 * 80) / 16);
  });

  test('a bow replaces the melee weapons when it is better, counted twice', () => {
    const hunter = [...kit(80, [twoHander(70)]), bow(90)];
    assert.equal(ilvlOf(hunter), (14 * 80 + 2 * 90) / 16);
  });

  test('a weaker bow, a wand or a relic changes nothing', () => {
    assert.equal(ilvlOf([...kit(80), bow(60)]), 80);
    assert.equal(ilvlOf([...kit(80), item('RANGED', 99, { itemClass: 2, subclass: 'Wand' })]), 80);
    assert.equal(ilvlOf([...kit(80), item('RANGED', 99, { itemClass: 4, subclass: 'Totem' })]), 80);
  });

  test('null when a counted item level is unknown, but not for one that does not count', () => {
    assert.equal(ilvlOf(swap(kit(80), 'HEAD', item('HEAD', null))), null);
    assert.equal(ilvlOf([...kit(80), item('RANGED', null, { itemClass: 4, subclass: 'Idol' })]), 80);
  });
});

describe('bestGear', () => {
  const best = (older, newer) => gearItems(bestGear(gearMap(older), gearMap(newer)));
  const at = (items, slot) => items.filter((g) => g.slot === slot).map((g) => g.ilvl);

  test('a fishing pole (or an empty slot) does not replace the real weapons', () => {
    const real = kit(80, [twoHander(96)]);
    const fishing = swap(swap(real, 'MAIN_HAND', fishingPole()), 'FINGER_1');
    assert.equal(exactIlvl(best(real, fishing)), ilvlOf(real));
  });

  test('a worse item (fire resistance gear) does not replace a better one', () => {
    const real = swap(kit(80), 'CHEST', item('CHEST', 90));
    const fireResistance = swap(kit(80), 'CHEST', item('CHEST', 62));
    assert.deepEqual(at(best(real, fireResistance), 'CHEST'), [90]);
  });

  test('a better item replaces a worse one, and the newer wins a tie', () => {
    const old = kit(80);
    const newer = swap(kit(80), 'CHEST', item('CHEST', 90));
    assert.deepEqual(at(best(old, newer), 'CHEST'), [90]);
    const sameLevel = kit(80);
    const head = (gear) => gear.find((g) => g.slot === 'HEAD').id;
    assert.equal(head(best(old, sameLevel)), head(sameLevel));
  });

  test('the newer copy of the same item wins, so enchanting it later counts', () => {
    const chest = item('CHEST', 90, { enchant: null });
    const older = swap(kit(80), 'CHEST', chest);
    const newer = swap(kit(80), 'CHEST', { ...chest, enchant: 'Stats' });
    assert.equal(best(older, newer).find((g) => g.slot === 'CHEST').needsEnchant, undefined);
    assert.equal(best(newer, older).find((g) => g.slot === 'CHEST').needsEnchant, true);
  });

  test('weapons stay one set: a two-hander and an off hand from different days never mix', () => {
    const twoHand = kit(80, [twoHander(96)]);
    const dualWield = kit(80, [item('MAIN_HAND', 85, { itemClass: 2, subclass: 'Dagger' }), item('OFF_HAND', 85, { itemClass: 2, subclass: 'Dagger' })]);
    const items = best(twoHand, dualWield);
    assert.deepEqual([at(items, 'MAIN_HAND'), at(items, 'OFF_HAND')], [[96], []]);
  });

  test('rings: the best two from either slot, and the same ring twice stays two', () => {
    const ring = (ilvl, id) => ({ ...item('FINGER_1', ilvl), id });
    const older = swap(swap(kit(80), 'FINGER_1', ring(90, 501)), 'FINGER_2', { ...ring(70, 502), slot: 'FINGER_2' });
    const newer = swap(swap(kit(80), 'FINGER_1', ring(85, 503)), 'FINGER_2', { ...ring(60, 504), slot: 'FINGER_2' });
    assert.deepEqual(best(older, newer).filter((g) => g.slot.startsWith('FINGER')).map((g) => g.ilvl), [90, 85]);
    const pair = swap(swap(kit(80), 'FINGER_1', ring(95, 505)), 'FINGER_2', { ...ring(95, 505), slot: 'FINGER_2' });
    assert.deepEqual(best(older, pair).filter((g) => g.slot.startsWith('FINGER')).map((g) => g.id), [505, 505]);
  });
});

describe('officer rules', () => {
  test('needsEnchant: enchantable slots only, and an off hand only when it is a weapon or shield', () => {
    assert.equal(needsEnchant(item('CHEST', 80, { enchant: null })), true);
    assert.equal(needsEnchant(item('NECK', 80, { enchant: null })), true);
    assert.equal(needsEnchant(item('NECK', 80, { enchant: '+5 Agility' })), false);
    assert.equal(needsEnchant(item('SHOULDER', 80, { enchant: null })), false);
    assert.equal(needsEnchant(item('OFF_HAND', 80, { enchant: null, itemClass: 4, subclass: 'Miscellaneous' })), false);
    assert.equal(needsEnchant(item('OFF_HAND', 80, { enchant: null, itemClass: 4, subclass: 'Shield' })), true);
  });

  test("needsEnchant: a shield always; a held off-hand item where WoWSims' lists enchant the off hand", () => {
    const shield = item('OFF_HAND', 80, { enchant: null, itemClass: 4, subclass: 'Shield' });
    const held = item('OFF_HAND', 80, { enchant: null, itemClass: 4, subclass: 'Miscellaneous' });
    const caster = ['HEAD', 'NECK', 'CHEST', 'WRIST', 'HANDS', 'LEGS', 'FEET', 'MAIN_HAND'];
    // A healer or elemental shaman, whose lists don't enchant the off hand
    assert.equal(needsEnchant(shield, caster), true);
    assert.equal(needsEnchant({ ...shield, enchant: 'Spirit +7' }, caster), false);
    // A mage, whose list has Enchant Off-Hand - Superior Intellect
    assert.equal(needsEnchant(held, [...caster, 'OFF_HAND']), true);
    assert.equal(needsEnchant({ ...held, enchant: '+6 Intellect and +5 Spirit' }, [...caster, 'OFF_HAND']), false);
    assert.equal(needsEnchant(held, caster), false);
  });

  test("needsEnchant: WoWSims' slots when given", () => {
    assert.equal(needsEnchant(item('SHOULDER', 80, { enchant: null }), ['SHOULDER']), true);
    assert.equal(needsEnchant(item('CHEST', 80, { enchant: null }), ['SHOULDER']), false);
    // Ranged: a hunter's bow, gun or crossbow only
    const bow = item('RANGED', 80, { enchant: null, itemClass: 2, subclass: 'Bow' });
    assert.equal(needsEnchant(bow, ['RANGED'], 3), true);
    assert.equal(needsEnchant(bow, ['RANGED'], 1), false);
    assert.equal(needsEnchant(item('RANGED', 80, { enchant: null, itemClass: 2, subclass: 'Wand' }), ['RANGED'], 3), false);
  });

  test("gearSpec: a warrior's or paladin's weapons, where they disagree with the talents", () => {
    const sword = { slot: 'MAIN_HAND', itemClass: 2, subclass: 'Sword' };
    const offSword = { slot: 'OFF_HAND', itemClass: 2, subclass: 'Sword' };
    const shield = { slot: 'OFF_HAND', itemClass: 4, subclass: 'Shield' };
    const twoHand = { slot: 'MAIN_HAND', itemClass: 2, subclass: 'Sword', twoHand: true };
    const who = (classId, name, trees, gear) => ({ classId, spec: { name, trees }, gear });
    assert.equal(gearSpec(who(1, 'Protection', 'Protection 32, Fury 15, Arms 4', [sword, offSword])), 'Fury');
    assert.equal(gearSpec(who(1, 'Protection', 'Protection 31, Arms 20', [twoHand])), 'Arms');
    assert.equal(gearSpec(who(1, 'Protection', 'Protection 31, Fury 20', [sword, shield])), null);
    assert.equal(gearSpec(who(1, 'Fury', 'Fury 31, Protection 20', [sword, shield])), 'Protection');
    assert.equal(gearSpec(who(1, 'Fury', 'Fury 33, Arms 18', [sword, offSword])), null);
    assert.equal(gearSpec(who(2, 'Protection', 'Protection 31, Retribution 20', [twoHand])), 'Retribution');
    assert.equal(gearSpec(who(2, 'Protection', 'Protection 35, Retribution 16', [sword, shield])), null);
    assert.equal(gearSpec(who(2, 'Holy', 'Holy 31', [sword, shield])), null);
    assert.equal(gearSpec(who(11, 'Guardian', 'Feral 31', [twoHand])), null);
    // config.json's roles before the gear
    assert.equal(specName({ name: 'K', ...who(1, 'Fury', 'Fury 31', [twoHand]) }, { roles: { K: 'tank' } }), 'Protection');
    assert.equal(specName(who(1, 'Protection', 'Protection 32, Fury 15', [sword, offSword])), 'Fury');
  });

  test("roles: the spec they play by config.json's roles, and whether they're in it now", () => {
    const config = { roles: { Ravi: 'healer', Klem: 'tank', Henth: 'dps' } };
    const ravi = { name: 'Ravi', classId: 2, spec: { name: 'Retribution' } };
    const klem = { name: 'Klem', classId: 1, spec: { name: 'Protection' } };
    assert.equal(roleOf(ravi, config), 'healer');
    assert.equal(specName(ravi, config), 'Holy');
    assert.equal(specName(ravi, {}), 'Retribution');
    assert.equal(inRole(ravi, config), false);
    assert.equal(inRole({ ...ravi, spec: { name: 'Holy' } }, config), true);
    assert.equal(inRole(klem, config), true);
    assert.equal(inRole({ name: 'Henth', classId: 3, spec: { name: 'Marksmanship' } }, config), true);
    assert.equal(inRole({ name: 'Nobody', classId: 3, spec: { name: 'Marksmanship' } }, config), false);
    // A healer's own healing talent group says which healing spec
    const disc = { name: 'Ravi', classId: 5, spec: { name: 'Shadow Magic' }, talents: [{ name: 'Shadow Magic' }, { name: 'Discipline' }] };
    assert.equal(specName(disc, config), 'Discipline');
    assert.equal(specName({ ...disc, talents: [{ name: 'Shadow Magic' }] }, config), 'Holy');
    // A spec named in roles: its tree's role, played whatever the talents say
    const amao = { name: 'Amao', classId: 1, spec: { name: 'Protection' } };
    const fury = { roles: { Amao: 'Fury' } };
    assert.equal(roleOf(amao, fury), 'dps');
    assert.equal(specName(amao, fury), 'Fury');
    assert.equal(inRole(amao, fury), false);
    assert.equal(inRole({ ...amao, spec: { name: 'Arms' } }, fury), true);
  });

  const config = { maxLevel: 60, gearMinLevel: 60 };
  const now = Date.now();
  const raider = (name, extra = {}) => ({ name, slug: name, level: 60, rank: 2, gear: kit(80), ...extra });

  test('the tiles: missing enchants (not the inactive or levelling) and Gear-score', () => {
    const members = [raider('a'), raider('b'), raider('gone'), raider('low', { level: 50 }), raider('alt', { rank: 4 })];
    const chest = [{ slot: 'CHEST' }];
    const stats = {
      a: { lastLogin: now, unenchanted: chest, score: 0.8 },
      b: { lastLogin: now, unenchanted: [], score: 0.9 },
      gone: { lastLogin: now - 20 * DAY, unenchanted: chest },
      low: { lastLogin: now, unenchanted: chest },
      alt: { lastLogin: now, unenchanted: chest, score: 0.5 },
    };
    assert.deepEqual(officerCounts(members, (m) => stats[m.slug], config, now), { enchants: 1, score: 2 });
  });

  test('levelling: until a raid (raidSize) of the raid team is at max level', () => {
    const cfg = { ...config, gearMinLevel: 1, raidSize: 3 };
    const team = [raider('a'), raider('b'), raider('c', { level: 59 }), raider('alt', { rank: 4 })];
    assert.equal(levelling(team, cfg), true);
    assert.equal(levelling([...team, raider('d')], cfg), false);
  });

});

describe('updateOfficerData, hour by hour', () => {
  const password = 'test-only';
  const config = { maxLevel: 60, gearMinLevel: 60 };
  const start = Date.parse('2026-10-01T12:00:00Z');

  async function run(dir, at, gear, cfg = config) {
    mock.timers.enable({ apis: ['Date'], now: at });
    try {
      await updateOfficerData([{ name: 'Hunter', slug: 'hunter', level: 60, rank: 2, ilvl: null, gear }], { hunter: start - 8 * DAY }, pathToFileURL(dir + path.sep), cfg);
    } finally {
      mock.timers.reset();
    }
    const box = JSON.parse(await fs.readFile(path.join(dir, 'officer.enc.json'), 'utf8'));
    return (await decrypt(password, box)).stats.hunter;
  }

  test('the enchant list is what they wear now, not a better item worn earlier', async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'officer-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    process.env.OFFICER_PASSWORD = password;
    t.after(() => delete process.env.OFFICER_PASSWORD);
    const real = [...kit(80, [twoHander(90)]), bow(95)];

    // Yesterday a higher, unenchanted head; today a lower one with an enchant: nothing missing
    await run(dir, start - DAY, swap(real, 'HEAD', item('HEAD', 90, { enchant: null })));
    const now = await run(dir, start, real);
    assert.deepEqual(now.unenchanted, []);

    const chest = item('CHEST', 96, { enchant: null });
    const upgraded = await run(dir, start + 3600e3, swap(real, 'CHEST', chest));
    assert.deepEqual(upgraded.unenchanted.map((g) => [g.slot, g.name]), [['CHEST', 'CHEST item']]);
  });
});

test('role gear: kept for a raider out of role or in a PvP set', async () => {
  const { outOfRoleGear } = await import('../site/officer-rules.mjs');
  const saved = { at: '2026-12-19T10:00:00.000Z', gear: [] };
  const dps = { name: 'A', classId: 1, spec: { name: 'Fury' }, roleGear: saved };
  // In PvE gear, no role: what they wear counts
  assert.equal(outOfRoleGear(dps, {}), null);
  // In a PvP set (the fetch's pvpGear): the gear from before it
  assert.equal(outOfRoleGear({ ...dps, pvpGear: true }, {}), saved);
  // In role, but in PvP gear: still the gear from before it
  assert.equal(outOfRoleGear({ ...dps, pvpGear: true }, { roles: { A: 'Fury' } }), saved);
});

test('inRole: a pinned melee spec in a ranged one is out of role (its gear kept); same side stays in', async () => {
  const { inRole } = await import('../site/officer-rules.mjs');
  const config = { roles: { Henth: 'Survival', Tore: 'Fury' } };
  assert.equal(inRole({ name: 'Henth', spec: { name: 'Beast Mastery' } }, config), false);
  assert.equal(inRole({ name: 'Henth', spec: { name: 'Survival' } }, config), true);
  assert.equal(inRole({ name: 'Tore', spec: { name: 'Arms' } }, config), true);
});
