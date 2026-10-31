// WoWSims' BiS lists, stat weights and item data, for the loot council page. Writes
// data/loot.json (public game data, not encrypted).
//
// WoWSims (github.com/wowsims) has one repo per game, set by config.json's `wowsims`
// ("wowsims/sod"). From it we read:
//   ui/<spec>/gear_sets/**.gear.json BiS per phase: 17 items in slot order (ItemSlot below)
//   ui/<spec>/sim.ts                 the spec's stat weights (epWeights), in TypeScript
// A spec is any folder under ui/ with a gear_sets folder, at any depth: SoD has ui/mage/,
// newer repos ui/specs/mage/fire/ (that spec is "specs/mage/fire" in loot-specs.mjs).
//   assets/database/db.json          every item: slot, stats, sources (drop, token, craft)
//   proto/common.proto               which stat each index of an item's stats is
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
import { parseSetName, pickSet, wowsimsSpec } from '../site/loot-specs.mjs';
import { isRaider } from '../site/officer-rules.mjs';
import { CLASSES } from '../site/classes.mjs';

const exec = promisify(execFile);

// Bumped when the file's shape changes, so the next run rewrites it even without a new commit
const FORMAT = 3;
const SPARSE = ['/ui/**/gear_sets/', '/ui/**/sim.ts', '/assets/database/db.json', '/proto/common.proto'];
const GEAR_SLOTS = 17;
// Items people may pick as a target by hand, besides everything in a BiS list: rare and up,
// for max level (config.json's maxLevel)
const MIN_QUALITY = 3;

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

