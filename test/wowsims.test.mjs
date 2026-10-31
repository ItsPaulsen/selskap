// Tests for reading WoWSims (scripts/wowsims.mjs) and picking a raider's BiS (loot-specs.mjs).
// Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEnum, parseWeights, slimSources, slimItem, buildLoot, classIds } from '../scripts/wowsims.mjs';
import { parseSetName, pickSet, wowsimsSpec, WOWSIMS_SPECS } from '../site/loot-specs.mjs';

const PROTO = `
enum Stat {
	StatStrength = 0;
	StatAgility = 1;
	StatIntellect = 2;
	StatSpellPower = 3;
	// DO NOT add new stats here
}
enum Class {
	ClassUnknown = 0; ClassDruid = 1; ClassHunter = 2; ClassMage = 3; ClassPaladin = 4;
	ClassPriest = 5; ClassRogue = 6; ClassShaman = 7; ClassWarlock = 8; ClassWarrior = 9;
}
enum ItemSlot {
	ItemSlotHead = 0; ItemSlotNeck = 1; ItemSlotShoulder = 2; ItemSlotBack = 3; ItemSlotChest = 4;
	ItemSlotWrist = 5; ItemSlotHands = 6; ItemSlotWaist = 7; ItemSlotLegs = 8; ItemSlotFeet = 9;
	ItemSlotFinger1 = 10; ItemSlotFinger2 = 11; ItemSlotTrinket1 = 12; ItemSlotTrinket2 = 13;
	ItemSlotMainHand = 14; // can be 1h or 2h
	ItemSlotOffHand = 15;
	ItemSlotRanged = 16;
}`;
const STATS = { StatStrength: 0, StatAgility: 1, StatIntellect: 2, StatSpellPower: 3 };

test('an enum from the proto file, comments and all', () => {
  assert.deepEqual(parseEnum(PROTO, 'Stat'), STATS);
  assert.equal(Object.keys(parseEnum(PROTO, 'ItemSlot')).length, 17);
  assert.throws(() => parseEnum(PROTO, 'Nope'));
});

test('stat weights from sim.ts, with weapon DPS', () => {
  const sim = `
		gear: Presets.DefaultBuild.gear!.gear,
		epWeights: Stats.fromMap(
			{
				[Stat.StatStrength]: 2.51,
				[Stat.StatAgility]: 1_000,
			},
			{
				[PseudoStat.PseudoStatMainHandDps]: 11.92,
				[PseudoStat.PseudoStatOffHandDps]: 4.69,
				[PseudoStat.PseudoStatMeleeSpeedMultiplier]: 26.51,
			},
		),
		other: Stats.fromMap({ [Stat.StatIntellect]: 99 }),`;
  assert.deepEqual(parseWeights(sim, STATS), {
    stats: { 0: 2.51, 1: 1000 },
    mainHandDps: 11.92,
    offHandDps: 4.69,
    rangedDps: 0,
  });
  assert.equal(parseWeights('no weights here', STATS), null);
  // A stat we don't know means the enum and the sim disagree: better to fail loudly
  assert.throws(() => parseWeights('epWeights: Stats.fromMap({ [Stat.StatNew]: 1 })', STATS));
});

test('gear set names: phase and kind, in every naming WoWSims uses', () => {
  assert.deepEqual(parseSetName('p5_fire'), { phase: 5, variant: 'fire' });
  assert.deepEqual(parseSetName('phase_4_2h'), { phase: 4, variant: '2h' });
  assert.deepEqual(parseSetName('phase1'), { phase: 1, variant: '' });
  assert.deepEqual(parseSetName('p4prot'), { phase: 4, variant: 'prot' });
  assert.deepEqual(parseSetName('p4-exodin-6pcT1'), { phase: 4, variant: 'exodin 6pcT1' });
  assert.deepEqual(parseSetName('p1.affi.tank'), { phase: 1, variant: 'affi tank' });
  assert.deepEqual(parseSetName('p6/destruction'), { phase: 6, variant: 'destruction' });
  assert.deepEqual(parseSetName('p2/fire.imp'), { phase: 2, variant: 'fire imp' });
  assert.equal(parseSetName('blank'), null);
});

test('sources lose the same boss on another difficulty', () => {
  assert.deepEqual(
    slimSources([
      { drop: { npcId: 11583, zoneId: 2677 } },
      { drop: { difficulty: 1, npcId: 11583, zoneId: 2677 } },
      { soldBy: { zoneId: 2677 } },
      { crafted: { profession: 8, spellId: 2160 } },
      { crafted: { profession: 8, spellId: 2160 } },
      { somethingNew: {} },
    ]),
    [{ kind: 'drop', zone: 2677, boss: 11583 }, { kind: 'vendor', zone: 2677, npc: null }, { kind: 'crafted' }],
  );
});

test('an item keeps nonzero stats and a weapon its DPS', () => {
  const sword = slimItem({ id: 1, name: 'Sword', icon: 'x', type: 13, quality: 4, ilvl: 70, stats: [0, 5, 0, 0], weaponType: 9, handType: 2, weaponDamageMin: 100, weaponDamageMax: 160, weaponSpeed: 2.6 });
  assert.deepEqual(sword, { name: 'Sword', icon: 'x', type: 13, quality: 4, ilvl: 70, stats: { 1: 5 }, hand: 2, weapon: 9, dps: 50 });
});

