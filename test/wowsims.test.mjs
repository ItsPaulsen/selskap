// Tests for reading WoWSims (scripts/wowsims.mjs) and picking a raider's BiS (loot-specs.mjs).
// Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEnum, parseWeights, slimSources, slimItem, buildLoot, classIds, simlGear, specWeightsTs, parseCurrentPhase, fillFromWowhead, factionTwins, parseWowheadSources, fillSourcesFromWowhead, parsePresetWeights, parseGearGroups, enchantName, enchantGives, defaultsGear } from '../scripts/wowsims.mjs';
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
  // Forever's: pre-raid sets are phase 0, sets without a phase are placed by buildLoot
  assert.deepEqual(parseSetName('prebis_turret'), { phase: 0, variant: 'turret' });
  assert.deepEqual(parseSetName('preraidFrost'), { phase: 0, variant: 'frost' });
  assert.deepEqual(parseSetName('pre_raid'), { phase: 0, variant: '' });
  assert.deepEqual(parseSetName('default'), { phase: null, variant: '' });
  assert.deepEqual(parseSetName('aff_wrack'), { phase: null, variant: 'aff wrack' });
  assert.equal(parseSetName('holy_shock_item_swap'), null);
});

test("the game's current phase from WoWSims' constants, and an item's later phase kept", () => {
  assert.equal(parseCurrentPhase('export enum Phase {\n\tPhase1 = 1,\n}\n\nexport const CURRENT_PHASE = Phase.Phase2;'), 2);
  assert.equal(parseCurrentPhase(''), null);
  assert.equal(slimItem({ name: 'x', stats: [], phase: 2 }).phase, 2);
  assert.equal(slimItem({ name: 'x', stats: [], phase: 1 }).phase, undefined);
});

test("what WoWSims lacks from Wowhead: icons, and BoE for items without a source; asked once", async () => {
  const loot = { source: { repo: 'r' }, items: { 1: { name: 'a', sources: [{ kind: 'quest' }] }, 2: { name: 'b', sources: [{ kind: 'quest' }] }, 3: { name: 'c', icon: 'own' }, 4: { name: 'd', icon: 'own', sources: [{ kind: 'quest' }] } } };
  const previous = { source: { repo: 'r' }, items: { 1: { icon: 'kept' } }, looked: [] };
  const asked = [];
  const get = async (url) => {
    const id = /item\/(\d+)/.exec(url)[1];
    asked.push(id);
    if (id === '2') return { ok: true, json: async () => ({ icon: 'inv_2', tooltip: 'Binds when picked up' }) };
    if (id === '3') return { ok: true, json: async () => ({ icon: 'inv_3', tooltip: '<br>Binds when equipped<br>' }) };
    return { ok: false, status: 404 };
  };
  assert.equal(await fillFromWowhead(loot, previous, 'forever', get), 2);
  // 1 kept its icon from last time; 2 got one; 3 (no source) is BoE and keeps WoWSims' icon; 4 needed nothing
  assert.deepEqual(asked, ['2', '3']);
  assert.deepEqual(Object.values(loot.items).map((i) => [i.icon, Boolean(i.boe)]), [['kept', false], ['inv_2', false], ['own', true], ['own', false]]);
  assert.deepEqual(loot.looked, [2, 3]);
  asked.length = 0;
  assert.equal(await fillFromWowhead(loot, loot, 'forever', get), 0);
  assert.deepEqual(asked, []);
});

test("faction gear: marked, or named for a side with a twin on the other; generic names aren't", () => {
  const trinket = (id, name, extra = {}) => ({ id, name, type: 12, quality: 3, scalingOptions: { 0: { ilvl: 60, stats: { 25: 24 } } }, ...extra });
  const out = factionTwins([
    trinket(1, 'Stormpike Insignia Rank 6'),
    trinket(2, 'Frostwolf Insignia Rank 6'),
    trinket(3, 'Frostwolf Battle Standard', { scalingOptions: { 0: { ilvl: 58 } } }), // a Horde name, no twin: everyone's
    { id: 4, name: "Commander's Armor", type: 5, quality: 2, scalingOptions: { 0: { ilvl: 50 } } },
    trinket(5, 'Silver Banner', { factionRestriction: 1, scalingOptions: { 0: { ilvl: 61 } } }),
  ]);
  assert.deepEqual(out, { 1: { faction: 1, twin: 2 }, 2: { faction: 2, twin: 1 }, 5: { faction: 1, twin: null } });
});

