// WoWSims' BiS lists, stat weights and item data, for the loot council page. Writes
// data/loot.json (public game data, not encrypted).
//
// WoWSims (github.com/wowsims) has one repo per game, set by config.json's `wowsims`
// ("wowsims/sod"). From it we read:
//   ui/<spec>/gear_sets/**.gear.json BiS per phase: 17 items in slot order (ItemSlot below)
//   ui/<spec>/gear_sets/**.gear.siml the same as text, a slot and an item name per line (newer
//                                    repos: Forever's); the names are WoWSims' own, in
//   sim/siml/names.json              items by name ("lionheart_helm": 12640)
//   ui/<spec>/sim.ts                 the spec's stat weights (epWeights), in TypeScript; newer
//   ui/specs/**/*.ts                 repos name a preset in spec.ts (specWeightsTs)
// A spec is any folder under ui/ with a gear_sets folder, at any depth: SoD has ui/mage/,
// newer repos ui/specs/mage/fire/ (that spec is "specs/mage/fire" in loot-specs.mjs).
//   ui/<spec>/builds/*.build.json    newer Forever specs without gear_sets keep their gear in
//   ui/<spec>/defaults.siml          a build (player.equipment, as a .gear.json) or the
//                                    defaults' gear: block (as a .gear.siml), the gear
//                                    "Restore defaults" loads (enhancement, shadow, balance)
//   assets/database/db.json          every item: slot, stats, sources (drop, token, craft);
//                                    newer repos keep stats, item level and weapon damage
//                                    under scalingOptions[0] and the level as reqLvl
//   proto/common.proto               which stat each index of an item's stats is
//   ui/sim/constants/other.ts        the game's current phase (CURRENT_PHASE, newer repos):
//                                    items from a later phase aren't out yet (item.phase)
//
// Runs in the hourly fetch, but only reads WoWSims again when its repo has a new commit, or
// someone wears an item it hasn't looked up (every worn item is kept, for upgrade %):
// `git ls-remote` asks for the commit, then a shallow sparse clone fetches just these files
// (git, not GitHub's API, so there's no rate limit). A failure keeps the last file.
//
// Run on its own (no API keys needed): node scripts/wowsims.mjs [--force]
// It then also says which BiS each raider in data/roster.json would get.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseSetName, pickSet, wowsimsSpec, PRE_RAID } from '../site/loot-specs.mjs';
import { isRaider } from '../site/officer-rules.mjs';
import { CLASSES } from '../site/classes.mjs';

const exec = promisify(execFile);

// Bumped when the file's shape or what it reads changes, so the next run rewrites it even
// without a new commit (17: phase presets beside gear sets, Elemental's Phase 1 BiS; 18: weapon
// procs)
const FORMAT = 18;
const SPARSE = ['/ui/**/gear_sets/', '/ui/**/builds/', '/ui/**/defaults.siml', '/ui/**/sim.ts', '/ui/specs/**/*.ts', '/assets/database/db.json', '/proto/common.proto', '/sim/siml/names.json', '/ui/sim/constants/other.ts', '/tools/database/overrides/weapon_procs.go'];
const GEAR_SLOTS = 17;
const sparseStats = (list = []) => Object.fromEntries(list.map((v, i) => [i, v]).filter(([, v]) => v));

// An enchant as the open view's popover shows it (see buildLoot's enchants): its name without
// "Enchant Bracer - ", and what it gives in Blizzard's words, as a worn enchant's line reads
// ("Strength +7 and Armor +32"; "Weapon Damage +7"), or null for a proc (Crusader)
const statWords = (name) => name.replace(/^Stat/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
export function enchantName(e) {
  return e.name.replace(/^Enchant [^-]+ - /, '');
}
// Blizzard's shorthands: the five base stats alike are "All Stats", healing and spell damage
// alike "Healing and Spell Damage", bonus armor just "Armor". Percentages come from WoWSims'
// pseudo-stats (Arcanum of Rapidity's "Attack Speed +1%", a scope's "Ranged Crit +2%"),
// those that give the same together under one name; procs (Crusader) have only the name
const ALL_STATS = ['Strength', 'Agility', 'Stamina', 'Intellect', 'Spirit'];
const PERCENTS = [
  [['MeleeHastePercent', 'RangedHastePercent', 'SpellHastePercent'], 'Haste'],
  [['MeleeHastePercent', 'RangedHastePercent'], 'Attack Speed'],
  [['MeleeHastePercent'], 'Attack Speed'],
  [['RangedHastePercent'], 'Ranged Attack Speed'],
  [['SpellHastePercent'], 'Casting Speed'],
  [['MeleeHitPercent', 'RangedHitPercent'], 'Hit'],
  [['MeleeHitPercent'], 'Hit'],
  [['RangedHitPercent'], 'Ranged Hit'],
  [['SpellHitPercent'], 'Spell Hit'],
  [['MeleeCritPercent', 'RangedCritPercent'], 'Crit'],
  [['MeleeCritPercent'], 'Crit'],
  [['RangedCritPercent'], 'Ranged Crit'],
  [['SpellCritPercent'], 'Spell Crit'],
  [['DodgePercent'], 'Dodge'],
  [['ParryPercent'], 'Parry'],
  [['BlockPercent'], 'Block'],
];
export function enchantGives(e, stats, pseudo = {}) {
  const statNames = Object.fromEntries(Object.entries(stats).map(([k, i]) => [i, statWords(k)]));
  const given = new Map((e.stats || []).map((v, i) => [statNames[i], v]).filter(([, v]) => v));
  const merge = (names, label) => {
    const v = given.get(names[0]);
    if (!v || !names.every((n) => given.get(n) === v)) return;
    const at = [...given.keys()].findIndex((n) => names.includes(n));
    const rest = [...given].filter(([n]) => !names.includes(n));
    rest.splice(at, 0, [label, v]);
    given.clear();
    rest.forEach(([n, x]) => given.set(n, x));
  };
  merge(ALL_STATS, 'All Stats');
  merge(['Healing Power', 'Spell Damage'], 'Healing and Spell Damage');
  const parts = [...given].map(([n, v]) => `${n === 'Bonus Armor' ? 'Armor' : n} +${v}`);
  if (e.weaponDamage) parts.push(`Weapon Damage +${e.weaponDamage}`);
  // Percentages, the widest name first: a set of them that all give the same is one line
  const percent = new Map(Object.entries(pseudo).map(([k, i]) => [k.replace(/^PseudoStat/, ''), e.pseudoStats?.[i] || 0]).filter(([, v]) => v));
  for (const [names, label] of PERCENTS) {
    const v = percent.get(names[0]);
    if (!v || !names.every((n) => percent.get(n) === v)) continue;
    parts.push(`${label} +${v}%`);
    names.forEach((n) => percent.delete(n));
  }
  return parts.length ? parts.join(' and ') : null;
}

// WoWSims' ItemType for each gear slot (head 1 … ranged 14), which its enchants are made for
const SLOT_ITEM_TYPES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 11, 12, 12, 13, 13, 14];
// Items people may pick as a target by hand, besides everything in a BiS list: rare and up,
// for the end of levelling and after: pre-BiS is dungeon gear from level 50 on (Devilsaur
// needs 53, Hand of Justice 53), so up to ENDGAME_LEVELS below max level (config.json's
// maxLevel). An item with no level requirement goes by its item level, ENDGAME_ILVL_BELOW
// under max level (Blackhand's Breadth: none, ilvl 63)
const MIN_QUALITY = 3;
const ENDGAME_LEVELS = 10;
const ENDGAME_ILVL_BELOW = 5;