test('loot data: BiS lists, pickable items and only the names in use', () => {
  const head = { id: 10, name: 'Hat', icon: 'h', type: 1, quality: 4, ilvl: 70, requiresLevel: 60, stats: [0, 0, 3, 0], sources: [{ drop: { npcId: 7, zoneId: 9 } }] };
  const green = { id: 11, name: 'Green Hat', icon: 'g', type: 1, quality: 2, ilvl: 60, requiresLevel: 60, stats: [] };
  const low = { id: 12, name: 'Low Hat', icon: 'l', type: 1, quality: 4, ilvl: 40, requiresLevel: 40, stats: [] };
  const bisGreen = { id: 13, name: 'BiS Green Ring', icon: 'r', type: 11, quality: 2, ilvl: 60, requiresLevel: 60, stats: [] };
  const items = [{ id: 10 }, {}, {}, {}, {}, {}, {}, {}, {}, {}, { id: 13 }];
  const loot = buildLoot({
    repo: 'wowsims/test',
    sha: 'abc',
    maxLevel: 60,
    proto: PROTO,
    db: { items: [head, green, low, bisGreen], zones: [{ id: 9, name: 'Molten Core' }, { id: 1, name: 'Elsewhere' }], npcs: [{ id: 7, name: 'Ragnaros' }] },
    folders: {
      mage: { simTs: 'epWeights: Stats.fromMap({ [Stat.StatIntellect]: 0.5 })', sets: { p1_fire: { items }, blank: { items: [] } } },
      healer: { simTs: null, sets: { blank: { items: [] } } },
    },
  });
  assert.equal(loot.slots.length, 17);
  assert.equal(loot.slots[16], 'Ranged');
  assert.deepEqual(loot.phases, [1]);
  // A folder with only "blank" isn't a spec with BiS
  assert.deepEqual(Object.keys(loot.specs), ['mage']);
  assert.deepEqual(loot.specs.mage.sets.p1_fire, { phase: 1, variant: 'fire', items: [10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 13, 0, 0, 0, 0, 0, 0] });
  assert.deepEqual(loot.specs.mage.weights.stats, { 2: 0.5 });
  // Rare and up at max level, plus anything in a BiS list
  assert.deepEqual(Object.keys(loot.items).map(Number).sort(), [10, 13]);
  assert.deepEqual(loot.zones, { 9: 'Molten Core' });
  assert.deepEqual(loot.bosses, { 7: 'Ragnaros' });
});

test("a spec's set: latest phase up to the one asked for, then the officer's pick, then prefer", () => {
  const sets = {
    p4_fire: { phase: 4, variant: 'fire', items: [] },
    p4_frost: { phase: 4, variant: 'frost', items: [] },
    p5_arcane: { phase: 5, variant: 'arcane', items: [] },
    p5_fire: { phase: 5, variant: 'fire', items: [] },
    p5_frost: { phase: 5, variant: 'frost', items: [] },
  };
  assert.equal(pickSet(sets, 5, { prefer: ['frost'] }).file, 'p5_frost');
  // WoWSims has nothing newer: the spec keeps its last BiS
  assert.equal(pickSet(sets, 8, { prefer: ['frost'] }).file, 'p5_frost');
  assert.equal(pickSet(sets, 4, { prefer: ['arcane'] }).file, 'p4_fire');
  assert.equal(pickSet(sets, 5, { prefer: ['frost'], variant: 'arcane' }).file, 'p5_arcane');
  // The officer's pick doesn't exist in that phase: back to prefer
  assert.equal(pickSet(sets, 4, { prefer: ['frost'], variant: 'arcane' }).file, 'p4_frost');
  // Whole words only: "frost ffb" is frost, "frostfire" is not
  assert.equal(pickSet({ p3_frostfire: { phase: 3, variant: 'frostfire' }, p3_frost_ffb: { phase: 3, variant: 'frost ffb' } }, 3, { prefer: ['frost'] }).file, 'p3_frost_ffb');
  assert.equal(pickSet(sets, 3), null);
  assert.equal(pickSet(undefined, 3), null);
});

test('every spec the fetch can give has a WoWSims spec in SoD', () => {
  const trees = {
    1: ['Arms', 'Fury', 'Protection'],
    2: ['Holy', 'Protection', 'Retribution'],
    3: ['Beast Mastery', 'Marksmanship', 'Survival'],
    4: ['Assassination', 'Combat', 'Subtlety'],
    5: ['Discipline', 'Holy', 'Shadow'],
    7: ['Elemental', 'Enhancement', 'Restoration'],
    8: ['Arcane', 'Fire', 'Frost'],
    9: ['Affliction', 'Demonology', 'Destruction'],
    11: ['Balance', 'Feral', 'Guardian', 'Restoration'],
  };
  for (const [classId, names] of Object.entries(trees)) {
    for (const name of names) assert.ok(wowsimsSpec('wowsims/sod', { classId: Number(classId), spec: { name } }), `${classId} ${name}`);
  }
  assert.equal(wowsimsSpec('wowsims/sod', { classId: 8, spec: null }), null);
  assert.equal(wowsimsSpec('wowsims/forever', { classId: 8, spec: { name: 'Fire' } }), null);
  assert.ok(WOWSIMS_SPECS['wowsims/sod']);
});

test("WoWSims' class numbers become Blizzard's", () => {
  assert.deepEqual(classIds(PROTO), { 1: 11, 2: 3, 3: 8, 4: 2, 5: 5, 6: 4, 7: 7, 8: 9, 9: 1 });
  assert.deepEqual(slimItem({ name: 'x', classAllowlist: [3, 9], stats: [] }, classIds(PROTO)).classes, [8, 1]);
});