test("sources WoWSims lacks, from Wowhead's item data; asked once, kept after", async () => {
  // Eagle's Head Signet, as Wowhead's XML has it (its <json> is keys without the braces)
  const xml = '<wowhead><item id="260217"><json><![CDATA["classs":4,"id":260217,"source":[4],"sourcemore":[{"c":16554,"c2":2,"n":"Blackmaw Reclamation","t":5,"ti":92065}]]]></json></item></wowhead>';
  assert.deepEqual(parseWowheadSources(xml), [{ kind: 'quest', name: 'Blackmaw Reclamation' }]);
  assert.deepEqual(parseWowheadSources(xml.replace('<![CDATA[', '').replace(']]></json>', '</json>')), [{ kind: 'quest', name: 'Blackmaw Reclamation' }]);
  assert.deepEqual(parseWowheadSources('<json>"id":1</json>'), []);
  assert.equal(parseWowheadSources('blocked'), null);
  const loot = { source: { repo: 'r' }, items: { 1: { name: 'ring' }, 2: { name: 'sword' }, 3: { name: 'cape', sources: [{ kind: 'crafted' }] } } };
  const asked = [];
  const get = async (url) => {
    const id = /item=(\d+)/.exec(url)[1];
    asked.push(id);
    return { ok: true, text: async () => (id === '1' ? xml : '<json>"id":2</json>') };
  };
  assert.equal(await fillSourcesFromWowhead(loot, null, 'forever', get), 2);
  assert.deepEqual(asked, ['1', '2']);
  assert.deepEqual(loot.items[1].sources, [{ kind: 'quest', name: 'Blackmaw Reclamation' }]);
  assert.deepEqual(loot.sourced, [1, 2]);
  // A rebuilt file (no sources from WoWSims) gets them back without asking
  const rebuilt = { source: { repo: 'r' }, items: { 1: { name: 'ring' }, 2: { name: 'sword' } } };
  asked.length = 0;
  assert.equal(await fillSourcesFromWowhead(rebuilt, loot, 'forever', get), 0);
  assert.deepEqual([asked, rebuilt.items[1].sources[0].name], [[], 'Blackmaw Reclamation']);
  // One Wowhead had no source for is asked again days later (new items get theirs late)
  assert.equal(await fillSourcesFromWowhead(rebuilt, rebuilt, 'forever', get, Date.now() + 4 * 864e5), 1);
  assert.deepEqual(asked, ['2']);
  // Wowhead refusing: stop, the rest wait
  const refused = { source: { repo: 'r' }, items: { 5: { name: 'x' } } };
  assert.equal(await fillSourcesFromWowhead(refused, null, 'forever', async () => ({ ok: false, status: 403 })), 0);
  assert.deepEqual(refused.sourced, []);
});

test("a spec's weight presets by label, for each playstyle", () => {
  const ts = `export const WeaveEpWeights = PresetUtils.makePresetEpWeights(
	'Weave',
	Stats.fromMap({ [Stat.StatAgility]: 1, [Stat.StatStrength]: 0.22 }),
);
export const TurretEpWeights = PresetUtils.makePresetEpWeights('Turret', Stats.fromMap({ [Stat.StatAgility]: 1 }));
export const DefaultEpWeights = PresetUtils.makePresetEpWeights('Bear', DefaultEp);`;
  const presets = parsePresetWeights(ts, STATS);
  assert.deepEqual(Object.keys(presets), ['weave', 'turret']);
  assert.deepEqual(presets.weave.stats, { 1: 1, 0: 0.22 });
  assert.deepEqual(presets.turret.stats, { 1: 1 });
  assert.deepEqual(parsePresetWeights(null, STATS), {});
});

test('a .gear.siml set: items by WoWSims name into slot order, enchants by effect id', () => {
  const slots = { ItemSlotHead: 0, ItemSlotNeck: 1, ItemSlotMainHand: 14, ItemSlotRanged: 16 };
  const text = 'siml 1\n\nhead       lionheart_helm + arcanum_of_rapidity\nmain_hand  arcanite_reaper\nranged     no_such_item\n';
  const { items, unknown } = simlGear(text, slots, { lionheart_helm: 12640, arcanite_reaper: 12784 });
  assert.equal(items.length, 17);
  assert.deepEqual([items[0], items[1], items[14], items[16]], [{ id: 12640 }, {}, { id: 12784 }, {}]);
  assert.deepEqual(unknown, ['no_such_item']);
  // With names.json's enchants, the one after the + comes along as its effect id
  const named = simlGear(text, slots, { lionheart_helm: 12640, arcanite_reaper: 12784 }, { arcanum_of_rapidity: { effectId: 2543 } });
  assert.deepEqual(named.items[0], { id: 12640, enchant: 2543 });
  assert.deepEqual(named.items[14], { id: 12784 });
});

