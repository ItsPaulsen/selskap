// Holds the BiS lists as they were approved (user, 2026-12-23: no new BiS items without hearing
// it first). The fetch still reads WoWSims and the guides every time, but their lists' items only
// reach data/loot.json once approved: scripts/data/bis-lists.json has the approved ones, and what
// the sites changed since waits in site/data/bis-pending.json. Our own picks (loot-specs.mjs picks,
// config.json's bis) go on top, as before.
//
//   node scripts/bis-lock.mjs                    what's waiting, slot by slot
//   node scripts/bis-lock.mjs accept             approve all of it
//   node scripts/bis-lock.mjs accept shaman      only the specs whose folder has that in it
// (pull first, then push and fetch)
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { GEAR_SLOTS } from '../site/officer-rules.mjs';

const APPROVED = new URL('data/bis-lists.json', import.meta.url);
const PENDING = new URL('../site/data/bis-pending.json', import.meta.url);
const LOOT = new URL('../site/data/loot.json', import.meta.url);
const read = (file) => fs.readFile(file, 'utf8').then(JSON.parse).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });

// What's held of a set: which items, for which phase and playstyle. Not its enchants, which follow
// the site as before
const held = ({ enchants, ...set }) => set; // eslint-disable-line no-unused-vars
const listsOf = (specs) => Object.fromEntries(Object.entries(specs).map(([folder, s]) =>
  [folder, Object.fromEntries(Object.entries(s.sets).map(([name, set]) => [name, held(set)]))]));
const same = (a, b) => Boolean(a && b) && a.phase === b.phase && a.items.join() === b.items.join();

// Puts the approved lists in loot (changed in place) and returns what waits: { sha, specs:
// { folder: { set name: the site's set, or null where it took the set away } } }.
// before: the last run's, whose WoWSims changes still stand while WoWSims is at the same commit
// (loot.json has the approved lists then, not WoWSims' own)
export function holdLists(loot, approved, before = null) {
  const waiting = {};
  const wait = (folder, name, set) => { (waiting[folder] ||= {})[name] = set; };
  const now = listsOf(loot.specs);
  for (const folder of new Set([...Object.keys(now), ...Object.keys(approved)])) {
    for (const name of new Set([...Object.keys(now[folder] || {}), ...Object.keys(approved[folder] || {})])) {
      const theirs = now[folder]?.[name];
      const ours = approved[folder]?.[name];
      if (!theirs) wait(folder, name, null);
      else if (!same(theirs, ours)) wait(folder, name, theirs);
    }
  }
  if (before?.sha === loot.source.sha) {
    for (const [folder, sets] of Object.entries(before.specs)) {
      for (const [name, set] of Object.entries(sets)) {
        // The guides' sets are read fresh every run
        if (/^wowhead(_|$)/.test(name) || waiting[folder]?.[name] !== undefined) continue;
        const ours = approved[folder]?.[name];
        if (set ? !same(set, ours) : ours) wait(folder, name, set);
      }
    }
  }
  putLists(loot, approved);
  return { sha: loot.source.sha, specs: waiting };
}

// The approved lists as loot's (changed in place)
function putLists(loot, approved) {
  for (const folder of new Set([...Object.keys(loot.specs), ...Object.keys(approved)])) {
    const spec = (loot.specs[folder] ||= { weights: null, sets: {} });
    spec.sets = Object.fromEntries(Object.entries(approved[folder] || {}).map(([name, set]) => {
      const enchants = spec.sets[name]?.enchants;
      return [name, { ...set, ...(enchants && { enchants }) }];
    }));
  }
  // The phases there are lists for: a new one shows once its lists are approved
  loot.phases = [...new Set(Object.values(approved).flatMap((sets) => Object.values(sets).map((s) => s.phase)))].sort((a, b) => a - b);
}

// The changes in words, a line per slot: "specs/shaman/enhancement phase_1_bis WRIST: Kindred
// Bands → Destructive Bindings"
export function describe(waiting, approved, items = {}) {
  const nameOf = (id) => (id ? items[id]?.name || `item ${id}` : 'nothing');
  return Object.entries(waiting).flatMap(([folder, sets]) => Object.entries(sets).flatMap(([name, set]) => {
    const ours = approved[folder]?.[name];
    const label = `${folder} ${name}`;
    if (!set) return [`${label}: list removed at the source`];
    if (!ours) return [`${label}: new list (phase ${set.phase}): ${set.items.filter(Boolean).map(nameOf).join(', ')}`];
    return [
      ...(set.phase !== ours.phase ? [`${label}: phase ${ours.phase} → ${set.phase}`] : []),
      ...GEAR_SLOTS.flatMap((slot, i) => (set.items[i] === ours.items[i] ? [] : [`${label} ${slot}: ${nameOf(ours.items[i])} → ${nameOf(set.items[i])}`])),
    ];
  }));
}

// The fetch's step: after WoWSims and the guides, before anything is scored. previous: the last
// run's loot.json, for an approved item the sites no longer list
export async function lockLists(loot, previous) {
  const approved = await read(APPROVED);
  if (!loot || !approved) return;
  const waiting = holdLists(loot, approved, await read(PENDING));
  for (const id of Object.values(approved).flatMap((sets) => Object.values(sets).flatMap((s) => s.items))) {
    if (id && !loot.items[id] && previous?.items[id]) loot.items[id] = previous.items[id];
  }
  await fs.writeFile(LOOT, JSON.stringify(loot));
  await fs.writeFile(PENDING, `${JSON.stringify(waiting, null, 1)}\n`);
  for (const line of describe(waiting.specs, approved, loot.items)) console.log(`::warning::BiS change waiting for approval: ${line}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, filter = ''] = process.argv.slice(2);
  const loot = await read(LOOT);
  const approved = await read(APPROVED) || listsOf(loot.specs);
  const pending = await read(PENDING) || { sha: loot.source.sha, specs: {} };
  const chosen = Object.fromEntries(Object.entries(pending.specs).filter(([folder]) => folder.includes(filter)));
  console.log(describe(chosen, approved, loot.items).join('\n') || 'No BiS changes waiting.');
  if (command === 'accept') {
    for (const [folder, sets] of Object.entries(chosen)) {
      for (const [name, set] of Object.entries(sets)) {
        if (set) (approved[folder] ||= {})[name] = set;
        else delete approved[folder][name];
      }
      delete pending.specs[folder];
    }
    await fs.writeFile(APPROVED, `${JSON.stringify(approved, null, 1)}\n`);
    await fs.writeFile(PENDING, `${JSON.stringify(pending, null, 1)}\n`);
    // In loot.json at once: until WoWSims has a new commit, the fetch goes by what's in it
    putLists(loot, approved);
    await fs.writeFile(LOOT, JSON.stringify(loot));
    console.log('Approved. Push and fetch to show it.');
  }
}