// An enum from a .proto file, by name: { StatStrength: 0, ... }
export function parseEnum(proto, name) {
  const body = new RegExp(`enum ${name} \\{([^}]*)\\}`).exec(proto)?.[1];
  if (!body) throw new Error(`No enum ${name} in common.proto`);
  return Object.fromEntries([...body.replace(/\/\/.*$/gm, '').matchAll(/(\w+)\s*=\s*(\d+)/g)].map((m) => [m[1], Number(m[2])]));
}

// The text between the brackets that open at `start`, for reading a call's arguments
function bracketed(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '(' || text[i] === '{') depth++;
    if (text[i] === ')' || text[i] === '}') depth--;
    if (depth === 0) return text.slice(start + 1, i);
  }
  throw new Error('Unclosed bracket');
}

// A spec's stat weights from its sim.ts: `epWeights: Stats.fromMap({ [Stat.StatX]: 1.2 },
// { [PseudoStat.PseudoStatMainHandDps]: 3 })`. Returns the weights by stat index (`stat`,
// from the Stat enum) and per point of weapon DPS. Null when the file has none.
export function parseWeights(simTs, stats) {
  const at = simTs.indexOf('epWeights');
  if (at < 0) return null;
  const open = simTs.indexOf('Stats.fromMap(', at);
  if (open < 0) throw new Error('epWeights is not Stats.fromMap(...)');
  const args = bracketed(simTs, open + 'Stats.fromMap'.length);
  const num = (s) => Number(s.replace(/_/g, ''));
  const weights = { stats: {}, mainHandDps: 0, offHandDps: 0, rangedDps: 0 };
  for (const [, name, value] of args.matchAll(/\[Stat\.(\w+)\]\s*:\s*(-?[\d._]+)/g)) {
    if (!(name in stats)) throw new Error(`Unknown stat ${name}`);
    weights.stats[stats[name]] = num(value);
  }
  for (const [, name, value] of args.matchAll(/\[PseudoStat\.PseudoStat(MainHand|OffHand|Ranged)Dps\]\s*:\s*(-?[\d._]+)/g)) {
    weights[`${name[0].toLowerCase()}${name.slice(1)}Dps`] = num(value);
  }
  return weights;
}

// A .gear.siml set as a .gear.json one ({ items: [{ id }] in slot order }): rows are
// `<slot> <item> [<suffix>] [+ <enchant>]` after the "siml 1" line, slots named as WoWSims'
// ItemSlot (`main_hand` is ItemSlotMainHand); `itemIds` is names.json's items. Unknown
// names are returned in `unknown`, their slot left empty
export function simlGear(text, slots, itemIds, enchantIds = {}) {
  const index = Object.fromEntries(Object.entries(slots).map(([name, i]) => [name.replace(/^ItemSlot/, '').toLowerCase(), i]));
  const items = Array.from({ length: GEAR_SLOTS }, () => ({}));
  const unknown = [];
  for (const line of text.split('\n')) {
    const [gear, enchant] = line.replace(/\/\/.*$/, '').split('+').map((part) => part.trim());
    const [slot, name] = gear.split(/\s+/);
    const i = index[slot?.replace(/_/g, '')];
    if (i == null || !name) continue;
    if (!itemIds[name]) {
      unknown.push(name);
      continue;
    }
    // The enchant after the +, by its name in names.json ({ effectId, slots })
    const effect = enchant && enchantIds[enchant]?.effectId;
    items[i] = { id: itemIds[name], ...(effect && { enchant: effect }) };
  }
  return { items, unknown };
}

