// Officer-only stats: last login and gear progress over time.
//
// Everything here is encrypted with OFFICER_PASSWORD (a GitHub secret) before it is
// written, because the site is static and every file in the repo is public. The page
// asks for the same password and decrypts in the browser (see app.js).
//
//   data/officer.enc.json  what the page shows (small, recomputed every run)
//   data/history.enc.json  each character's best gear per day, kept HISTORY_DAYS
//   data/seen.enc.json     when each character first wore each item, kept for good (the
//                          loot council: what they have, loot this lockout and last 4 weeks)
//
// Both use the same format: PBKDF2-SHA256 (250k rounds, random salt) -> AES-256-GCM.

import fs from 'node:fs/promises';
import { webcrypto as crypto } from 'node:crypto';
import { teamScores } from '../site/loot-rules.mjs';
import { officerCounts, needsEnchant, isRaider, atMaxLevel, GEAR_SLOTS, KIT_DAYS, ENCHANTABLE } from '../site/officer-rules.mjs';

const HISTORY_DAYS = 45;
const ITERATIONS = 250000;
const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (buf) => Buffer.from(buf).toString('base64');
const unb64 = (s) => Buffer.from(s, 'base64');

async function key(password, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encrypt(password, value) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(password, salt), enc.encode(JSON.stringify(value)));
  return { v: 1, iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(data) };
}

export async function decrypt(password, box) {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: unb64(box.iv) },
    await key(password, unb64(box.salt)),
    unb64(box.data)
  );
  return JSON.parse(dec.decode(plain));
}

