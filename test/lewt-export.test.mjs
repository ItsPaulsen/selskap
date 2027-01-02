import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { bisCsv } from '../site/lewt-export.mjs';
import { specTable } from '../site/loot-rules.mjs';
import { WOWSIMS_SPECS, ITEM_GROUPS, RAID_TOKEN_QUESTS } from '../site/loot-specs.mjs';

const repo = 'wowsims/forever';
const chest = (classId) => ({ name: `Chest ${classId}`, type: 5, quality: 4, ilvl: 70, set: { id: 1, name: 'Set' }, classes: [classId], sources: [] });
const items = {
  10: { name: 'Example Blade, Reforged' }, 11: { name: 'The "Best" Ring' }, 12: { name: 'Own Cloak' }, 13: { name: 'Mythic Cloak' }, 14: { name: 'Head Reward' },
  20: chest(2), 21: chest(4), 22: { ...chest(2), type: 9, name: 'Legs 2' },
  279025: { name: 'Corrupted Chestguard of the Sentinel' }, // 279038, the legs' token, isn't known here
};
const loot = { source: { repo }, items };
const row = (name, classId, ...cells) => ({ member: { name, classId }, cells: cells.map(([item, extra]) => ({ item, has: false, ...extra })) });
const none = { rows: [] };
const lines = (rows) => bisCsv({ rows }, none, loot).csv.split('\n');

test('Master Lewt: the header, then a row per raider per item, quoted where needed', () => {
  assert.deepEqual(lines([row('Henth Eh', 3, [10], [11])]), [
    'ItemId,Item,Name,Class,Type,Spec',
    '10,"Example Blade, Reforged",Henth Eh,Hunter,BiS,',
    '11,"The ""Best"" Ring",Henth Eh,Hunter,BiS,',
  ]);
});

test('Master Lewt: what they have and empty slots are out, their own items in, special letters kept', () => {
  assert.deepEqual(lines([row('Lønne Sirup', 11, [10, { has: true }], [null], [12, { own: true }]), row('Theßigcheese Eternal', 7, [12])]).slice(1), [
    '12,Own Cloak,Lønne Sirup,Druid,BiS,',
    '12,Own Cloak,Theßigcheese Eternal,Shaman,BiS,',
  ]);
});

test('Master Lewt: a tier piece is its token; a token without a known item is left out and named', () => {
  const out = bisCsv({ rows: [row('Ravi Åli', 2, [20], [22]), row('Fezeles Il', 4, [21])] }, none, loot);
  assert.deepEqual(out.csv.split('\n').slice(1), [
    '279025,Corrupted Chestguard of the Sentinel,Ravi Åli,Paladin,BiS,',
    '279025,Corrupted Chestguard of the Sentinel,Fezeles Il,Rogue,BiS,',
  ]);
  assert.deepEqual(out.missing, ['Legs 2']);
});

test('Master Lewt: no duplicates, every version of an item, and quest tokens named as missing', () => {
  // A game of its own: the groups are indexed once per game
  const game = 'test/game';
  ITEM_GROUPS[game] = [{ name: 'Cloak', items: [12, 13] }];
  RAID_TOKEN_QUESTS[game] = [{ items: [14] }];
  const out = bisCsv({ rows: [row('Ana', 8, [11], [11], [12], [14])] }, none, { ...loot, source: { repo: game } });
  assert.deepEqual(out.csv.split('\n').slice(1).map((l) => l.split(',')[0]), ['11', '12', '13']);
  assert.deepEqual(out.missing, ['Head Reward']);
});

test("Master Lewt: a spec's list is one row, without a name, each ID once", () => {
  const specs = { rows: [{ ...row('5 Shadow', 5, [12], [11], [11]), member: { name: '5 Shadow', classId: 5, spec: { name: 'Shadow' } } }] };
  assert.deepEqual(bisCsv({ rows: [row('Ludine Skaar', 5, [12])] }, specs, loot).csv.split('\n').slice(1), [
    '12,Own Cloak,Ludine Skaar,Priest,BiS,',
    '12 11,,,Priest,BiS,Shadow',
  ]);
});

test('Master Lewt: a raider with nothing left, or only items without an ID, is still named', () => {
  assert.deepEqual(lines([row('Done Raider', 3, [10, { has: true }], [null]), row('Ravi Åli', 2, [22])]).slice(1), [
    ',,Done Raider,Hunter,BiS,',
    ',,Ravi Åli,Paladin,BiS,',
  ]);
});

test("Master Lewt: every spec of every class has a list, its own (frost, hemo, shadow brand, bear and cat)", async () => {
  const json = async (f) => JSON.parse(await fs.readFile(new URL(`../site/${f}`, import.meta.url), 'utf8'));
  const [data, config] = await Promise.all([json('data/loot.json'), json('config.json')]);
  const { rows } = specTable({ loot: data, phase: data.phases.at(-1), config: { ...config, faction: 'Horde' } });
  const names = Object.values(WOWSIMS_SPECS[data.source.repo]).flatMap((c) => Object.values(c).filter((s) => !s.alias));
  assert.equal(rows.length, names.length);
  assert.equal(rows.length, 28); // three a class, and the druid's bear
  for (const r of rows) assert.ok(r.cells.filter((c) => c.item && !c.has).length >= 13, r.member.name);
  const file = (name) => rows.find((r) => r.member.name === name).set.file;
  assert.match(file('8 Frost'), /frost/i);
  assert.match(file('4 Subtlety'), /hemo/);
  assert.match(file('9 Demonology'), /shadow/);
  assert.notDeepEqual(rows.find((r) => r.member.name === '11 Feral').set.items, rows.find((r) => r.member.name === '11 Guardian').set.items);
});

test("Master Lewt: the version the button links to is the zip that's there, and the only one", async () => {
  const js = await fs.readFile(new URL('../site/loot.js', import.meta.url), 'utf8');
  const version = /const LEWT_VERSION = '([\d.]+)'/.exec(js)[1];
  const files = (await fs.readdir(new URL('../site/downloads/', import.meta.url))).filter((f) => f.endsWith('.zip'));
  assert.deepEqual(files, [`MasterLewt-${version}.zip`]);
});