// A spec's gear presets made from a build or its defaults rather than a gear set:
// `makePresetGear('Default', DefaultBuildJson.player.equipment)`, where DefaultBuildJson is
// imported from ./builds/<name>.build.json (JSON: its player.equipment is a .gear.json's
// { items }) or ./defaults.siml (text: its gear: block, read as a .gear.siml). Returns
// { set name: JSON or siml text }, named by the preset's label ("Pre-BiS": "pre_bis")
export async function defaultsGear(presetsTs, read) {
  const text = presetsTs || '';
  const sources = Object.fromEntries([...text.matchAll(/import\s+(\w+)\s+from\s+'\.\/(builds\/[^']+\.build\.json|defaults\.siml)'/g)].map((m) => [m[1], m[2]]));
  const out = {};
  for (const [, label, source] of text.matchAll(/makePresetGear\(\s*'([^']+)'\s*,\s*(\w+)\.player\.equipment\s*[,)]/g)) {
    const file = sources[source];
    if (!file) continue;
    const name = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const content = await read(file).catch(() => null);
    if (!content) continue;
    if (file.endsWith('.json')) {
      const items = JSON.parse(content).player?.equipment?.items;
      if (items?.length) out[name] = { items };
    } else {
      // The indented lines under gear:, unindented as a .gear.siml's
      const block = /^gear:\s*\n((?:[ \t]+\S.*\n?)+)/m.exec(content)?.[1];
      if (block) out[name] = block.split('\n').map((line) => line.trim()).join('\n');
    }
  }
  return out;
}

// The game's current phase from WoWSims' constants (`CURRENT_PHASE = Phase.Phase1`), or null
// when the repo doesn't say (older ones)
export function parseCurrentPhase(ts) {
  const m = /CURRENT_PHASE\s*=\s*Phase\.Phase(\d+)/.exec(ts || '');
  return m ? Number(m[1]) : null;
}

// Faction gear: WoWSims marks few items (factionRestriction: 1 Alliance, 2 Horde), and its BiS
// lists use the Alliance version (Stormpike Insignia, Marshal's). Each side's version of a PvP
// or battleground item is the same item under another name, so an item is the faction's when
// it's marked, or when its name has the faction's word and a twin with the other's exists
// (same slot, item level, quality, stats and classes): "Commander's Armor" (a quest reward)
// and Darkspear Epaulets have none and stay for everyone. Returns { id: { faction, twin } }
const FACTION_WORDS = {
  1: /^(Premier )?(Knight-Lieutenant|Knight-Captain|Lieutenant Commander|Commander|Marshal|Field Marshal|Grand Marshal)'s |Stormpike|Silverwing|Sentinel's|Arathor|Highlander's|Alliance/,
  2: /^(Premier )?(Blood Guard|Legionnaire|Champion|Lieutenant General|General|Warlord|High Warlord)'s |Frostwolf|Warsong|Outrider's|Defiler's|Horde/,
};
export function factionTwins(dbItems) {
  const scaled = (it) => ({ ...it.scalingOptions?.[0], ...it });
  const key = (it) => {
    const s = scaled(it);
    const stats = Object.entries(s.stats || {}).filter(([, v]) => v).sort(([a], [b]) => a - b);
    return JSON.stringify([it.type, it.armorType, it.handType, it.weaponType, it.rangedWeaponType, s.ilvl, it.quality, stats, [...(it.classAllowlist || [])].sort()]);
  };
  const named = (it) => Number(Object.keys(FACTION_WORDS).find((f) => FACTION_WORDS[f].test(it.name))) || null;
  const groups = new Map();
  for (const it of dbItems) {
    const faction = it.factionRestriction || named(it);
    if (!faction) continue;
    const k = key(it);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ it, faction, marked: Boolean(it.factionRestriction) });
  }
  // The twin: the other side's item sharing the most words of the name ("Frostwolf Insignia
  // Rank 6" for "Stormpike Insignia Rank 6")
  const words = (it) => new Set(it.name.toLowerCase().split(/\W+/));
  const shared = (a, b) => [...words(a)].filter((w) => words(b).has(w)).length;
  const out = {};
  for (const group of groups.values()) {
    for (const { it, faction, marked } of group) {
      const others = group.filter((g) => g.faction !== faction).sort((a, b) => shared(it, b.it) - shared(it, a.it));
      if (marked || others.length) out[it.id] = { faction, twin: others[0]?.it.id ?? null };
    }
  }
  return out;
}

// Every weight preset in a newer repo's presets.ts, by its label: makePresetEpWeights('Turret',
// Stats.fromMap(...)) is { turret: <weights> } (parseWeights' shape). A spec's playstyle has
// its own (a ranged hunter values ranged attack power, a weaving one melee too); the page picks
// the one for theirs (loot-rules.mjs specWeights). Presets made from a name, not a
// Stats.fromMap, are left out
export function parsePresetWeights(presetsTs, stats) {
  const out = {};
  for (const m of (presetsTs || '').matchAll(/makePresetEpWeights\(\s*'([^']+)'\s*,\s*Stats\.fromMap\(/g)) {
    const weights = parseWeights(`epWeights: ${presetsTs.slice(m.index + m[0].length - 'Stats.fromMap('.length)}`, stats);
    if (weights) out[m[1].toLowerCase()] = weights;
  }
  return out;
}

// The playstyle WoWSims files each gear set under in a newer repo's presets.ts, by set name:
// `import PreRaidArcaneGearJson from './gear_sets/preraid.gear.json'` and
// makePresetGear('Preraid', PreRaidArcaneGearJson, { group: 'Arcane' }) is { preraid: 'arcane' }.
// The options may be a constant defined in the file (FURY_PRESET_OPTIONS). Picking a list goes
// by these as well as the file name (loot-specs.mjs setWords), as a file's name needn't say it
export function parseGearGroups(presetsTs) {
  const text = presetsTs || '';
  const files = Object.fromEntries([...text.matchAll(/import\s+(\w+)\s+from\s+'\.\/gear_sets\/(.+?)\.gear\.(?:json|siml)'/g)].map((m) => [m[1], m[2]]));
  const groupIn = (options) => /group:\s*'([^']+)'/.exec(options)?.[1];
  const out = {};
  for (const m of text.matchAll(/makePresetGear\(\s*'[^']*'\s*,\s*(\w+)\s*(?:,\s*(\{[^}]*\}|\w+))?/g)) {
    const [, json, options = ''] = m;
    const defined = /^\w+$/.test(options) ? new RegExp(`const ${options}\\b[^=]*=\\s*(\\{[^}]*\\})`).exec(text)?.[1] : options;
    const group = defined && groupIn(defined);
    if (files[json] && group) out[files[json]] = group.toLowerCase();
  }
  return out;
}

// The stat weights' TypeScript in a newer repo's layout, for parseWeights. spec.ts sets
// `epWeights: Presets.Name.epWeights` (or `Presets.Name`, or a Stats.fromMap(...) inline);
// presets.ts defines Name with a Stats.fromMap(...), or as another name (`DefaultEp = BearEp`),
// which may be imported from a file beside it (`import { BearEp } from '../feral_ep'`).
// `read(path)` reads a repo file, `dir` is the spec's folder under ui/. Null when the spec has
// none yet (`new Stats()`) or the trail runs out
export async function specWeightsTs(read, dir) {
  const specTs = await read(`ui/${dir}/spec.ts`).catch(() => '');
  const line = /epWeights:\s*([^,\n]+)/.exec(specTs)?.[1] || '';
  if (line.startsWith('Stats.fromMap(')) return `epWeights: ${specTs.slice(specTs.indexOf(line))}`;
  let name = /^Presets\.(\w+)/.exec(line)?.[1];
  let file = `ui/${dir}/presets.ts`;
  for (let hop = 0; name && hop < 5; hop++) {
    const text = await read(file).catch(() => '');
    const def = new RegExp(`const ${name}\\b[^=]*=\\s*`).exec(text);
    if (def) {
      const rest = text.slice(def.index + def[0].length);
      const alias = /^(\w+);/.exec(rest)?.[1];
      if (!alias) {
        const open = rest.indexOf('Stats.fromMap(');
        return open < 0 ? null : `epWeights: ${rest.slice(open)}`;
      }
      name = alias;
      continue;
    }
    // Imported: the file it comes from, beside this one
    const from = new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '(\\.[^']+)'`).exec(text)?.[1];
    if (!from) return null;
    file = path.posix.join(path.posix.dirname(file), `${from}.ts`);
  }
  return null;
}