test('enchantName and enchantGives: the name without "Enchant Slot - ", the stats as Blizzard words them', () => {
  const stats = { StatStrength: 0, StatAgility: 1, StatAttackPower: 2 };
  assert.equal(enchantName({ name: 'Enchant Weapon - Crusader' }), 'Crusader');
  assert.equal(enchantGives({ stats: [0, 0, 0] }, stats), null);
  assert.equal(enchantGives({ stats: [0, 8, 0] }, stats), 'Agility +8');
  assert.equal(enchantGives({ stats: [7, 0, 24] }, stats), 'Strength +7 and Attack Power +24');
  assert.equal(enchantGives({ stats: [], weaponDamage: 7 }, stats), 'Weapon Damage +7');
  const more = { StatStrength: 0, StatAgility: 1, StatStamina: 2, StatIntellect: 3, StatSpirit: 4, StatSpellDamage: 5, StatHealingPower: 6, StatBonusArmor: 7 };
  assert.equal(enchantGives({ stats: [4, 4, 4, 4, 4] }, more), 'All Stats +4');
  assert.equal(enchantGives({ stats: [0, 0, 0, 0, 0, 6, 6, 40] }, more), 'Healing and Spell Damage +6 and Armor +40');
  assert.equal(enchantGives({ stats: [0, 0, 0, 0, 0, 20] }, more), 'Spell Damage +20');
  assert.equal(enchantGives({ stats: [0, 9] }, more), 'Agility +9');
  const pseudo = { PseudoStatMeleeHitPercent: 0, PseudoStatMeleeHastePercent: 1, PseudoStatRangedHastePercent: 2, PseudoStatSpellHastePercent: 3, PseudoStatRangedCritPercent: 4 };
  assert.equal(enchantGives({ stats: [], pseudoStats: [0, 1, 1, 0, 0] }, more, pseudo), 'Attack Speed +1%');
  assert.equal(enchantGives({ stats: [], pseudoStats: [0, 1, 1, 1, 0] }, more, pseudo), 'Haste +1%');
  assert.equal(enchantGives({ stats: [], pseudoStats: [0, 0, 0, 0, 2] }, more, pseudo), 'Ranged Crit +2%');
  assert.equal(enchantGives({ stats: [0, 8], pseudoStats: [1, 0, 0, 0, 0] }, more, pseudo), 'Agility +8 and Hit +1%');
});

test("a newer repo's weights: spec.ts names a preset, followed through aliases and imports", async () => {
  const files = {
    'ui/specs/druid/bear/spec.ts': 'defaults: {\n\t\tepWeights: Presets.DefaultEp,\n',
    'ui/specs/druid/bear/presets.ts': "import { BearEp } from '../feral_ep';\nexport const DefaultEp = BearEp;\n",
    'ui/specs/druid/feral_ep.ts': 'export const BearEp = Stats.fromMap({ [Stat.StatStrength]: 0.5 });\n',
    'ui/specs/mage/dps/spec.ts': 'defaults: {\n\t\tepWeights: new Stats(),\n',
  };
  const read = async (p) => (p in files ? files[p] : Promise.reject(new Error('none')));
  assert.deepEqual(parseWeights(await specWeightsTs(read, 'specs/druid/bear'), STATS).stats, { 0: 0.5 });
  assert.equal(await specWeightsTs(read, 'specs/mage/dps'), null);
});

