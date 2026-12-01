// Tests for the officer stats: the item level average, best gear, levels and the tile rules.
// Run: node --test (no packages needed)

import { test, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exactIlvl, gearMap, gearItems, bestGear, upgrades, decrypt, updateOfficerData } from '../scripts/officer.mjs';
import { needsEnchant, gearSpec, roleOf, specName, inRole, officerCounts, officerLists, teamMedian, teamLevels, levelling, xpAt, GEAR_SLOTS } from '../site/officer-rules.mjs';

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

describe('upgrades', () => {
  test('a new item with a higher item level is one; a lower one or a swap between slots is not', () => {
    const map = (pairs) => Object.fromEntries(pairs);
    assert.equal(upgrades(map([['CHEST', [2, 90]]]), map([['CHEST', [1, 80]]])).length, 1);
    assert.equal(upgrades(map([['CHEST', [2, 70]]]), map([['CHEST', [1, 80]]])).length, 0);
    assert.equal(upgrades(map([['FINGER_1', [2, 80]], ['FINGER_2', [1, 90]]]), map([['FINGER_1', [1, 90]], ['FINGER_2', [2, 80]]])).length, 0);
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

  const config = { maxLevel: 60, gearMinLevel: 60, behindIlvl: 3 };
  const now = Date.now();
  const raider = (name, extra = {}) => ({ name, slug: name, level: 60, rank: 2, gear: kit(80), ...extra });

  test('teamMedian leaves out the inactive and anyone below max level', () => {
    const members = [raider('a'), raider('b'), raider('c'), raider('gone'), raider('low', { level: 40 })];
    const stats = { a: { ilvlExact: 80 }, b: { ilvlExact: 82 }, c: { ilvlExact: 90 }, gone: { ilvlExact: 10, lastLogin: now - 30 * DAY }, low: { ilvlExact: 5 } };
    assert.equal(teamMedian(members, (m) => stats[m.slug], config, now), 82);
  });

  test('the tiles: behind, missing enchants and inactive', () => {
    const members = [raider('a'), raider('b'), raider('c'), raider('slacker'), raider('unlucky'), raider('gone'), raider('alt', { rank: 4 })];
    const stats = {
      a: { ilvlExact: 90, upgrades7: 0, lastLogin: now },
      b: { ilvlExact: 90, upgrades7: 1, lastLogin: now },
      c: { ilvlExact: 90, upgrades7: 1, lastLogin: now, unenchanted: [{ slot: 'CHEST' }] },
      // Behind and not upgrading: counted
      slacker: { ilvlExact: 80, upgrades7: 0, lastLogin: now },
      // Behind but upgrading: fine
      unlucky: { ilvlExact: 80, upgrades7: 2, lastLogin: now },
      gone: { ilvlExact: 50, upgrades7: 0, lastLogin: now - 20 * DAY },
      alt: { ilvlExact: 10, upgrades7: 0, lastLogin: now - 90 * DAY },
    };
    assert.deepEqual(officerCounts(members, (m) => stats[m.slug], config, now), { behind: 1, enchants: 1, levelling: 0, stale: 1, score: 0 });
  });

  test('levelling: until a raid (raidSize) of the raid team is at max level', () => {
    const cfg = { ...config, gearMinLevel: 1, raidSize: 3 };
    const team = [raider('a'), raider('b'), raider('c', { level: 59 }), raider('alt', { rank: 4 })];
    assert.equal(levelling(team, cfg), true);
    assert.equal(levelling([...team, raider('d')], cfg), false);
  });

  test('xpAt: Classic\'s XP to reach a level', () => {
    assert.deepEqual([xpAt(1), xpAt(2), xpAt(10), xpAt(60)], [0, 400, 27600, 4084700]);
  });

  test('the levelling tile: well below the team in XP and gaining less than the others', () => {
    const cfg = { ...config, gearMinLevel: 1, behindXp: 0.6 };
    const members = [
      raider('max'), raider('a', { level: 40 }), raider('b', { level: 40 }), raider('c', { level: 38 }),
      raider('slacker', { level: 30 }), raider('catching', { level: 30 }), raider('close', { level: 34 }),
      raider('gone', { level: 10 }),
    ];
    const stats = {
      max: { lastLogin: now },
      a: { levels7: 6, lastLogin: now },
      b: { levels7: 5, lastLogin: now },
      c: { levels7: 4, lastLogin: now },
      // Under 60% of the median's XP (38: 30 is about 50%) and gaining less: counted
      slacker: { levels7: 2, lastLogin: now },
      // As far behind, but gaining more XP than the team: catching up
      catching: { levels7: 9, lastLogin: now },
      // Slow, but about 75% of the median's XP
      close: { levels7: 0, lastLogin: now },
      gone: { levels7: 0, lastLogin: now - 20 * DAY },
    };
    const statOf = (m) => stats[m.slug];
    const levels = teamLevels(members, statOf, cfg, now);
    assert.deepEqual([levels.median, levels.xp], [38, xpAt(38)]);
    assert.deepEqual(officerLists(members, statOf, cfg, now).levelling.map((m) => m.name), ['slacker']);
  });

  test('the levelling tile: a few who play day and night move nothing', () => {
    const cfg = { ...config, gearMinLevel: 1, behindXp: 0.6 };
    const members = [];
    const stats = {};
    const add = (name, level, levels7) => {
      members.push(raider(name, { level }));
      stats[name] = { levels7, lastLogin: now };
    };
    for (let i = 0; i < 20; i++) add(`mid${i}`, 30 + (i % 7), 4 + (i % 3));
    for (let i = 0; i < 5; i++) add(`slack${i}`, 18 + i, 1);
    const behind = () => officerLists(members, (m) => stats[m.slug], cfg, now).levelling.map((m) => m.name);
    const before = behind();
    assert.deepEqual(before, ['slack0', 'slack1', 'slack2', 'slack3', 'slack4']);
    for (let i = 0; i < 3; i++) add(`nonstop${i}`, 58, 20);
    assert.deepEqual(behind(), before);
  });

  test('the levelling tile: the same number of levels counts less late than early', () => {
    const cfg = { ...config, gearMinLevel: 1, behindXp: 0.6 };
    const team = (median, low) => {
      const members = [raider('a', { level: median }), raider('b', { level: median }), raider('low', { level: low })];
      const stats = { a: { levels7: 5, lastLogin: now }, b: { levels7: 5, lastLogin: now }, low: { levels7: 1, lastLogin: now } };
      return officerCounts(members, (m) => stats[m.slug], cfg, now).levelling;
    };
    // 4 levels behind at 20 is well under 60% of the XP; 6 behind at 50 isn't
    assert.equal(team(20, 16), 1);
    assert.equal(team(50, 44), 0);
  });

  test('the levelling tile counts nobody without a week of levels to compare', () => {
    const cfg = { ...config, gearMinLevel: 1 };
    const members = [raider('a', { level: 40 }), raider('b', { level: 40 }), raider('low', { level: 20 })];
    const stats = { a: { levels7: 0, lastLogin: now }, b: { levels7: 0, lastLogin: now }, low: { levels7: 0, lastLogin: now } };
    assert.equal(officerCounts(members, (m) => stats[m.slug], cfg, now).levelling, 0);
  });
});

describe('updateOfficerData, hour by hour', () => {
  const password = 'test-only';
  const config = { maxLevel: 60, gearMinLevel: 60, behindIlvl: 3 };
  const start = Date.parse('2026-10-01T12:00:00Z');

  async function run(dir, at, gear, cfg = config, level = 60) {
    mock.timers.enable({ apis: ['Date'], now: at });
    try {
      await updateOfficerData([{ name: 'Hunter', slug: 'hunter', level, rank: 2, ilvl: null, gear }], { hunter: start - 8 * DAY }, pathToFileURL(dir + path.sep), cfg);
    } finally {
      mock.timers.reset();
    }
    const box = JSON.parse(await fs.readFile(path.join(dir, 'officer.enc.json'), 'utf8'));
    return (await decrypt(password, box)).stats.hunter;
  }

  test('fishing for an hour changes nothing; a real upgrade counts, and its missing enchant shows', async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'officer-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    process.env.OFFICER_PASSWORD = password;
    t.after(() => delete process.env.OFFICER_PASSWORD);
    const real = [...kit(80, [twoHander(90)]), bow(95)];

    const week = await run(dir, start - 8 * DAY, real);
    await run(dir, start - DAY, real);
    const before = await run(dir, start, real);
    assert.deepEqual([before.ilvlExact, before.upgrades7, before.unenchanted], [week.ilvlExact, 0, []]);

    const fishing = await run(dir, start + 3600e3, swap(swap(real, 'MAIN_HAND', fishingPole()), 'RANGED'));
    assert.deepEqual(fishing, before);

    const chest = item('CHEST', 96, { enchant: null });
    const upgraded = await run(dir, start + 2 * 3600e3, swap(real, 'CHEST', chest));
    assert.equal(upgraded.upgrades7, 1);
    assert.ok(upgraded.ilvlExact > before.ilvlExact);
    assert.deepEqual(upgraded.unenchanted.map((g) => [g.slot, g.name]), [['CHEST', 'CHEST item']]);
  });

  test('moving to another realm starts over: the old character\'s gear does not count for the new one', async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'officer-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    process.env.OFFICER_PASSWORD = password;
    t.after(() => delete process.env.OFFICER_PASSWORD);
    const era = { ...config, namespace: 'profile-classic1x-eu', realm: 'living-flame' };
    const forever = { ...config, namespace: 'profile-forever-eu', realm: 'new-realm' };

    await run(dir, start - DAY, kit(90), era);
    const fresh = await run(dir, start, kit(30), forever);
    assert.equal(fresh.ilvlExact, 30);
    // Unchanged config: the history carries on
    const later = await run(dir, start + 3600e3, kit(20), forever);
    assert.equal(later.ilvlExact, 30);
  });

  test('levels gained in the last 7 days, for those still levelling', async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'officer-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    process.env.OFFICER_PASSWORD = password;
    t.after(() => delete process.env.OFFICER_PASSWORD);
    const cfg = { ...config, gearMinLevel: 1 };

    // The first day has nothing older to compare with
    assert.equal((await run(dir, start - 9 * DAY, kit(20), cfg, 20)).levels7, 0);
    await run(dir, start - 6 * DAY, kit(20), cfg, 24);
    await run(dir, start - 6 * DAY + 3600e3, kit(20), cfg, 25);
    await run(dir, start - DAY, kit(30), cfg, 31);
    // Against the oldest day in the last 7 (the day's highest level, 25), not the 20 before them
    assert.equal((await run(dir, start, kit(30), cfg, 33)).levels7, 8);
    // At max level, nothing more to gain: not kept
    assert.equal((await run(dir, start + 3600e3, kit(30), cfg, 60)).levels7, undefined);
  });
});