// Where an item comes from, slimmed and without WoWSims' duplicates (the same boss on
// another difficulty): { kind: 'drop', zone, boss } | { kind: 'vendor', zone?, npc? } |
// { kind: 'rep', faction? } | { kind: 'quest', name? } | { kind: 'crafted' | 'pvp' }. A vendor or reputation for
// one side has it (side: 1 Alliance, 2 Horde). Vendors include tier tokens turned in; pvp is
// PvP rank gear (loot-rules.mjs released holds it back until the ranks open).
export function slimSources(sources = []) {
  const out = [];
  const seen = new Set();
  for (const s of sources) {
    let slim = null;
    if (s.drop) slim = { kind: 'drop', zone: s.drop.zoneId ?? null, boss: s.drop.npcId ?? null };
    else if (s.soldBy) slim = { kind: 'vendor', zone: s.soldBy.zoneId ?? null, npc: s.soldBy.npcName ?? null, ...(s.soldBy.faction && { side: s.soldBy.faction }) };
    else if (s.crafted) slim = { kind: 'crafted' };
    else if (s.quest) slim = { kind: 'quest', ...(s.quest.name && { name: s.quest.name }) };
    else if (s.rep) slim = { kind: 'rep', ...(s.rep.repFactionId && { faction: s.rep.repFactionId }), ...(s.rep.factionId && { side: s.rep.factionId }) };
    else if (s.pvp) slim = { kind: 'pvp' };
    if (!slim) continue;
    const key = JSON.stringify(slim);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(slim);
    }
  }
  return out;
}

// WoWSims numbers classes alphabetically (Druid 1 … Warrior 9); Blizzard's IDs, as the roster
// has them, by name: { 3: 8 } for Mage
export function classIds(proto) {
  const byName = Object.fromEntries(Object.entries(CLASSES).map(([id, c]) => [c.name, Number(id)]));
  return Object.fromEntries(Object.entries(parseEnum(proto, 'Class')).filter(([name]) => byName[name.replace(/^Class/, '')])
    .map(([name, n]) => [n, byName[name.replace(/^Class/, '')]]));
}

// What the page needs of an item. Stats are kept by index, nonzero only; `dps` is a
// weapon's average damage per second, for the DPS weights; `classes` Blizzard's class IDs
// (toBlizzard: classIds), for an item only some classes can use.
export function slimItem(it, toBlizzard = {}) {
  // Older repos have them on the item, newer ones (Forever's) under scalingOptions[0]
  const scaled = { ...it.scalingOptions?.[0], ...it };
  const stats = {};
  for (const [i, v] of Object.entries(scaled.stats || {})) {
    if (v) stats[i] = v;
  }
  const out = {
    name: it.name,
    icon: it.icon,
    type: it.type,
    quality: it.quality,
    ilvl: scaled.ilvl,
    stats,
  };
  if (it.armorType) out.armor = it.armorType;
  if (it.handType) out.hand = it.handType;
  if (it.weaponType) out.weapon = it.weaponType;
  if (it.rangedWeaponType) out.ranged = it.rangedWeaponType;
  if (it.weaponSpeed) out.dps = Math.round(((scaled.weaponDamageMin + scaled.weaponDamageMax) / 2 / it.weaponSpeed) * 10) / 10;
  if (it.classAllowlist?.length) out.classes = it.classAllowlist.map((c) => toBlizzard[c] ?? c);
  if (it.setId) out.set = { id: it.setId, name: it.setName };
  if (it.unique) out.unique = true;
  // The game phase it comes out in, where later than the first (newer repos)
  if (it.phase > 1) out.phase = it.phase;
  const sources = slimSources(it.sources);
  if (sources.length) out.sources = sources;
  return out;
}