test("Forever's item shape: stats, item level and weapon damage under scalingOptions[0]", () => {
  const axe = slimItem({ id: 1, name: 'Axe', icon: 'a', type: 13, quality: 4, reqLvl: 60, weaponType: 1, handType: 4, weaponSpeed: 2, scalingOptions: { 0: { ilvl: 63, stats: { 0: 12 }, weaponDamageMin: 90, weaponDamageMax: 110 } } });
  assert.deepEqual(axe, { name: 'Axe', icon: 'a', type: 13, quality: 4, ilvl: 63, stats: { 0: 12 }, hand: 4, weapon: 1, dps: 50 });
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
  // Dungeon pre-BiS: level 53, and a trinket with no level requirement but a high item level
  const dungeon = { id: 14, name: 'Devilsaur Gauntlets', icon: 'd', type: 7, quality: 3, ilvl: 58, reqLvl: 53, stats: [] };
  const breadth = { id: 15, name: "Blackhand's Breadth", icon: 'b', type: 12, quality: 3, ilvl: 63, stats: [] };
  const items = [{ id: 10 }, {}, {}, {}, {}, {}, {}, {}, {}, {}, { id: 13 }];
  const loot = buildLoot({
    repo: 'wowsims/test',
    sha: 'abc',
    maxLevel: 60,
    proto: PROTO,
    db: { items: [head, green, low, bisGreen, dungeon, breadth], zones: [{ id: 9, name: 'Molten Core' }, { id: 1, name: 'Elsewhere' }], npcs: [{ id: 7, name: 'Ragnaros' }] },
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
  // Rare and up from level 50 (or, without a level, item level 55) on, plus anything in a BiS list
  assert.deepEqual(Object.keys(loot.items).map(Number).sort(), [10, 13, 14, 15]);
  assert.deepEqual(loot.zones, { 9: 'Molten Core' });
  assert.deepEqual(loot.bosses, { 7: 'Ragnaros' });
});

test('sets without a phase are the spec\'s current ones; .gear.siml sets read with names.json', () => {
  const hat = { id: 10, name: 'Hat', icon: 'h', type: 1, quality: 4, ilvl: 70, requiresLevel: 60, stats: [] };
  const loot = buildLoot({
    repo: 'wowsims/test', sha: 'abc', maxLevel: 60, proto: PROTO, db: { items: [hat] },
    names: { items: { hat: 10 } },
    folders: {
      rogue: { simTs: null, sets: { sinister: { items: [{ id: 10 }] }, prebis: { items: [{ id: 10 }] } } },
      warrior: { simTs: null, sets: { p2_arms: { items: [{ id: 10 }] }, default: 'siml 1\nhead hat\n' } },
    },
  });
  assert.deepEqual(loot.phases, [0, 1, 2]);
  assert.equal(loot.specs.rogue.sets.sinister.phase, 1);
  assert.equal(loot.specs.rogue.sets.prebis.phase, 0);
  assert.equal(loot.specs.warrior.sets.default.phase, 2);
  assert.equal(loot.specs.warrior.sets.default.items[0], 10);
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
  // Pre-raid without a pre-raid list: the spec's earliest
  assert.equal(pickSet(sets, 0, { prefer: ['frost'] }).file, 'p4_frost');
  assert.equal(pickSet({ ...sets, prebis: { phase: 0, variant: '', items: [] } }, 0).file, 'prebis');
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
  assert.equal(wowsimsSpec('wowsims/other', { classId: 8, spec: { name: 'Fire' } }), null);
  assert.ok(WOWSIMS_SPECS['wowsims/sod']);
});

test("Forever's table: the raid team's specs, and none for what WoWSims doesn't sim yet", () => {
  const spec = (classId, name) => wowsimsSpec('wowsims/forever', { classId, spec: { name } });
  assert.deepEqual(spec(3, 'Marksmanship'), { folder: 'specs/hunter/dps', prefer: ['turret'], only: ['turret'] });
  // A hunter's playstyle: only its own sets, whatever is picked
  const hunter = { prebis_turret: { phase: 0, variant: 'turret', items: [] }, prebis_melee: { phase: 0, variant: 'melee', items: [] } };
  assert.equal(pickSet(hunter, 0, { ...spec(3, 'Marksmanship'), variant: 'melee' }).file, 'prebis_turret');
  assert.equal(pickSet(hunter, 0, spec(3, 'Survival')).file, 'prebis_melee');
  assert.equal(spec(11, 'Guardian').folder, 'specs/druid/feralbear');
  assert.equal(spec(4, 'Combat').folder, 'specs/rogue/dps');
  assert.equal(spec(7, 'Enhancement').folder, 'specs/shaman/enhancement');
  assert.equal(spec(7, 'Elemental Combat').folder, 'specs/shaman/elemental');
  // Forever's tree name and the plain one both, as the API or config.json's roles say it
  assert.equal(spec(5, 'Shadow Magic').folder, 'specs/priest/dps');
  assert.equal(spec(5, 'Shadow').folder, 'specs/priest/dps');
  // Gear planners only: the WoWSims link, no BiS
  assert.equal(spec(11, 'Restoration').folder, 'specs/druid/restoration');
  assert.equal(spec(1, 'Gladiator'), null);
});

test('defaultsGear: a spec without gear sets takes its default build\'s gear, by preset label', async () => {
  const files = {
    'builds/default.build.json': JSON.stringify({ player: { equipment: { items: [{ id: 1, enchant: 2 }, {}, { id: 3 }] } } }),
    'defaults.siml': 'siml 1\nspec dps_priest\n\ngear:\n  head       spellweavers_turban + arcanum_of_focus\n  neck       nacreous_shell_necklace\n\nconsumables:\n  flask flask_of_supreme_power\n',
  };
  const read = async (p) => { if (!(p in files)) throw new Error(p); return files[p]; };
  const enh = `import DefaultBuildJson from './builds/default.build.json';
export const DefaultGear = PresetUtils.makePresetGear('Default', DefaultBuildJson.player.equipment);`;
  assert.deepEqual(await defaultsGear(enh, read), { default: { items: [{ id: 1, enchant: 2 }, {}, { id: 3 }] } });
  // The siml's gear: block only, unindented as a .gear.siml; "Pre-BiS" is the pre-raid's name
  const balance = `import DefaultsJson from './defaults.siml';
export const DefaultGear = PresetUtils.makePresetGear('Pre-BiS', DefaultsJson.player.equipment);`;
  const sets = await defaultsGear(balance, read);
  assert.deepEqual(Object.keys(sets), ['pre_bis']);
  assert.equal(sets.pre_bis, 'head       spellweavers_turban + arcanum_of_focus\nneck       nacreous_shell_necklace\n');
  assert.equal(parseSetName('pre_bis').phase, 0);
  // Gear sets' presets aren't builds: nothing
  assert.deepEqual(await defaultsGear(`import G from './gear_sets/p1.gear.json';
export const P1 = PresetUtils.makePresetGear('P1', G);`, read), {});
});

test("WoWSims' class numbers become Blizzard's", () => {
  assert.deepEqual(classIds(PROTO), { 1: 11, 2: 3, 3: 8, 4: 2, 5: 5, 6: 4, 7: 7, 8: 9, 9: 1 });
  assert.deepEqual(slimItem({ name: 'x', classAllowlist: [3, 9], stats: [] }, classIds(PROTO)).classes, [8, 1]);
});

test('parseGearGroups reads the playstyle each gear set is filed under', () => {
  const ts = `
import PreRaidArcaneGearJson from './gear_sets/preraid.gear.json';
import PreRaidFireGearJson from './gear_sets/preraidFire.gear.json';
import PreBiSFuryGearJson from './gear_sets/prebis_fury.gear.json';
import SinisterGear from './gear_sets/sinister.gear.json';
const FURY_PRESET_OPTIONS = { group: 'Fury', phase: Phase.Phase1 };
export const PreRaidArcaneGear = PresetUtils.makePresetGear('Preraid', PreRaidArcaneGearJson, { group: 'Arcane', phase: Phase.Phase1 });
export const PreRaidFireGear = PresetUtils.makePresetGear('Preraid', PreRaidFireGearJson, {
	group: 'Fire',
});
export const PreBiSFuryGear = PresetUtils.makePresetGear('Pre-BiS', PreBiSFuryGearJson, FURY_PRESET_OPTIONS);
export const SINISTER_GEAR = PresetUtils.makePresetGear('Slow Main Hand', SinisterGear);`;
  assert.deepEqual(parseGearGroups(ts), { preraid: 'arcane', preraidFire: 'fire', prebis_fury: 'fury' });
  assert.deepEqual(parseGearGroups(null), {});
});

test('pickSet goes by the group as well as the file name', () => {
  const sets = {
    preraid: { phase: 0, variant: '', group: 'arcane', items: [] },
    preraidFire: { phase: 0, variant: 'fire', group: 'fire', items: [] },
    preraidFrost: { phase: 0, variant: 'frost', group: 'frost', items: [] },
    blank0: { phase: 0, variant: '', items: [] },
  };
  assert.equal(pickSet(sets, 0, { prefer: ['arcane'] }).file, 'preraid');
  assert.equal(pickSet(sets, 0, { only: ['arcane'] }).file, 'preraid');
  assert.equal(pickSet(sets, 0, { prefer: ['frost'] }).file, 'preraidFrost');
});
