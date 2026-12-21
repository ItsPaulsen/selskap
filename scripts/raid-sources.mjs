// Where raid items drop, from the Lewt addon's data (its Data/Instances.lua and Data/Loot.lua,
// built from the WoW Forever client's encounter tables and AtlasLoot Forever's loot tables,
// GPL-2.0), for items whose WoWSims and Wowhead sources say no raid: a chest's name (Del'lynar's
// Effects) or nothing at all (The Uncertain Circle; user, 2026-12-21).
//
// The addon's repository is private, so its raids are copied here as scripts/data/raid-sources.json
// (item ID → [raid, boss]): run `node scripts/raid-sources.mjs <path to lewt>` after updating it.
// The fetch fills those items' sources from the file (addRaidSources).

import fs from 'node:fs/promises';

const FILE = new URL('data/raid-sources.json', import.meta.url);

// The raids in Instances.lua: data ID → { name, bosses: [names] } (raid = true only)
export function parseInstances(lua) {
  const out = {};
  for (const m of lua.matchAll(/\[(\d+)\] = \{\s*name = "([^"]+)",([\s\S]*?)\n {4}\},/g)) {
    if (!/raid = true/.test(m[3])) continue;
    const bosses = [...m[3].matchAll(/\{ name = "([^"]+)"/g)].map((b) => b[1]);
    out[m[1]] = { name: m[2], bosses };
  }
  return out;
}

// Loot.lua: data ID → [[item IDs] per boss, in Instances.lua's order]
export function parseLoot(lua) {
  const out = {};
  for (const m of lua.matchAll(/\[(\d+)\] = \{ --[^\n]*\n([\s\S]*?)\n {4}\},/g)) {
    out[m[1]] = [...m[2].matchAll(/\{ ([\d, ]+) \}/g)].map((b) => b[1].split(/,\s*/).map(Number));
  }
  return out;
}

// item ID → [raid name, boss name], the first boss listing it
export function raidSources(instancesLua, lootLua) {
  const raids = parseInstances(instancesLua);
  const loot = parseLoot(lootLua);
  const out = {};
  for (const [id, raid] of Object.entries(raids)) {
    (loot[id] || []).forEach((items, i) => {
      for (const item of items) out[item] ??= [raid.name, raid.bosses[i] || null];
    });
  }
  return out;
}

// The raid's name as loot.json's zones have it ("The Barrow Deeps" and "Barrow Deeps" alike)
const zoneKey = (name) => name.toLowerCase().replace(/^the /, '');

// Fills loot's sources (in place) for items the file knows whose sources name no raid: a drop
// with no zone takes the raid and boss, an item with no sources gets the drop. A source with a
// raid is left as it is. Returns whether anything changed
export async function addRaidSources(loot, file = FILE) {
  let map;
  try { map = JSON.parse(await fs.readFile(file, 'utf8')); } catch { return false; }
  const zones = new Map(Object.entries(loot.zones || {}).map(([id, name]) => [zoneKey(name), Number(id)]));
  const bosses = new Map(Object.entries(loot.bosses || {}).map(([id, name]) => [name, Number(id)]));
  let changed = false;
  for (const [id, [raid, boss]] of Object.entries(map)) {
    const it = loot.items[id];
    const zone = zones.get(zoneKey(raid));
    if (!it || !zone || it.sources?.some((s) => s.zone)) continue;
    const drop = { kind: 'drop', zone, boss: bosses.get(boss) ?? null, ...(boss && !bosses.has(boss) && { name: boss }) };
    it.sources = [drop, ...(it.sources || []).filter((s) => s.kind !== 'drop')];
    changed = true;
  }
  return changed;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  if (!dir) {
    console.log('Usage: node scripts/raid-sources.mjs <path to the lewt repository>');
    process.exit(1);
  }
  const read = (f) => fs.readFile(`${dir}/Data/${f}`, 'utf8');
  const map = raidSources(await read('Instances.lua'), await read('Loot.lua'));
  await fs.writeFile(FILE, `${JSON.stringify(map)}\n`);
  console.log(`${Object.keys(map).length} raid items written to scripts/data/raid-sources.json`);
}