// data/loot.json from the files read out of WoWSims: `folders` is { spec folder: { sets:
// { file name: gear set JSON, or a .gear.siml's text }, simTs } }; `names` is names.json (for
// .gear.siml sets); `worn` the IDs of the items the guild wears, kept whatever they are, so an
// upgrade can be measured against what's worn now
export function buildLoot({ repo, sha, date = null, folders, db, proto, names = null, gamePhase = null, maxLevel, worn = [], procs = {} }) {
  const stats = parseEnum(proto, 'Stat');
  // Percent stats (haste, hit, crit), for what an enchant gives (enchantGives)
  const pseudoStats = proto.includes('enum PseudoStat ') ? parseEnum(proto, 'PseudoStat') : {};
  const slots = parseEnum(proto, 'ItemSlot');
  if (Object.keys(slots).length !== GEAR_SLOTS) throw new Error(`Expected ${GEAR_SLOTS} gear slots, WoWSims has ${Object.keys(slots).length}`);

  const specs = {};
  const bisIds = new Set();
  // A gear set names an enchant by its effect, which several of WoWSims' enchants share (Agility
  // on a bracer, the boots and the neck): the one for the slot's kind of item, by spell id
  const enchantIds = new Set();
  // Even one slot's kind can have two: Forever's +9 bracer is a sourceless "Agility" and the
  // Stratholme "Superior Agility" (the one in the game): one with a source first
  const enchantFor = (effectId, slot) => {
    const all = effectId ? (db.enchants || []).filter((e) => e.effectId === effectId) : [];
    const fits = all.filter((e) => [e.type, ...(e.extraTypes || [])].includes(SLOT_ITEM_TYPES[slot]));
    const sourced = (list) => list.find((e) => e.sources?.length) || list[0];
    return sourced(fits) || sourced(all) || null;
  };
  for (const [folder, { sets, simTs }] of Object.entries(folders).sort(([a], [b]) => a.localeCompare(b))) {
    const parsed = {};
    const groups = parseGearGroups(folders[folder].presetsTs);
    for (const [file, set] of Object.entries(sets)) {
      const name = parseSetName(file);
      if (!name) continue;
      let json = set;
      if (typeof set === 'string') {
        if (!names?.items) throw new Error(`${folder}/${file} is a .gear.siml set, but there's no names.json`);
        const { items, unknown } = simlGear(set, slots, names.items, names.enchants);
        if (unknown.length) console.warn(`::warning::WoWSims ${folder}/${file}: unknown item names ${unknown.join(', ')}`);
        json = { items };
      }
      // An empty slot is {} (a two-hander leaves the off hand empty): 0 here
      const items = Array.from({ length: GEAR_SLOTS }, (_, i) => json.items?.[i]?.id || 0);
      if (!items.some(Boolean)) continue;
      items.forEach((id) => id && bisIds.add(id));
      // The enchant WoWSims puts on each slot (0: none), by spell id, in loot.enchants
      const enchants = Array.from({ length: GEAR_SLOTS }, (_, i) => (items[i] && enchantFor(json.items?.[i]?.enchant, i)?.spellId) || 0);
      enchants.forEach((id) => id && enchantIds.add(id));
      parsed[file] = { ...name, ...(groups[file] && { group: groups[file] }), items, ...(enchants.some(Boolean) && { enchants }) };
    }
    if (!Object.keys(parsed).length) continue;
    // A set without a phase in its name is the spec's current one: its latest numbered phase,
    // or the first raid's when it has only pre-raid sets besides
    const numbered = Object.values(parsed).map((s) => s.phase).filter((p) => p != null && p !== PRE_RAID);
    const current = numbered.length ? Math.max(...numbered) : 1;
    for (const set of Object.values(parsed)) set.phase ??= current;
    const presets = parsePresetWeights(folders[folder].presetsTs, stats);
    specs[folder] = { weights: simTs ? parseWeights(simTs, stats) : null, ...(Object.keys(presets).length && { presets }), sets: parsed };
  }

  const wornIds = new Set(worn);
  const toBlizzard = classIds(proto);
  const items = {};
  for (const it of db.items) {
    const level = it.requiresLevel ?? it.reqLvl;
    const endgame = level ? level >= maxLevel - ENDGAME_LEVELS : ({ ...it.scalingOptions?.[0], ...it }.ilvl ?? 0) >= maxLevel - ENDGAME_ILVL_BELOW;
    const pickable = it.quality >= MIN_QUALITY && endgame;
    if (bisIds.has(it.id) || wornIds.has(it.id) || pickable) items[it.id] = slimItem(it, toBlizzard);
  }
  // Faction gear: its faction, and the other side's version (twin), which comes along so the
  // page can swap a BiS item for it (loot-rules.mjs)
  const factions = factionTwins(db.items);
  const byId = new Map(db.items.map((it) => [it.id, it]));
  for (const id of Object.keys(items)) {
    const f = factions[id];
    if (!f) continue;
    items[id].faction = f.faction;
    if (f.twin == null) continue;
    items[id].twin = f.twin;
    items[f.twin] ??= slimItem(byId.get(f.twin), toBlizzard);
    items[f.twin].faction = factions[f.twin].faction;
    items[f.twin].twin = factions[f.twin].twin ?? Number(id);
  }
  const missing = [...bisIds].filter((id) => !items[id]);
  if (missing.length) console.warn(`::warning::WoWSims BiS items not in its item data: ${missing.join(', ')}`);

  // Names for the zones, bosses and reputations items come from
  const used = { zones: new Set(), npcs: new Set(), factions: new Set() };
  for (const it of Object.values(items)) {
    for (const s of it.sources || []) {
      if (s.zone) used.zones.add(s.zone);
      if (s.boss) used.npcs.add(s.boss);
      if (s.faction) used.factions.add(s.faction);
    }
  }
  const named = (list, ids) => Object.fromEntries((list || []).filter((x) => ids.has(x.id)).map((x) => [x.id, x.name]));

  // A chance-on-hit weapon's procs per minute (its damage comes from Wowhead: fillProcDamage)
  for (const [id, ppm] of Object.entries(procs)) if (items[id]) items[id].proc = { ppm };
  const phases = [...new Set(Object.values(specs).flatMap((s) => Object.values(s.sets).map((set) => set.phase)))].sort((a, b) => a - b);
  return {
    format: FORMAT,
    // date: when WoWSims made that commit, for the page to say how fresh the BiS lists are
    source: { repo, sha, date },
    // Gear slots in WoWSims' order (a BiS list's index), and stats by index
    slots: Object.keys(slots).map((s) => s.replace(/^ItemSlot/, '')),
    stats: Object.keys(stats).map((s) => s.replace(/^Stat/, '')),
    phases,
    // The game's current phase (WoWSims' CURRENT_PHASE): items with a later phase aren't out
    // yet (loot-rules.mjs released). Null when WoWSims doesn't say
    gamePhase,
    specs,
    items,
    // Every item the guild has worn since this repo was first read, carried into the next read
    worn: [...wornIds].sort((a, b) => a - b),
    // Worn items WoWSims doesn't have (shirts, tabards, quest rewards it skipped): looked
    // for once, so they don't make every run read WoWSims again
    unknown: [...wornIds].filter((id) => !items[id]).sort((a, b) => a - b),
    zones: named(db.zones, used.zones),
    bosses: named(db.npcs, used.npcs),
    factions: named(db.factions, used.factions),
    // The BiS lists' enchants by spell id: the name ("Superior Agility"), what it gives
    // ("Agility +9"; Forever's many Lesser Arcane Amalgamations differ only there), its effect
    // and the phase it comes out in
    enchants: Object.fromEntries((db.enchants || []).filter((e) => enchantIds.has(e.spellId))
      .map((e) => [e.spellId, { name: enchantName(e), gives: enchantGives(e, stats, pseudoStats), effect: e.effectId, phase: e.phase ?? 1 }])),
    // What every enchant gives, by effect id (Blizzard's enchant id too: what a worn item's
    // enchantId says), sparse as items' stats, for weighing a worn enchant against the list's
    enchantStats: Object.fromEntries((db.enchants || []).map((e) => [e.effectId, sparseStats(e.stats)])
      .filter(([, st]) => Object.keys(st).length)),
  };
}

// The latest commit of the repo's default branch
async function latestCommit(repo) {
  const { stdout } = await exec('git', ['ls-remote', `https://github.com/${repo}.git`, 'HEAD']);
  const sha = stdout.split(/\s/)[0];
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`No commit for ${repo}`);
  return sha;
}