// Read and decrypt a file with the first password that opens it: { value, current }, where
// current means it was OFFICER_PASSWORD (not the previous one). Null if there's no file yet.
// Throws when none of them opens it, so the history is never replaced without anyone knowing.
export async function readBox(file, passwords) {
  let box;
  try {
    box = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  for (const [i, password] of passwords.entries()) {
    try {
      return { value: await decrypt(password, box), current: i === 0 };
    } catch {
      // Wrong password: try the next one
    }
  }
  throw new Error(`${file.pathname.split('/').pop()} can't be opened with OFFICER_PASSWORD or OFFICER_PASSWORD_PREVIOUS`);
}

// Only rewrite when the content changed: a fresh salt/IV would otherwise make the
// file differ every run and trigger a commit and redeploy each hour
export async function writeBox(file, password, value, previous) {
  if (previous && JSON.stringify(previous) === JSON.stringify(value)) return false;
  await fs.writeFile(file, JSON.stringify(await encrypt(password, value)));
  return true;
}

// Gear upgrades: slots that now hold an item they didn't, with a higher item level
// than what was there. Rings and trinkets go in either of their two slots, so each
// pair is compared as a group; shirt and tabard don't count.
const SKIP_SLOTS = new Set(['SHIRT', 'TABARD']);
const slotGroup = (slot) => slot.replace(/_[12]$/, '');
function groupGear(gear) {
  const groups = {};
  for (const [slot, [id, ilvl]] of Object.entries(gear)) {
    if (SKIP_SLOTS.has(slot)) continue;
    (groups[slotGroup(slot)] ||= []).push({ id, ilvl });
  }
  return groups;
}
// now/then: { slot: [id, ilvl] }. Returns the ids of the items that are upgrades.
export function upgrades(now, then) {
  const before = groupGear(then);
  const ids = [];
  for (const [group, items] of Object.entries(groupGear(now))) {
    const old = before[group] || [];
    const oldIds = new Set(old.map((g) => g.id));
    const nowIds = new Set(items.map((g) => g.id));
    // New items against the ones they replaced, weakest with weakest; an empty
    // slot counts as item level 0
    const added = items.filter((g) => !oldIds.has(g.id)).sort((a, b) => (a.ilvl ?? 0) - (b.ilvl ?? 0));
    const replaced = old.filter((g) => !nowIds.has(g.id)).sort((a, b) => (a.ilvl ?? 0) - (b.ilvl ?? 0));
    added.forEach((g, i) => {
      const was = replaced[i]?.ilvl ?? 0;
      if (g.ilvl != null && g.ilvl > was) ids.push(g.id);
    });
  }
  return ids;
}

// ── Best gear ──────────────────────────────────────────────────────────────
// What a character wears at the hourly fetch can be fishing, fire resistance or PvP gear,
// which would make them look behind (or upgraded, once the real gear is back on). So each
// day keeps the best gear seen in any of that day's fetches, and the stats go by the best
// of the last KIT_DAYS days (officer-rules.mjs); a sold or binned item drops out after that.
//
// Gear: { slot: [id, ilvl, flags] }, the slots in GEAR_SLOTS (no shirt or tabard). Flags
// are what's known when the item is seen; snapshots from before them have none.
const NEEDS_ENCHANT = 1; // could be enchanted and isn't (needsEnchant)
const TWO_HAND = 2;      // fills the off hand too
const RANGED_WEAPON = 4; // a bow, gun, crossbow or thrown weapon (counts in exactIlvl)
const RANGED_WEAPONS = new Set(['Bow', 'Gun', 'Crossbow', 'Thrown']);
// slots: the enchantable ones, classId: the wearer's (needsEnchant)
export const gearMap = (gear, slots = ENCHANTABLE, classId = null) => Object.fromEntries(gear.filter((g) => GEAR_SLOTS.includes(g.slot)).map((g) => [g.slot,
  [g.id, g.ilvl ?? null, (needsEnchant(g, slots, classId) ? NEEDS_ENCHANT : 0) | (g.twoHand ? TWO_HAND : 0)
    | (g.slot === 'RANGED' && g.itemClass === 2 && RANGED_WEAPONS.has(g.subclass) ? RANGED_WEAPON : 0)]]));
const level = (e) => e?.[1] ?? -1;
const PAIRS = ['FINGER', 'TRINKET'];
const WEAPONS = ['MAIN_HAND', 'OFF_HAND'];
const SINGLE = GEAR_SLOTS.filter((s) => !WEAPONS.includes(s) && !PAIRS.some((p) => s.startsWith(p)));

// The better of two gear maps, slot by slot. On a tie the newer wins, and so does the newer
// copy of the same item: it may have been enchanted since.
export function bestGear(older, newer) {
  const out = {};
  for (const slot of SINGLE) {
    const a = older[slot], b = newer[slot];
    const pick = !a || (b && (b[0] === a[0] || level(b) >= level(a))) ? b : a;
    if (pick) out[slot] = pick;
  }
  // Rings and trinkets go in either slot: the best two of both maps (the same item counts
  // as many times as either map wears it, so two of a ring stay two and one stays one)
  for (const pair of PAIRS) {
    const slots = [`${pair}_1`, `${pair}_2`];
    const items = slots.map((s) => newer[s]).filter(Boolean);
    for (const e of slots.map((s) => older[s]).filter(Boolean)) {
      const worn = (map) => slots.filter((s) => map[s]?.[0] === e[0]).length;
      if (items.filter((x) => x[0] === e[0]).length < worn(older)) items.push(e);
    }
    // A stable sort, so the newer stays first on a tie
    items.sort((x, y) => level(y) - level(x)).slice(0, 2).forEach((e, i) => (out[slots[i]] = e));
  }
  // Weapons as one set, so a two-hander and an off hand from different days never mix: the
  // set with the most item level, a two-hander counting for the off hand too (as exactIlvl)
  const score = (map) => {
    const [main, offHand] = WEAPONS.map((s) => map[s]);
    return (main?.[1] ?? 0) + (offHand ? offHand[1] ?? 0 : main && main[2] & TWO_HAND ? main[1] ?? 0 : 0);
  };
  const hasWeapons = (map) => WEAPONS.some((s) => map[s]);
  const set = !hasWeapons(older) || (hasWeapons(newer) && score(newer) >= score(older)) ? newer : older;
  for (const s of WEAPONS) if (set[s]) out[s] = set[s];
  return out;
}

// The items exactIlvl and the enchant list take, from a gear map
export const gearItems = (map) => Object.entries(map).map(([slot, [id, ilvl, flags = 0]]) => ({
  slot, id, ilvl, ...(flags & TWO_HAND && { twoHand: true }), ...(flags & NEEDS_ENCHANT && { needsEnchant: true }),
  ...(flags & RANGED_WEAPON && { rangedWeapon: true }),
}));

// Average item level to two decimals, counted the way Blizzard's equipped_item_level is
// (which rounds down; checked against the whole guild, 165 of 167 the same): 16 slots, an
// empty one counting 0, without shirt, tabard and the ranged slot. The weapons are two of
// them: main and off hand (a two-hander twice), or a bow, gun, crossbow or thrown weapon
// twice when that's more, a hunter's real weapon. Wands, relics, totems and idols don't
// count. Null when a counted item's level is unknown. items: from gearItems.
const ILVL_SLOTS = 16;
export function exactIlvl(items) {
  const bySlot = Object.fromEntries(items.map((g) => [g.slot, g]));
  const { MAIN_HAND: main, OFF_HAND: offHand } = bySlot;
  const ranged = bySlot.RANGED?.rangedWeapon ? bySlot.RANGED : null;
  const armour = items.filter((g) => !['MAIN_HAND', 'OFF_HAND', 'RANGED'].includes(g.slot));
  if ([...armour, main, offHand, ranged].some((g) => g && g.ilvl == null)) return null;
  const melee = (main?.ilvl ?? 0) + (offHand ? offHand.ilvl : main?.twoHand ? main.ilvl : 0);
  const weapons = Math.max(melee, ranged ? 2 * ranged.ilvl : 0);
  const sum = armour.reduce((n, g) => n + g.ilvl, weapons);
  return Math.round((sum / ILVL_SLOTS) * 100) / 100;
}

// ── Items seen ─────────────────────────────────────────────────────────────
// When each character first wore each item, for the loot council (loot-rules.mjs): an item
// once worn counts as theirs even when it's in their bags, and its date is when they got it.
// By Blizzard's character ID, so a rename keeps it, and never pruned, so someone who leaves
// the raid team and comes back still has theirs.
//
// Seen: { chars: { id: { itemId: ISO time | 0 } } }. 0 means they had it before we watched:
// everything worn at a character's first fetch, which is no new loot. The file starts from
// the officer history: the oldest day is "before", later days are dated to the day.
const SEEN_SKIP = new Set(['SHIRT', 'TABARD']);
const wornIds = (gear) => (gear || []).filter((g) => !SEEN_SKIP.has(g.slot) && g.id).map((g) => g.id);

// The seen items after a fetch. seen: last run's (null the first time); history: the officer
// history's days ({ day: { slug: { gear } } }), for starting the file; now: ISO time.
export function updateSeen(seen, members, history, now) {
  const out = structuredClone(seen || { chars: {} });
  const ids = new Map(members.filter((m) => m.id).map((m) => [m.slug, String(m.id)]));
  const add = (id, items, when) => {
    const known = out.chars[id];
    if (!known) out.chars[id] = Object.fromEntries(items.map((i) => [i, 0]));
    else for (const i of items) if (!(i in known)) known[i] = when;
  };
  if (!seen) {
    for (const d of Object.keys(history || {}).sort()) {
      for (const [slug, snap] of Object.entries(history[d])) {
        const id = ids.get(slug);
        if (id) add(id, Object.values(snap.gear || {}).map((e) => e[0]), `${d}T00:00:00.000Z`);
      }
    }
  }
  for (const m of members) if (m.id && m.gear) add(String(m.id), wornIds(m.gear), now);
  return out;
}

// Which guild the data is for. Moving to another realm or game (config.json) starts the
// history over: a character with the same name there is someone new, and their gear from
// here would count as their best for KIT_DAYS days
export const dataSource = (cfg) => [cfg.region, cfg.namespace, cfg.realm, cfg.guild].join('/');

const day = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => day(new Date(Date.now() - n * 864e5));

// members: the public roster; logins: { slug: last_login_timestamp } from the profiles;
// config: config.json (the tile thresholds)
//
// To change the password, move the old one to OFFICER_PASSWORD_PREVIOUS first: the next run
// opens the files with it and writes them again with the new one, and then it can go.
// loot: data/loot.json (scripts/wowsims.mjs), for each raider's score (the Gear-score tile)
export async function updateOfficerData(members, logins, dataDir, config, loot = null) {
  const password = process.env.OFFICER_PASSWORD;
  if (!password) {
    console.log('OFFICER_PASSWORD not set, skipping officer data.');
    return;
  }
  const passwords = [password, process.env.OFFICER_PASSWORD_PREVIOUS].filter(Boolean);
  const historyFile = new URL('history.enc.json', dataDir);
  const officerFile = new URL('officer.enc.json', dataDir);
  const seenFile = new URL('seen.enc.json', dataDir);

  let oldHistory, oldOfficer, oldSeen;
  try {
    oldHistory = await readBox(historyFile, passwords);
    oldOfficer = await readBox(officerFile, passwords);
    oldSeen = await readBox(seenFile, passwords);
  } catch (err) {
    // Leave the files alone and fail the run (after the public roster is written), so
    // GitHub emails about it instead of the history starting over
    console.log(`::error::${err.message}. Officer data not updated; see the note on updateOfficerData.`);
    process.exitCode = 1;
    return;
  }

  // History: { source, days: { 'YYYY-MM-DD': { slug: { gear, level } } }, counts, items }. gear is the best
  // seen that day (see bestGear); days from before that hold the day's last fetch, with
  // Blizzard's ilvl too, and some have items: [ids] instead, from before item levels.
  // items: what the officer list shows for items seen missing an enchant, { id: [name, quality, icon] }
  // Files from before the source was kept are for this guild (it never moved)
  const source = dataSource(config);
  const moved = Boolean(oldHistory?.value.source) && oldHistory.value.source !== source;
  if (moved) {
    console.log(`::notice::Officer history was for ${oldHistory.value.source}, now ${source}: starting it over.`);
    oldOfficer = null;
  }
  // The seen items start over too (and from nothing: the old history is someone else's)
  const seenMoved = Boolean(oldSeen?.value.source) && oldSeen.value.source !== source;
  const history = moved ? { days: {} } : structuredClone(oldHistory?.value || { days: {} });
  history.source = source;
  // The enchantable slots WoWSims' lists say: the raider's own (m.enchantSlots), else the
  // guild's (config.enchantSlots, from the fetch), else the default
  const slotsOf = (m) => m.enchantSlots || config.enchantSlots || ENCHANTABLE;
  const today = day(new Date());
  const seenToday = history.days[today] || {};
  // The level too, for the levelling tile (levels only go up, so the day's highest)
  history.days[today] = Object.fromEntries(
    members.filter((m) => m.gear).map((m) => [m.slug, {
      gear: bestGear(seenToday[m.slug]?.gear || {}, gearMap(m.gear, slotsOf(m), m.classId)),
      level: Math.max(m.level, seenToday[m.slug]?.level ?? 0),
    }])
  );
  history.items ||= {};
  for (const m of members) for (const g of m.gear || []) {
    if (needsEnchant(g, slotsOf(m), m.classId)) history.items[g.id] = [g.name, g.quality, g.icon];
  }
  const cutoff = daysAgo(HISTORY_DAYS);
  for (const d of Object.keys(history.days)) if (d < cutoff) delete history.days[d];
  history.counts ||= {};
  for (const d of Object.keys(history.counts)) if (d < cutoff) delete history.counts[d];
  // Only the items still in the history
  const inHistory = new Set(Object.values(history.days).flatMap((snap) => Object.values(snap))
    .flatMap((c) => Object.values(c.gear || {})).filter((e) => e[2] & NEEDS_ENCHANT).map((e) => String(e[0])));
  for (const id of Object.keys(history.items)) if (!inHistory.has(id)) delete history.items[id];

  // The oldest snapshot on or after a date (so "7 days" still works while history is young)
  const dates = Object.keys(history.days).sort();
  const since = (n) => dates.find((d) => d >= daysAgo(n));

  // How many days back each window really reaches (less than asked while history is young)
  const covered = (n) => (since(n) ? Math.round((Date.parse(today) - Date.parse(since(n))) / 864e5) : 0);

  // A character's best gear in the KIT_DAYS days up to a date, oldest first so the newer
  // wins ties; null when they're in none of them (or only in snapshots without gear)
  const kitAt = (slug, date) => {
    const from = day(new Date(Date.parse(date) - (KIT_DAYS - 1) * 864e5));
    const maps = dates.filter((d) => d >= from && d <= date).map((d) => history.days[d][slug]?.gear).filter(Boolean);
    return maps.length ? maps.reduce(bestGear) : null;
  };

  const stats = {};
  let mismatches = 0;
  for (const m of members) {
    if (!m.gear) continue;
    const kit = kitAt(m.slug, today);
    const items = gearItems(kit);
    // A failed profile lookup this run keeps the last login we had
    const lastLogin = logins[m.slug] ?? oldOfficer?.value.stats?.[m.slug]?.lastLogin ?? null;
    const row = { lastLogin, ilvlExact: exactIlvl(items) };
    // A check on the formula, on what's worn now (what Blizzard's goes by), which rounds down
    const worn = exactIlvl(gearItems(gearMap(m.gear)));
    if (worn != null && m.ilvl != null && Math.floor(worn) !== m.ilvl) mismatches++;
    // Slots upgraded in the last 7 days (null without item levels to compare), for Henger etter:
    // best gear now against the best gear then, so swapping between gear they have isn't one
    const then = since(7) && kitAt(m.slug, since(7));
    row.upgrades7 = then ? upgrades(kit, then).length : null;
    // Items in the best gear missing an enchant, in paperdoll order, for Mangler enchant: only
    // for those the tile counts (max-level raiders), to keep the file small
    if (isRaider(m, config.gearMinLevel) && atMaxLevel(m, config)) row.unenchanted = items.filter((g) => g.needsEnchant && slotsOf(m).includes(g.slot))
      .sort((a, b) => GEAR_SLOTS.indexOf(a.slot) - GEAR_SLOTS.indexOf(b.slot))
      .map(({ slot, id }) => {
        const [name, quality, icon] = history.items[id] || [];
        return { slot, id, name, quality, icon };
      });
    // Levels gained in the last 7 days, for the levelling tile: since the first day in them
    // that has their level (snapshots from before levels were kept have none). Only for
    // raiders still levelling, the ones that tile counts
    if (isRaider(m, config.gearMinLevel) && !atMaxLevel(m, config)) {
      const from = dates.find((d) => d >= since(7) && history.days[d][m.slug]?.level != null);
      row.levels7 = from ? m.level - history.days[from][m.slug].level : null;
    }
    stats[m.slug] = row;
  }
  // Each scored raider's score against their BiS (loot-rules.mjs teamScores, as the Pre-BiS
  // page's Score), 0 to 1
  const scores = loot ? teamScores(loot, members, config) : {};
  for (const [slug, share] of Object.entries(scores)) if (stats[slug]) stats[slug].score = Math.round(share * 1e4) / 1e4;
  // Today's tile counts, same rules as the page (officer-rules.mjs), kept per day so the
  // tiles can show how they've moved (the trend since a week ago). The Gear-score tile's is the
  // team's average score in percent (one decimal), not a count; none without scores
  const counts = officerCounts(members, (m) => stats[m.slug] || {}, config);
  const shares = Object.values(scores);
  counts.score = shares.length ? Math.round((shares.reduce((a, b) => a + b, 0) / shares.length) * 1000) / 10 : null;
  history.counts[today] = counts;

  // A few are normal (two wand users are a fraction off); many more means Blizzard changed theirs
  if (mismatches) console.log(`Exact item level, rounded down, isn't Blizzard's for ${mismatches} character(s).`);

  // Opened with the previous password: always rewrite, so they move to the new one
  const kept = (box) => (box?.current ? box.value : null);
  const wroteHistory = await writeBox(historyFile, password, history, kept(oldHistory));
  const seen = { ...updateSeen(seenMoved ? null : oldSeen?.value, members, moved ? {} : oldHistory?.value.days, new Date().toISOString()), source };
  const wroteSeen = await writeBox(seenFile, password, seen, kept(oldSeen));
  const wroteOfficer = await writeBox(officerFile, password, { stats, days7: covered(7), counts: history.counts }, kept(oldOfficer));
  console.log(`Officer data: history ${wroteHistory ? 'updated' : 'unchanged'}, stats ${wroteOfficer ? 'updated' : 'unchanged'}, seen items ${wroteSeen ? 'updated' : 'unchanged'} (${dates.length} day(s) of history).`);
}