// Where an item comes from, slimmed and without WoWSims' duplicates (the same boss on
// another difficulty): { kind: 'drop', zone, boss } | { kind: 'vendor', zone?, npc? } |
// { kind: 'crafted' | 'quest' | 'rep' }. Vendors include tier tokens turned in.
export function slimSources(sources = []) {
  const out = [];
  const seen = new Set();
  for (const s of sources) {
    let slim = null;
    if (s.drop) slim = { kind: 'drop', zone: s.drop.zoneId ?? null, boss: s.drop.npcId ?? null };
    else if (s.soldBy) slim = { kind: 'vendor', zone: s.soldBy.zoneId ?? null, npc: s.soldBy.npcName ?? null };
    else if (s.crafted) slim = { kind: 'crafted' };
    else if (s.quest) slim = { kind: 'quest' };
    else if (s.rep) slim = { kind: 'rep' };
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
  const stats = {};
  (it.stats || []).forEach((v, i) => {
    if (v) stats[i] = v;
  });
  const out = {
    name: it.name,
    icon: it.icon,
    type: it.type,
    quality: it.quality,
    ilvl: it.ilvl,
    stats,
  };
  if (it.armorType) out.armor = it.armorType;
  if (it.handType) out.hand = it.handType;
  if (it.weaponType) out.weapon = it.weaponType;
  if (it.rangedWeaponType) out.ranged = it.rangedWeaponType;
  if (it.weaponSpeed) out.dps = Math.round(((it.weaponDamageMin + it.weaponDamageMax) / 2 / it.weaponSpeed) * 10) / 10;
  if (it.classAllowlist?.length) out.classes = it.classAllowlist.map((c) => toBlizzard[c] ?? c);
  if (it.setId) out.set = { id: it.setId, name: it.setName };
  if (it.unique) out.unique = true;
  const sources = slimSources(it.sources);
  if (sources.length) out.sources = sources;
  return out;
}

// data/loot.json from the files read out of WoWSims: `folders` is { spec folder: { sets:
// { file name: gear set JSON }, simTs } }; `worn` the IDs of the items the guild wears, kept
// whatever they are, so an upgrade can be measured against what's worn now
export function buildLoot({ repo, sha, date = null, folders, db, proto, maxLevel, worn = [] }) {
  const stats = parseEnum(proto, 'Stat');
  const slots = parseEnum(proto, 'ItemSlot');
  if (Object.keys(slots).length !== GEAR_SLOTS) throw new Error(`Expected ${GEAR_SLOTS} gear slots, WoWSims has ${Object.keys(slots).length}`);

  const specs = {};
  const bisIds = new Set();
  for (const [folder, { sets, simTs }] of Object.entries(folders).sort(([a], [b]) => a.localeCompare(b))) {
    const parsed = {};
    for (const [file, json] of Object.entries(sets)) {
      const name = parseSetName(file);
      if (!name) continue;
      // An empty slot is {} (a two-hander leaves the off hand empty): 0 here
      const items = Array.from({ length: GEAR_SLOTS }, (_, i) => json.items?.[i]?.id || 0);
      if (!items.some(Boolean)) continue;
      items.forEach((id) => id && bisIds.add(id));
      parsed[file] = { ...name, items };
    }
    if (!Object.keys(parsed).length) continue;
    specs[folder] = { weights: simTs ? parseWeights(simTs, stats) : null, sets: parsed };
  }

  const wornIds = new Set(worn);
  const toBlizzard = classIds(proto);
  const items = {};
  for (const it of db.items) {
    const pickable = it.quality >= MIN_QUALITY && (it.requiresLevel || 0) >= maxLevel;
    if (bisIds.has(it.id) || wornIds.has(it.id) || pickable) items[it.id] = slimItem(it, toBlizzard);
  }
  const missing = [...bisIds].filter((id) => !items[id]);
  if (missing.length) console.warn(`::warning::WoWSims BiS items not in its item data: ${missing.join(', ')}`);

  // Names for the zones and bosses items come from
  const used = { zones: new Set(), npcs: new Set() };
  for (const it of Object.values(items)) {
    for (const s of it.sources || []) {
      if (s.zone) used.zones.add(s.zone);
      if (s.boss) used.npcs.add(s.boss);
    }
  }
  const named = (list, ids) => Object.fromEntries((list || []).filter((x) => ids.has(x.id)).map((x) => [x.id, x.name]));

  const phases = [...new Set(Object.values(specs).flatMap((s) => Object.values(s.sets).map((set) => set.phase)))].sort((a, b) => a - b);
  return {
    format: FORMAT,
    // date: when WoWSims made that commit, for the page to say how fresh the BiS lists are
    source: { repo, sha, date },
    // Gear slots in WoWSims' order (a BiS list's index), and stats by index
    slots: Object.keys(slots).map((s) => s.replace(/^ItemSlot/, '')),
    stats: Object.keys(stats).map((s) => s.replace(/^Stat/, '')),
    phases,
    specs,
    items,
    // Every item the guild has worn since this repo was first read, carried into the next read
    worn: [...wornIds].sort((a, b) => a - b),
    // Worn items WoWSims doesn't have (shirts, tabards, quest rewards it skipped): looked
    // for once, so they don't make every run read WoWSims again
    unknown: [...wornIds].filter((id) => !items[id]).sort((a, b) => a - b),
    zones: named(db.zones, used.zones),
    bosses: named(db.npcs, used.npcs),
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
      const m = /^(.+)\/gear_sets\/(.+)\.gear\.json$/.exec(f);
      if (!m) continue;
      const [, folder, name] = m;
      folders[folder] ??= { sets: {}, simTs: await read(`ui/${folder}/sim.ts`).catch(() => null) };
      folders[folder].sets[name] = JSON.parse(await read(`ui/${f}`));
    }
    return {
      sha,
      date,
      folders,
      db: JSON.parse(await read('assets/database/db.json')),
      proto: await read('proto/common.proto'),
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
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
      return previous;
    }
    console.log(`Reading WoWSims ${repo} at ${sha.slice(0, 7)}${same && newlyWorn.length ? ` for ${newlyWorn.length} newly worn item(s)` : ''}...`);
    const files = await readRepo(repo);
    const keptWorn = previous?.source?.repo === repo ? [...(previous.worn || []), ...worn] : worn;
    const loot = buildLoot({ repo, ...files, maxLevel: cfg.maxLevel, worn: keptWorn });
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
  for (const m of members.filter((m) => isRaider(m, cfg.gearMinLevel))) {
    const spec = wowsimsSpec(loot.source.repo, m);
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