// Just the files we read, at the latest commit, into a temporary folder
async function readRepo(repo) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wowsims-'));
  try {
    const git = (...args) => exec('git', ['-C', dir, ...args], { maxBuffer: 1 << 26 });
    await exec('git', ['clone', '--quiet', '--depth', '1', '--filter=blob:none', '--sparse', `https://github.com/${repo}.git`, dir]);
    await git('sparse-checkout', 'set', '--no-cone', ...SPARSE);
    const sha = (await git('rev-parse', 'HEAD')).stdout.trim();
    const date = (await git('log', '-1', '--format=%cI')).stdout.trim();
    const read = (p) => fs.readFile(path.join(dir, p), 'utf8');

    // Every gear set, by its spec folder (the path between ui/ and /gear_sets/) and its name
    // inside gear_sets ("p5_fire", or "p6/destruction" where sets sit in a folder per phase)
    const folders = {};
    const files = await fs.readdir(path.join(dir, 'ui'), { recursive: true });
    for (const f of files.map((f) => f.split(path.sep).join('/')).sort()) {
      const m = /^(.+)\/gear_sets\/(.+)\.gear\.(json|siml)$/.exec(f);
      if (!m) continue;
      const [, folder, name, kind] = m;
      folders[folder] ??= {
        sets: {},
        simTs: await read(`ui/${folder}/sim.ts`).catch(() => specWeightsTs(read, folder)),
        presetsTs: await read(`ui/${folder}/presets.ts`).catch(() => null),
      };
      // A .gear.siml stays text: buildLoot reads it with names.json
      folders[folder].sets[name] = kind === 'json' ? JSON.parse(await read(`ui/${f}`)) : await read(`ui/${f}`);
    }
    // A spec without gear sets: the gear its presets.ts makes a gear preset of from a build or
    // its defaults (defaultsGear), as a set named by the preset ("Pre-BiS": pre_bis, the
    // pre-raid). Specs with gear sets keep those, and take a preset besides only when it names
    // a raid phase they have no set for: Elemental's "Phase 1 BiS" lives in its defaults.siml
    // beside a pre-raid gear set (user, 2026-12-18). Their other presets are the same sets
    // again, or testing ones (priest/healer's holy_testing)
    for (const f of files.map((f) => f.split(path.sep).join('/')).sort()) {
      const m = /^(.+)\/presets\.ts$/.exec(f);
      if (!m) continue;
      const folder = m[1];
      const presetsTs = await read(`ui/${f}`);
      const sets = await defaultsGear(presetsTs, (p) => read(`ui/${folder}/${p}`));
      if (folders[folder]) {
        const phases = new Set(Object.keys(folders[folder].sets).map((n) => parseSetName(n)?.phase));
        for (const [name, set] of Object.entries(sets)) {
          const phase = parseSetName(name)?.phase;
          if (phase != null && phase !== PRE_RAID && !phases.has(phase) && !folders[folder].sets[name]) folders[folder].sets[name] = set;
        }
        continue;
      }
      if (!Object.keys(sets).length) continue;
      folders[folder] = { sets, simTs: await read(`ui/${folder}/sim.ts`).catch(() => specWeightsTs(read, folder)), presetsTs };
    }
    return {
      sha,
      date,
      folders,
      names: await read('sim/siml/names.json').then(JSON.parse, () => null),
      procs: parseWeaponProcs(await read('tools/database/overrides/weapon_procs.go').catch(() => '')),
      gamePhase: parseCurrentPhase(await read('ui/sim/constants/other.ts').catch(() => '')),
      db: JSON.parse(await read('assets/database/db.json')),
      proto: await read('proto/common.proto'),
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

// What WoWSims doesn't say, from Wowhead's tooltip service (what the site's tooltips read,
// game: config.json's wowhead): an item's icon where WoWSims has none (some of Forever's new
// items), and for an item it knows no source for (world drops, mostly) whether it binds when
// equipped (boe). Carried over from the last file, so each item is asked about once: `looked`
// lists the ones asked. A quarter second apart, at most LOOKUPS_PER_RUN a run, stopping at the
// first refusal; the rest come on later runs. Returns how many it asked about, for the caller
// to know the file changed. `get` fetches a URL (for tests)
const LOOKUPS_PER_RUN = 200;
// WoWSims' measured or carried-over proc rates (tools/database/overrides/weapon_procs.go), by
// item ID: { 17068: 1.95 }
export function parseWeaponProcs(go) {
  return Object.fromEntries([...go.matchAll(/ItemID:\s*(\d+),\s*SpellID:\s*\d+,\s*PPM:\s*([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]));
}

// A proc's damage from its Wowhead tooltip ("Chance on hit: Sends a shadowy bolt at the enemy,
// causing 105 to 175 Shadow damage."): { min, max } for what it hits for at once (the same twice for
// "84 Frost damage"), dot for what it does over time ("70 Shadow damage over 5 sec", "an additional
// 13 damage every 1 sec for 10 sec"), front for how many times that from in front of the target
// (a tank's). Null for a proc that does something else (a stat buff, a heal), which weights can't
// value. What it does more to some kinds of enemies, or in some places, is left out
export function procDamage(tooltip) {
  const text = String(tooltip || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const hit = /Chance on hit:(.*)/i.exec(text)?.[1];
  if (!hit) return null;
  const first = /^[^.]*?(?<!by )\b(\d+)(?: to (\d+))? (?:[A-Z][a-z]+ )?damage\b(?: over (\d+) sec| every ([\d.]+) sec for (\d+) sec)?/.exec(hit);
  if (!first) return null;
  const out = first[3] ? { min: 0, max: 0, dot: Number(first[1]) }
    : first[4] ? { min: 0, max: 0, dot: Number(first[1]) * (Number(first[5]) / Number(first[4])) }
    : { min: Number(first[1]), max: Number(first[2] || first[1]) };
  const ticks = /^[^.]*? additional (\d+) (?:[A-Z][a-z]+ )?damage every ([\d.]+) sec for (\d+) sec/.exec(hit);
  if (ticks) out.dot = Number(ticks[1]) * (Number(ticks[3]) / Number(ticks[2]));
  const front = /Deals (\d+) times as much damage if (?:applied while in front of the target|the target is facing you)/.exec(hit);
  if (front) out.front = Number(front[1]);
  return out;
}

// Fills the damage of the weapons with a proc rate, once each (kept from the last run). read: which
// procDamage read it, so a better one looks again
const PROC_READ = 2;
const PROCS_PER_RUN = 80;
export async function fillProcDamage(loot, previous, game, get = fetch) {
  const kept = previous?.source?.repo === loot.source.repo ? previous : null;
  const wanted = [];
  for (const [id, it] of Object.entries(loot.items)) {
    if (!it.proc) continue;
    const old = kept?.items?.[id]?.proc;
    if (old && old.read === PROC_READ) Object.assign(it.proc, { ...old, ppm: it.proc.ppm });
    else {
      // What was known stands until it's been looked up again
      if (old && 'min' in old) Object.assign(it.proc, { min: old.min, max: old.max });
      wanted.push(id);
    }
  }
  let asked = 0;
  for (const id of wanted.slice(0, PROCS_PER_RUN)) {
    const res = await get(`https://nether.wowhead.com/${game || 'classic'}/tooltip/item/${id}?locale=0`).catch(() => null);
    if (!res?.ok) break;
    const dmg = procDamage((await res.json().catch(() => null))?.tooltip);
    loot.items[id].proc = { ppm: loot.items[id].proc.ppm, ...dmg, read: PROC_READ };
    asked++;
    await new Promise((r) => setTimeout(r, 250));
  }
  return asked;
}

// A set's bonuses that are plain stats, from a piece's Wowhead tooltip ("(2) Set : +50 Attack
// Power."), by pieces worn: { 2: { 14: 50, 15: 50 } }. Percentages as the items have them (WoWSims'
// ratings: 1% crit is 14; hit, haste and expertise 10). What weights can't value (a
// cooldown, a proc, against Undead only) is left out. stats: loot.stats' names
const RATING = { HitRating: 10, CritRating: 14, HasteRating: 10, ExpertiseRating: 10 };
const BONUSES = [
  [/^\+(\d+) (Strength|Agility|Stamina|Intellect|Spirit)$/, (m) => ({ [m[2]]: m[1] })],
  [/^Increases (Strength|Agility|Stamina|Intellect|Spirit) by (\d+)$/, (m) => ({ [m[1]]: m[2] })],
  [/^\+(\d+) Armor$/, (m) => ({ BonusArmor: m[1] })],
  [/^\+(\d+) Attack Power$/, (m) => ({ AttackPower: m[1], RangedAttackPower: m[1] })],
  [/^Increase(?:d|s) Defense (?:\+ ?|by )(\d+)$/, (m) => ({ DefenseRating: m[1] })],
  [/^Restores (\d+) mana per 5 sec$/i, (m) => ({ MP5: m[1] })],
  [/^Increases damage and healing done by magical spells and effects by up to (\d+)$/, (m) => ({ SpellDamage: m[1], HealingPower: m[1] })],
  [/^Increases healing done by (?:spells and effects by )?up to (\d+)(?: and damage done by (?:spells and effects by )?up to (\d+)(?: for all magical spells and effects)?)?$/, (m) => ({ HealingPower: m[1], SpellDamage: m[2] || 0 })],
  [/^Improves your chance to hit by ([\d.]+)%$/, (m) => ({ HitRating: m[1] })],
  [/^Improves your chance to get a critical strike(?: with (?:melee attacks|spells))? by ([\d.]+)%$/, (m) => ({ CritRating: m[1] })],
  [/^Increases your attack speed and casting speed by ([\d.]+)%$/, (m) => ({ HasteRating: m[1] })],
  [/^Reduces the chance for your (?:melee )?attacks to be dodged or parried by ([\d.]+)%$/i, (m) => ({ ExpertiseRating: m[1] })],
];
export function setBonuses(tooltip, stats) {
  const text = String(tooltip || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const out = {};
  for (const [, pieces, words] of text.matchAll(/\((\d)\) Set ?: (.*?)(?=\(\d\) Set ?:|Sell Price|Dropped by|Drop Chance|$)/g)) {
    const line = words.trim().replace(/\s*\.$/, '');
    for (const [re, gives] of BONUSES) {
      const m = re.exec(line);
      if (!m) continue;
      const got = (out[pieces] ||= {});
      for (const [name, value] of Object.entries(gives(m))) {
        const stat = stats.indexOf(name);
        if (stat >= 0 && Number(value)) got[stat] = (got[stat] || 0) + Math.round(Number(value) * (RATING[name] || 1));
      }
      break;
    }
  }
  return out;
}

// Fills loot.sets ({ set ID: setBonuses }), one piece's tooltip per set, once each (kept from the
// last run)
const SETS_PER_RUN = 80;
export async function fillSetBonuses(loot, previous, game, get = fetch) {
  const kept = previous?.source?.repo === loot.source.repo ? previous.sets || {} : {};
  const pieces = new Map();
  for (const [id, it] of Object.entries(loot.items)) if (it.set && !pieces.has(it.set.id)) pieces.set(it.set.id, id);
  loot.sets = Object.fromEntries([...pieces.keys()].filter((set) => kept[set]).map((set) => [set, kept[set]]));
  let asked = 0;
  for (const [set, id] of [...pieces].filter(([s]) => !kept[s]).slice(0, SETS_PER_RUN)) {
    const res = await get(`https://nether.wowhead.com/${game || 'classic'}/tooltip/item/${id}?locale=0`).catch(() => null);
    const tip = res?.ok ? await res.json().catch(() => null) : null;
    if (!tip) break;
    loot.sets[set] = setBonuses(tip.tooltip, loot.stats);
    asked++;
    await new Promise((r) => setTimeout(r, 250));
  }
  return asked;
}

export async function fillFromWowhead(loot, previous, game, get = fetch) {
  const kept = previous?.source?.repo === loot.source.repo ? previous : null;
  const looked = new Set(kept?.looked || []);
  for (const [id, it] of Object.entries(loot.items)) {
    const old = kept?.items?.[id];
    if (!it.icon && old?.icon) it.icon = old.icon;
    if (old?.boe) it.boe = true;
  }
  const wanted = Object.keys(loot.items)
    .filter((id) => (!loot.items[id].icon || !loot.items[id].sources?.length) && !looked.has(Number(id)))
    .slice(0, LOOKUPS_PER_RUN);
  let asked = 0;
  for (const id of wanted) {
    const res = await get(`https://nether.wowhead.com/${game || 'classic'}/tooltip/item/${id}?locale=0`).catch(() => null);
    if (!res?.ok && res?.status !== 404) break;
    if (res.ok) {
      const tip = await res.json().catch(() => null);
      if (tip?.icon && !loot.items[id].icon) loot.items[id].icon = tip.icon;
      if (/Binds when equipped/.test(tip?.tooltip || '')) loot.items[id].boe = true;
    }
    looked.add(Number(id));
    asked++;
    await new Promise((r) => setTimeout(r, 250));
  }
  loot.looked = [...looked].filter((id) => loot.items[id]).sort((a, b) => a - b);
  return asked;
}

// Where an item comes from, for those WoWSims knows no source for (Forever's new quest rewards,
// world drops), from Wowhead's item data (www.wowhead.com/<game>/item=<id>&xml: "source" codes,
// "sourcemore" with names), as slimSources' sources: 1 crafted, 2 drop (the boss's name), 3
// pvp, 4 quest (its name), 5 vendor (the NPC's). Wowhead turns away quick runs, so as the 3D
// lookups (fetch.mjs): one a second, at most SOURCES_PER_RUN a run, stopping at the first
// refusal; the rest come on later runs. Carried over from the last file (`sourced`: asked). An
// item Wowhead had no source for yet (new items get theirs later: Gloves of Distant Self, user
// 2026-12-21) is asked again after NO_SOURCE_RETRY (`unsourced`: when it was last asked).
// Returns how many it asked about. `get` fetches a URL (for tests); now: the time (for tests)
const SOURCES_PER_RUN = 60;
const NO_SOURCE_RETRY = 3 * 864e5;
export function parseWowheadSources(xml) {
  const frag = /<json>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/json>/.exec(xml || '')?.[1];
  if (!frag) return null;
  let data;
  try {
    data = JSON.parse(`{${frag}}`);
  } catch {
    return null;
  }
  const more = data.sourcemore || [];
  return (data.source || []).map((code, i) => {
    const name = more[i]?.n || null;
    if (code === 1) return { kind: 'crafted' };
    if (code === 2) return { kind: 'drop', zone: null, boss: null, ...(name && { name }) };
    if (code === 3) return { kind: 'pvp' };
    if (code === 4) return { kind: 'quest', ...(name && { name }) };
    if (code === 5) return { kind: 'vendor', zone: null, npc: name };
    return null;
  }).filter(Boolean);
}
export async function fillSourcesFromWowhead(loot, previous, game, get = fetch, now = Date.now()) {
  const kept = previous?.source?.repo === loot.source.repo ? previous : null;
  const sourced = new Set(kept?.sourced || []);
  const unsourced = { ...(kept?.unsourced || {}) };
  for (const [id, it] of Object.entries(loot.items)) {
    if (!it.sources?.length && sourced.has(Number(id)) && kept.items[id]?.sources?.length) it.sources = kept.items[id].sources;
  }
  // Not asked yet, or asked with no answer long enough ago (or before the date was kept)
  const due = (id) => !sourced.has(Number(id)) || !(now - Date.parse(unsourced[id] || 0) < NO_SOURCE_RETRY);
  const wanted = Object.keys(loot.items).filter((id) => !loot.items[id].sources?.length && due(id)).slice(0, SOURCES_PER_RUN);
  let asked = 0;
  for (const id of wanted) {
    const res = await get(`https://www.wowhead.com/${game || 'classic'}/item=${id}&xml`).catch(() => null);
    if (!res?.ok) break;
    const sources = parseWowheadSources(await res.text().catch(() => ''));
    if (sources?.length) {
      loot.items[id].sources = sources;
      delete unsourced[id];
    } else unsourced[id] = new Date(now).toISOString();
    sourced.add(Number(id));
    asked++;
    await new Promise((r) => setTimeout(r, 1000));
  }
  loot.sourced = [...sourced].filter((id) => loot.items[id]).sort((a, b) => a - b);
  loot.unsourced = Object.fromEntries(Object.entries(unsourced).filter(([id]) => loot.items[id] && !loot.items[id].sources?.length));
  if (asked < wanted.length) console.log(`Wowhead stopped answering after ${asked} item sources: the rest wait for the next run.`);
  return asked;
}

// Brings data/loot.json up to date with WoWSims. Never throws: the fetch carries on, and the
// page keeps the last file.
export async function updateLoot(cfg, dataDir, { force = false, worn = [] } = {}) {
  const repo = cfg.wowsims;
  const file = new URL('loot.json', dataDir);
  if (!repo) {
    console.log('No WoWSims repo in config.json: the loot council has no BiS lists.');
    return null;
  }
  let previous = null;
  try {
    previous = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    // First run
  }
  try {
    const sha = await latestCommit(repo);
    // Everything worn before stays in, so an item someone took off is still there when it's back on
    const known = new Set([...Object.keys(previous?.items || {}), ...(previous?.unknown || [])].map(Number));
    const newlyWorn = [...new Set(worn)].filter((id) => !known.has(id));
    const same = previous?.format === FORMAT && previous.source?.repo === repo && previous.source.sha === sha;
    if (!force && same && !newlyWorn.length) {
      console.log(`WoWSims (${repo}) unchanged since ${sha.slice(0, 7)}.`);
      // Icons the last runs didn't get to
      const settled = await fillFromWowhead(previous, previous, cfg.wowhead) + await fillSourcesFromWowhead(previous, previous, cfg.wowhead) + await fillProcDamage(previous, previous, cfg.wowhead) + await fillSetBonuses(previous, previous, cfg.wowhead);
      if (settled) {
        await fs.writeFile(file, JSON.stringify(previous));
        console.log(`Looked up ${settled} items on Wowhead.`);
      }
      return previous;
    }
    console.log(`Reading WoWSims ${repo} at ${sha.slice(0, 7)}${same && newlyWorn.length ? ` for ${newlyWorn.length} newly worn item(s)` : ''}...`);
    const files = await readRepo(repo);
    const keptWorn = previous?.source?.repo === repo ? [...(previous.worn || []), ...worn] : worn;
    const loot = buildLoot({ repo, ...files, maxLevel: cfg.maxLevel, worn: keptWorn });
    const settled = await fillFromWowhead(loot, previous, cfg.wowhead) + await fillSourcesFromWowhead(loot, previous, cfg.wowhead) + await fillProcDamage(loot, previous, cfg.wowhead) + await fillSetBonuses(loot, previous, cfg.wowhead);
    if (settled) console.log(`Looked up ${settled} items on Wowhead.`);
    const noWeights = Object.entries(loot.specs).filter(([, s]) => !s.weights).map(([f]) => f);
    if (noWeights.length) console.warn(`::warning::No stat weights for ${noWeights.join(', ')}: no upgrade % for them.`);
    await fs.writeFile(file, JSON.stringify(loot));
    console.log(`Wrote data/loot.json: ${Object.keys(loot.specs).length} specs, phases ${loot.phases.join(', ')}, ${Object.keys(loot.items).length} items.`);
    return loot;
  } catch (err) {
    console.log(`::warning::WoWSims update failed, keeping the last loot data: ${err.message}`);
    return previous;
  }
}

// Which BiS each raider would get, for checking the spec table (loot-specs.mjs)
export function describeMapping(loot, members, cfg) {
  const lines = [];
  const phase = loot.phases.at(-1);
  for (const m of members.filter((m) => isRaider(m, cfg))) {
    const spec = wowsimsSpec(loot.source.repo, m, cfg);
    const set = spec && loot.specs[spec.folder] && pickSet(loot.specs[spec.folder].sets, phase, spec);
    const what = !m.spec ? 'no spec' : !spec ? `no WoWSims spec for ${m.spec.name}` : !set ? `${spec.folder}: no BiS lists` : `${spec.folder}/${set.file}`;
    lines.push(`${m.name.padEnd(14)} ${(m.spec?.name || '').padEnd(14)} ${what}`);
  }
  return lines;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('../site/', import.meta.url);
  const cfg = JSON.parse(await fs.readFile(new URL('config.json', root), 'utf8'));
  const loot = await updateLoot(cfg, new URL('data/', root), { force: process.argv.includes('--force') });
  if (loot) {
    const roster = JSON.parse(await fs.readFile(new URL('data/roster.json', root), 'utf8'));
    console.log(`\nBiS for phase ${loot.phases.at(-1)}:`);
    for (const line of describeMapping(loot, roster.members, cfg)) console.log(line);
  }
}
