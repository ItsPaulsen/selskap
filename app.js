import {
  STALE_DAYS, needsEnchant, isRaider, atMaxLevel, behindBy, behindXpShare, teamMedian, teamLevels, levelling,
  officerLists, KIT_DAYS,
} from './officer-rules.mjs';
import { CLASSES } from './classes.mjs';

// Classic talent tree icons, by class id and tree name as the API returns it
const SPEC_ICONS = {
  1: { Arms: 'ability_warrior_savageblow', Fury: 'ability_warrior_innerrage', Protection: 'ability_warrior_defensivestance' },
  2: { Holy: 'spell_holy_holybolt', Protection: 'spell_holy_devotionaura', Retribution: 'spell_holy_auraoflight' },
  3: { 'Beast Mastery': 'ability_hunter_beasttaming', Marksmanship: 'ability_marksmanship', Survival: 'ability_hunter_swiftstrike' },
  4: { Assassination: 'ability_rogue_eviscerate', Combat: 'ability_backstab', Subtlety: 'ability_stealth' },
  5: { Discipline: 'spell_holy_wordfortitude', Holy: 'spell_holy_guardianspirit', Shadow: 'spell_shadow_shadowwordpain' },
  7: { Elemental: 'spell_nature_lightning', Enhancement: 'spell_nature_lightningshield', Restoration: 'spell_nature_magicimmunity' },
  8: { Arcane: 'spell_holy_magicalsentry', Fire: 'spell_fire_firebolt02', Frost: 'spell_frost_frostbolt02' },
  9: { Affliction: 'spell_shadow_deathcoil', Demonology: 'spell_shadow_metamorphosis', Destruction: 'spell_shadow_rainoffire' },
  // Feral and Guardian are split from the Feral Combat tree by talents in the fetch script
  11: { Balance: 'spell_nature_starfall', Feral: 'ability_druid_catform', 'Feral Combat': 'ability_druid_catform', Guardian: 'ability_racial_bearform', Restoration: 'spell_nature_healingtouch' },
};

// Slot order in the gear strip. null = small visual gap between groups.
const SLOTS = [
  ['HEAD', 'Head'], ['NECK', 'Neck'], ['SHOULDER', 'Shoulders'], ['BACK', 'Back'],
  ['CHEST', 'Chest'], ['WRIST', 'Wrist'], ['HANDS', 'Hands'], ['WAIST', 'Waist'],
  ['LEGS', 'Legs'], ['FEET', 'Feet'], null,
  ['FINGER_1', 'Ring 1'], ['FINGER_2', 'Ring 2'], ['TRINKET_1', 'Trinket 1'], ['TRINKET_2', 'Trinket 2'], null,
  ['MAIN_HAND', 'Main hand'], ['OFF_HAND', 'Off hand'], ['RANGED', 'Ranged'],
];
// Wowhead's icon CDN has every icon; Blizzard's is missing some of the newer SoD ones
const ICON_URL = (icon) => `https://wow.zamimg.com/images/wow/icons/large/${icon}.jpg`;
const iconStyle = (item) => (item.icon ? ` style="background-image:url('${ICON_URL(esc(item.icon))}')"` : '');
const WOWHEAD_URL = (id) => `https://www.wowhead.com/classic/item=${id}`;
// What Wowhead's tooltip needs besides the item: its enchant and, for a set piece, the
// pieces worn (the gear links' data-wowhead, which the tooltip and item sheet ask with)
const itemParams = (item, st) => [item.enchantId && `ench=${item.enchantId}`, item.set && `pcs=${st.pieces}`].filter(Boolean).join('&');
// Puts those on the gear link, for the tooltip's query
function whData(item, st) {
  const params = itemParams(item, st);
  return params ? ` data-wowhead="${esc(params)}"` : '';
}
const REAL_SLOTS = SLOTS.filter(Boolean);

// sort: set by sortMenu to the default for where the guild is (level, item level, parse)
const state = { search: '', classId: '', sort: null, open: null };
let data = null;
let config = {};

const $ = (sel) => document.querySelector(sel);
// The reduced-motion setting: no slides, smooth scrolling or moving podium lights
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function stats(m) {
  if (!m.gear) return null;
  const bySlot = Object.fromEntries(m.gear.map((g) => [g.slot, g]));
  // Enchants only matter at max level (nobody enchants levelling gear), as on the officer
  // tile: below it nothing is marked missing, in the gear or the "Mangler enchant" sort
  const enchants = atMaxLevel(m, config);
  const missing = enchants ? REAL_SLOTS.filter(([s]) => needsEnchant(bySlot[s])).length : 0;
  const pieces = m.gear.map((g) => g.id).join(':');
  return { bySlot, missing, pieces, enchants };
}
// An item missing an enchant that counts (see stats)
const lacksEnchant = (st, item) => st.enchants && needsEnchant(item);

// Only the raid team for now (the Raiders / Max level tabs were removed); see officer-rules.mjs
const inView = (m) => isRaider(m, data.gearMinLevel);

// Everything except the class filter: the view, the search and the enchant sort.
// The class chips count with this, so their numbers follow the search.
function matches(m) {
  if (!inView(m)) return false;
  // Every word must match the name, class, spec or an equipped item, so
  // "elemental sham" and "rogue dragonstalker" both work
  const terms = searchTerms();
  if (terms.length) {
    const haystack = (m._haystack ??= [m.name, CLASSES[m.classId]?.name, m.spec?.name, ...(m.gear || []).map((g) => g.name)].join(' ').toLowerCase());
    if (!terms.every((t) => haystack.includes(t))) return false;
  }
  // When sorting by missing enchants, only show the ones that have something to fix; by
  // parse, only the ones who have parses
  if (state.sort === 'enchants' && !m._stats?.missing) return false;
  if (state.sort === 'parse' && !hasParses(m)) return false;
  return true;
}

// Norwegian alphabet order, so Æ, Ø and Å come after Z (ties in every sort)
const byName = (a, b) => a.name.localeCompare(b.name, 'nb');

const searchTerms = () => state.search.trim().toLowerCase().split(/\s+/).filter(Boolean);

// Item search highlighting. Decided once per search: the words that match some
// item on anyone are "item words" (so a name-only search like "fezeles" dims nothing).
// While there are any, every row dims its strip and lights only its matching items;
// a character who's listed because of their name but has none stays fully dimmed.
let itemWords = [];
const updateItemWords = () => {
  itemWords = searchTerms().filter((t) => data.members.some((m) => m.gear?.some((g) => g.name.toLowerCase().includes(t))));
};

// Matching items for one character, going by the item words found in their own gear
// (so "rogue duskwraith" highlights by "duskwraith": no item has "rogue"): items with all
// of them (e.g. "dragonstalker helm"), or, if no single item has them all, any of them.
// None of their items match (found by name, say): nothing to light up, so nothing dims
function itemHits(m) {
  if (!itemWords.length) return null;
  const names = (m.gear || []).map((g) => [g, g.name.toLowerCase()]);
  const words = itemWords.filter((w) => names.some(([, n]) => n.includes(w)));
  if (!words.length) return null;
  const all = names.filter(([, n]) => words.every((w) => n.includes(w)));
  const hits = all.length ? all : names.filter(([, n]) => words.some((w) => n.includes(w)));
  return new Set(hits.map(([g]) => g));
}

function filtered() {
  let list = data.members.filter((m) => matches(m) && (!state.classId || String(m.classId) === state.classId));

  const s = (m) => m._stats || { missing: 0 };
  // At max level, who got there first (the race, see racePlaces), so first place is on top;
  // those without a time (already there when the site first saw them) after
  const reached = new Map(newsEvents().filter((e) => e.type === 'max').map((e) => [e.slug, e.ms]));
  const reachedAt = (m) => reached.get(m.slug) ?? Number.MAX_SAFE_INTEGER;
  const sorters = {
    ilvl: (a, b) => (b.ilvl || 0) - (a.ilvl || 0) || byName(a, b),
    level: (a, b) => b.level - a.level || reachedAt(a) - reachedAt(b) || (b.ilvl || 0) - (a.ilvl || 0) || byName(a, b),
    // Best parse average, high to low (only those with parses are listed, see matches)
    parse: (a, b) => b.parses.avg - a.parses.avg || sorters.ilvl(a, b),
    enchants: (a, b) => s(b).missing - s(a).missing || byName(a, b),
  };
  return list.sort(sorters[state.sort]);
}

// Armor on one line; rings through ranged/relic as a second group that
// drops to its own line when the row is too narrow
function renderStrip(st, hits) {
  const cell = (slot) => {
    if (!slot) return '<span class="gap"></span>';
    // A plain picture of the gear: no links or tooltips here, the open view has those
    const item = st.bySlot[slot[0]];
    if (!item) return '<i class="icon is-empty"></i>';
    const warn = lacksEnchant(st, item);
    const hit = hits?.has(item) ? ' is-hit' : '';
    return `<i class="icon q-${item.quality}${warn ? ' no-ench' : ''}${hit}"${iconStyle(item)}></i>`;
  };
  const split = SLOTS.indexOf(null);
  const armor = SLOTS.slice(0, split).map(cell).join('');
  const rest = SLOTS.slice(split + 1).map(cell).join('');
  return `<span class="grp">${armor}</span><span class="grp">${rest}</span>`;
}

// Armory layout: two columns around the character, all weapons under the wrist and the
// rings and trinkets under the feet, each group set apart as in the row's strip.
// Empty weapon slots (no off hand, no relic) are left out.
const PAPERDOLL = {
  left: ['HEAD', 'NECK', 'SHOULDER', 'BACK', 'CHEST', 'WRIST'],
  weapons: ['MAIN_HAND', 'OFF_HAND', 'RANGED'],
  right: ['HANDS', 'WAIST', 'LEGS', 'FEET'],
  jewellery: ['FINGER_1', 'FINGER_2', 'TRINKET_1', 'TRINKET_2'],
};

function renderSlot(st, key, hits) {
  const item = st.bySlot[key];
  if (!item) return '<div class="slot is-empty"><i class="icon"></i></div>';
  const hit = hits?.has(item) ? ' is-hit' : '';
  const ench = item.enchant
    ? `<span class="ench">${esc(item.enchant)}</span>`
    : lacksEnchant(st, item) ? '<span class="ench missing">Ingen enchant</span>' : '';
  const link = `href="${WOWHEAD_URL(item.id)}"${whData(item, st)} target="_blank" rel="noopener"`;
  return `<div class="slot${hit}">
    <a class="icon q-${item.quality}"${iconStyle(item)} ${link} aria-label="${esc(item.name)}"></a>
    <span class="slot-text"><span class="t-${item.quality}">${esc(item.name)}</span>${ench}</span>
  </div>`;
}

// ── Parses (Warcraft Logs) ─────────────────────────────────────────────────
// Best parses for the raid tier in data.raid (see scripts/parses.mjs): m.parses is
// { avg, best: [per boss in raid order, null if not killed] }. Coloured by Warcraft Logs'
// brackets, whose colours everyone knows (most are the item quality colours)
const PARSE_BRACKETS = [[100, 'gold'], [99, 'pink'], [95, 'orange'], [75, 'purple'], [50, 'blue'], [25, 'green'], [0, 'grey']];
const parseClass = (v) => `parse parse--${PARSE_BRACKETS.find(([min]) => v >= min)[1]}`;
// Boss portraits and raid art by Warcraft Logs ID: a boss's or tier's icon (the raid's
// first release, which has the art; see scripts/parses.mjs), or its own ID in older data
const BOSS_ICON_URL = (b) => `https://assets.rpglogs.com/img/warcraft/bosses/${b.icon ?? b.id}-icon.jpg`;
const RAID_ICON_URL = (r) => `https://assets.rpglogs.com/img/warcraft/zones/zone-${r.icon ?? r.id}.png`;
const hasParses = (m) => Boolean(data.raid && m.parses?.avg != null);
const parseAvg = (m) => m.parses.avg.toFixed(1);
// A character's tiers, each { raid, parses }: the current one first, always (parses null
// while they have none there: a new tier has just come, and it's the one that counts), then
// the older ones in data.pastRaids they have parses in (m.pastParses, by zone ID), newest first
const parseTiers = (m) => (data.raid ? [
  { raid: data.raid, parses: hasParses(m) ? m.parses : null },
  ...(data.pastRaids || []).map((raid) => ({ raid, parses: m.pastParses?.[raid.id] })).filter((t) => t.parses?.avg != null),
] : []);
// The panel and the sheet show for anyone with parses in any tier
const showsParses = (m) => parseTiers(m).some((t) => t.parses);
// A tier's average in the panel and the sheet; a grey dash with none in it
const tierAvg = (parses) => (parses
  ? `<span class="parses__avg ${parseClass(parses.avg)}">${parses.avg.toFixed(1)}</span>`
  : '<span class="parses__avg is-none">–</span>');

// In the open view, under the gear: the tier and the average, and on desktop one bar per
// boss with its parse under it. The bars are one quiet colour and the numbers plain, so
// the average is the one parse colour here; hovering a bar names its boss. Detaljer opens the sheet.
// Always the current tier: with parses only in older ones, a dash and empty bars
function renderParses(m) {
  if (!showsParses(m)) return '';
  const parses = hasParses(m) ? m.parses : null;
  const bars = data.raid.bosses.map((b, i) => {
    const v = parses?.best[i];
    // Unkilled: a low stub and a dash, so the gap shows
    return `<li class="parses__boss${v == null ? ' is-none' : ''}" data-boss="${esc(b.name)}">
      <span class="parses__track"><span class="parses__fill" style="height: ${v == null ? 0 : Math.max(v, 2)}%"></span></span>
      <span class="parses__num">${v ?? '–'}</span>
    </li>`;
  }).join('');
  return `<section class="parses" aria-label="Parses">
    <div class="parses__sum">
      <span class="parses__tier">${esc(data.raid.name)}</span>
      ${tierAvg(parses)}
      <button class="pill-button parses__more" type="button" data-parses="${esc(m.slug)}">Detaljer${tabler('chevronRight', 'pill-button__icon')}</button>
    </div>
    <ol class="parses__bars" aria-hidden="true">${bars}</ol>
  </section>`;
}

// Spinner (design system): a faint track with an arc that grows and shrinks as it turns
const SPINNER = `<svg class="spinner" viewBox="0 0 50 50" aria-hidden="true">
  <circle class="spinner__track" cx="25" cy="25" r="20" fill="none" stroke-width="5"/>
  <circle class="spinner__arc" cx="25" cy="25" r="20" fill="none" stroke-width="5"/>
</svg>`;

// figureReady: false while the character picture is still loading, which puts a spinner
// in its place until it's there. Under the picture, the item level: the row's line only says
// it when sorting by it (phones have no picture, and so no item level here either)
function renderDetail(m, st, figureReady = true) {
  // Searching for an item: the gear view lights it up and dims the rest, like the strip
  const hits = itemHits(m);
  const col = (keys) => keys.map((k) => renderSlot(st, k, hits)).join('');
  const figure = (figureReady ? '' : SPINNER) + (m.render
    ? `<div class="render" style="background-image:url('${esc(m.render)}')"></div>`
    : m.avatar ? `<img class="avatar" src="${esc(m.avatar)}" alt="">` : '');
  return `<div class="detail"><div class="doll${hits ? ' is-searching' : ''}">
    <div class="doll-col left">${col(PAPERDOLL.left)}<div class="weapons">${col(PAPERDOLL.weapons.filter((k) => st.bySlot[k]))}</div></div>
    <div class="doll-figure${figureReady ? '' : ' is-loading'}">${figure}${m.ilvl ? `<span class="doll-ilvl"><b>${m.ilvl}</b> ilvl</span>` : ''}</div>
    <div class="doll-col right">${col(PAPERDOLL.right)}<div class="jewellery">${col(PAPERDOLL.jewellery)}</div></div>
  </div>${renderParses(m)}</div>`;
}

// Spec icon, falling back to the class icon when the spec is unknown
const specIcon = (m) => SPEC_ICONS[m.classId]?.[m.spec?.name] || `classicon_${(CLASSES[m.classId]?.name || 'unknown').toLowerCase()}`;

// The level on the spec icon, only while a character is below max level (config.json),
// or for everyone while sorting by level: then it's the number the list goes by
const maxLevel = () => config.maxLevel || 60;
const levelBadge = (m) => (m.level < maxLevel() || state.sort === 'level'
  ? `<span class="level" aria-label="Level ${m.level}">${m.level}</span>` : '');

// The spec by name ("Feral Combat" is split into Feral and Guardian by the fetch)
const specName = (m) => m.spec?.name.replace(' Combat', '') || CLASSES[m.classId]?.name || '';

// A plain number and a muted unit. The parse's colour waits for the open view: the row
// has the class colour already. By level, the level is on the spec icon, so the line
// says the spec
function subLine(m) {
  if (state.sort === 'level') return esc(specName(m));
  if (state.sort === 'parse') return `<span title="Beste snitt, ${esc(data.raid.name)}"><b>${parseAvg(m)}</b> parse</span>`;
  // "8 items uten enchant", "1 item uten enchant"
  if (state.sort === 'enchants') {
    const n = m._stats.missing;
    return `<b>${n}</b> ${n === 1 ? 'item' : 'items'} uten enchant`;
  }
  return m.ilvl ? `<b>${m.ilvl}</b> ilvl` : '';
}

// Parses only count once a raid's worth (config.raidSize, 20) of the team has them: before
// that, two people with a first log aren't a ranking. Then the Parse sort appears (sortMenu)
// and the top three get their medals
const parseTeam = () => data.members.filter((m) => inView(m) && hasParses(m));
const parsesReady = (team = parseTeam()) => team.length >= (config.raidSize || 20);

// The raid team's top three by parse: { slug: 1, 2 or 3 }, for the gold, silver and bronze
// lights, by every sort, since they're the best. A place is one more than the number of
// teammates with a higher average, so a tie shares one (two golds, then bronze). From the
// whole team, not the filtered list, so a search or class filter never hands a place to
// someone else
function parsePlaces() {
  const team = parseTeam();
  if (!parsesReady(team)) return new Map();
  // Best first: a place is where the first average as good as theirs sits, plus one
  const avgs = team.map((m) => m.parses.avg).sort((a, b) => b - a);
  const places = team.map((m) => [m.slug, avgs.indexOf(m.parses.avg) + 1]);
  return new Map(places.filter(([, place]) => place <= 3));
}
const PLACE_WORDS = { 1: 'førsteplass', 2: 'andreplass', 3: 'tredjeplass' };

// Before parses rank anyone (levelling, then the first raids): the race to max level. The
// first three of the raid team to get there (the fetch's events, see newsEvents), by when the
// fetch saw it: to the hour, so the same hour shares a place. As with parses, a place is one
// more than the number who got there sooner
function racePlaces() {
  const reached = newsEvents().filter((e) => e.type === 'max');
  const times = reached.map((e) => e.ms).sort((a, b) => a - b);
  return new Map(reached.map((e) => [e.slug, times.indexOf(e.ms) + 1]).filter(([, place]) => place <= 3));
}
const RACE_WORDS = { 1: 'først', 2: 'nummer to', 3: 'nummer tre' };

// Who has the gold, silver and bronze lights, and what a screen reader says about it
function podium() {
  return parsesReady()
    ? { places: parsePlaces(), words: (place) => `${PLACE_WORDS[place]} på parse i raidteamet` }
    : { places: racePlaces(), words: (place) => `${RACE_WORDS[place]} til level ${maxLevel()} i raidteamet` };
}

// The top three's light (.podium__ring in styles.css) runs round the character's edge: a
// line of light that slides through four strips, one per edge, one after the other, so at
// a corner it's partly on both and bends round it at its full length. Each strip's light
// is a transform animation, which the compositor runs without the main thread. The
// timings depend on the edge's size, so they're set from it, and again whenever it changes
// (a resize, the gear strip wrapping, every frame of opening or closing). It moves at one
// speed on every screen and round an open character too, where a lap just takes longer
// and the line is longer, and it stays on its point of the edge while the size changes.
// Closed rows keep in step on the page's clock: closing, the light goes at once
// (.is-rejoining) and fades back in at its place on the clock when it's closed, so it's
// never seen to jump. Each character's light keeps its place across re-renders (every
// keystroke in the search) in lightState.

// The ring: four edge strips, each with its light (a line and its glow)
const PODIUM_RING = `<span class="podium__ring" aria-hidden="true">${'<span class="podium__edge"><span class="podium__light"></span></span>'.repeat(4)}</span>`;
// px per ms: round a phone's closed row in about 5 seconds, a desktop one in about 14
const PODIUM_LIGHT_SPEED = 0.16;
const podiumObserver = new ResizeObserver((entries) => entries.forEach((e) => runPodiumLight(e.target)));
// Back on screen after scrolling away, it's made anew (from the clock): Safari can leave an
// animation stopped once its row has been off screen
const podiumOnScreen = new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && runPodiumLight(e.target)));
// slug → { along, at, w, h, length }: how far round the light's head was (px from the
// top-left corner, clockwise) at a time, the ring it was on and the line's length
const lightState = new Map();
const lightAlong = (st, now) => (st.along + (now - st.at) * PODIUM_LIGHT_SPEED) % (2 * (st.w + st.h));

// Where a light at `was` on the old ring is on a new one of the same width: the same point,
// on the same side. On the bottom it keeps its place across and moves with the bottom edge;
// on a side it keeps its height, as far down as the new bottom goes
function samePoint(was, w, oh, h) {
  if (was <= w) return was;
  if (was <= w + oh) return w + Math.min(was - w, h);
  if (was <= 2 * w + oh) return w + h + (was - w - oh);
  return 2 * w + h + (h - Math.min(oh - (was - 2 * w - oh), h));
}

// Where one edge's light is when the head of the line is `d` round from the top-left
// corner: the line's start on the strip is the head's distance into the edge less the
// line's length, from off the strip before it (-length) to off it after (len), where it
// waits for the next lap. `end`: arriving at d (at the edge's start, a lap's end)
function edgeAt(start, len, length, perimeter, d, end = false) {
  const m = (((d - start) % perimeter) + perimeter) % perimeter;
  return Math.min((end && m === 0 ? perimeter : m) - length, len);
}

// One edge's light over a lap: straight between the points where it comes on and goes off,
// and a jump from after to before (unseen, both off the strip) as the head passes the
// edge's start
function edgeKeyframes(start, len, length, perimeter) {
  const points = [...new Set([0, start % perimeter, (start + len + length) % perimeter, perimeter])].sort((a, b) => a - b);
  const frames = [];
  for (const d of points) {
    // Arriving at d, then leaving it (two frames at one point: a jump)
    const values = [d > 0 && edgeAt(start, len, length, perimeter, d, true), d < perimeter && edgeAt(start, len, length, perimeter, d)].filter((v) => v !== false);
    for (const v of new Set(values)) frames.push({ transform: `translateX(${v}px)`, offset: d / perimeter });
  }
  return frames;
}

function runPodiumLight(ring) {
  const li = ring.parentElement;
  const row = li.querySelector('.row');
  const slug = row.dataset.slug;
  const w = ring.offsetWidth, h = ring.offsetHeight;
  if (!w || !h) return;
  const rowH = row.offsetHeight;
  const perimeter = 2 * (w + h);
  const closed = h <= rowH + 1;
  const now = performance.now();
  // Where the page's clock has a closed row's light
  const clock = (now * PODIUM_LIGHT_SPEED) % perimeter;
  const old = lightState.get(slug);
  let along;
  if (!old) along = closed ? clock : 0;
  else if (old.w !== w) along = (lightAlong(old, now) / (2 * (old.w + old.h))) * perimeter;
  else along = samePoint(lightAlong(old, now), w, old.h, h);
  // The line: twice the closed row's height, less a little; open, as much longer as the
  // edge is, and three times that again, growing with the slide (how far the open view is
  // down: its content's full height even while the slide clips it). Never so long that
  // it's on both ends of an edge at once
  const view = row.nextElementSibling;
  const opened = view ? Math.min(1, (h - rowH) / Math.max(1, view.scrollHeight)) : 0;
  const length = Math.min((4 * rowH - 16) * (perimeter / (2 * (w + rowH))) * (1 + 2 * opened), perimeter - Math.max(w, h) - 1);
  // `along` is the line's head, so a longer line would grow only behind it: move the head
  // on by half the change, so it grows (and shrinks) the same at both ends
  if (old?.length && !closed) along = (((along + (length - old.length) / 2) % perimeter) + perimeter) % perimeter;
  const offClock = Math.min(Math.abs(clock - along), perimeter - Math.abs(clock - along)) > 1;
  if (closed) along = clock;
  lightState.set(slug, { along, at: now, w, h, length });

  // The four edges, clockwise from the top-left corner: where each starts along the way
  // round, its length, and where its strip sits (turned so it runs the same way)
  const edges = [
    [0, w, 'translate(0, 0)'],
    [w, h, `translate(${w}px, 0) rotate(90deg)`],
    [w + h, w, `translate(${w}px, ${h}px) rotate(180deg)`],
    [2 * w + h, h, `translate(0, ${h}px) rotate(270deg)`],
  ];
  const strips = li.querySelectorAll('.podium__edge');
  edges.forEach(([start, len, place], i) => {
    const strip = strips[i];
    const light = strip.firstElementChild;
    strip.style.width = `${len}px`;
    strip.style.transform = place;
    light.style.width = `${length}px`;
    light.getAnimations().forEach((a) => a.cancel());
    if (reduceMotion.matches) {
      // Still: on the top edge, near its start
      light.style.transform = `translateX(${i ? -length : Math.min(24, len - length)}px)`;
      return;
    }
    // Where the animation has it now: a new animation starts a frame later, and until then
    // this shows (as every frame of opening or closing makes a new one, anywhere else
    // would flicker)
    light.style.transform = `translateX(${edgeAt(start, len, length, perimeter, along)}px)`;
    const anim = light.animate(edgeKeyframes(start, len, length, perimeter), { duration: perimeter / PODIUM_LIGHT_SPEED, iterations: Infinity });
    anim.currentTime = along / PODIUM_LIGHT_SPEED;
  });

  // Closing: gone at once. Closed: on the clock, and if it was gone or out of step, hidden
  // in the same frame it moves there, then faded back in. Opening again: back at once
  if (old?.w === w && h < old.h && !closed) li.classList.add('is-rejoining');
  else if (old?.w === w && h > old.h) li.classList.remove('is-rejoining');
  if (closed && (offClock || li.classList.contains('is-rejoining'))) {
    li.classList.add('is-rejoining');
    requestAnimationFrame(() => requestAnimationFrame(() => li.classList.remove('is-rejoining')));
  }
}

// After each render: the new rings, if any (observing one runs it once)
function startPodiumLights() {
  podiumObserver.disconnect();
  podiumOnScreen.disconnect();
  document.querySelectorAll('.podium__ring').forEach((ring) => {
    podiumObserver.observe(ring);
    podiumOnScreen.observe(ring);
  });
}
reduceMotion.addEventListener('change', startPodiumLights);

function renderRow(m, { places, words }) {
  // Searching for an item: highlight it in the strip and dim the rest
  const hits = itemHits(m);
  const cls = CLASSES[m.classId] || { name: 'Unknown', color: '#666' };
  const st = m._stats;
  const open = state.open === m.slug;
  // Class is left out: the name color and spec icon already say it (still searchable)
  // The spec icon says the spec (name and talent points on hover); below the name, the one
  // number the list is sorted by: the reason the character is where it is
  const sub = `<span class="sub">${subLine(m)}</span>`;
  const specTitle = m.spec ? `${specName(m)}: ${m.spec.trees}` : cls.name;
  const place = places.get(m.slug);

  // The ring goes round the whole character, so it follows the open view's height too
  return `<li${place ? ` class="podium podium--${place}"` : ''}>
    ${place ? PODIUM_RING : ''}
    <div class="row" data-slug="${esc(m.slug)}" role="button" tabindex="0" aria-expanded="${open}">
      <span class="spec-icon" title="${esc(specTitle)}" style="background-image:url('${ICON_URL(specIcon(m))}')">${levelBadge(m)}</span>
      <span class="who"><span class="name" style="color:${cls.color}">${esc(m.name)}</span>${place ? `<span class="sr-only">, ${words(place)}</span>` : ''}${sub}</span>
      <div class="strip-wrap" aria-hidden="true"><div class="strip${hits ? ' is-searching' : ''}">${renderStrip(st, hits)}</div></div>
      ${tabler('chevron', 'row__chevron')}
    </div>
    ${open ? renderDetail(m, st) : ''}
  </li>`;
}

function render() {
  updateItemWords();
  const list = filtered();
  // An open character stays open while it's in the results; filtered out, it closes for
  // good (rather than coming back open when the search or class filter is cleared)
  if (state.open && !list.some((m) => m.slug === state.open)) state.open = null;
  syncLink();
  doneLoading();
  // The red missing-enchant marks under the gear only show when sorting by them
  $('#roster').classList.toggle('show-enchants', state.sort === 'enchants');
  const places = podium();
  $('#roster').innerHTML = list.length
    ? list.map((m) => renderRow(m, places)).join('')
    : state.sort === 'enchants'
      ? '<li class="empty"><strong>No missing enchants.</strong>Everyone here is fully enchanted.</li>'
      : state.sort === 'parse' && !state.search
        ? '<li class="empty"><strong>Ingen parses her</strong></li>'
        : '<li class="empty"><strong>Ingen treff 😕</strong></li>';
  startPodiumLights();
}

// The loading skeletons go on the first render, or when there's nothing to render
function doneLoading() {
  $('.sk-news')?.remove();
  $('.roster-card').classList.remove('is-loading');
  $('#roster').removeAttribute('aria-busy');
  $('#roster-status')?.remove();
}

function renderEmpty() {
  doneLoading();
  $('#roster').innerHTML = `<li class="empty">
    <strong>No roster data yet.</strong>
    Run the “Fetch roster” workflow in the repo’s Actions tab. The page fills in once it has finished.
  </li>`;
  $('.controls').hidden = true;
}

// Lock page scroll while a modal (the password dialog, the sheet) is open, padding by
// the scrollbar's width (0 with overlay scrollbars) so the layout stays put
const lockedDialogs = new WeakSet();
function lockScroll(dialog) {
  const root = document.documentElement;
  if (!root.classList.contains('is-locked')) {
    const bar = innerWidth - root.clientWidth;
    root.style.paddingRight = bar ? `${bar}px` : '';
    // Positioned-to-the-viewport things (the lock button) need the same offset
    root.style.setProperty('--scrollbar-comp', `${bar}px`);
    root.classList.add('is-locked');
  }
  // One listener per dialog. The close event arrives a moment after close(), so only
  // unlock when no dialog is open by then (closing one and opening another at once)
  if (lockedDialogs.has(dialog)) return;
  lockedDialogs.add(dialog);
  dialog.addEventListener('close', () => {
    if (document.querySelector('dialog[open]')) return;
    root.classList.remove('is-locked');
    root.style.paddingRight = '';
    root.style.removeProperty('--scrollbar-comp');
  });
}

// Scroll area (design system): native scrolling with the platform bar hidden and a
// thin thumb of our own, shown on hover and while scrolling, so it reads the same on
// every OS (no overlay bar that hides on macOS, no fixed gutter on Windows)
function scrollArea(area) {
  const MIN_THUMB = 24; // keep it grabbable on long lists
  const SLACK = 8; // sub-pixel overflow on content that fits shouldn't show a bar
  const viewport = area.querySelector('.scroll-area__viewport');
  const bar = area.querySelector('.scroll-area__bar');
  const thumb = area.querySelector('.scroll-area__thumb');
  let hideTimer;
  const update = () => {
    const { scrollHeight, clientHeight, scrollTop } = viewport;
    const overflow = scrollHeight - clientHeight;
    area.dataset.scrollable = String(overflow > SLACK);
    if (overflow <= SLACK) return;
    const track = bar.clientHeight;
    const height = Math.max(MIN_THUMB, (clientHeight / scrollHeight) * track);
    thumb.style.height = `${height}px`;
    thumb.style.top = `${(scrollTop / overflow) * (track - height)}px`;
  };
  viewport.addEventListener('scroll', () => {
    update();
    area.classList.add('is-scrolling');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => area.classList.remove('is-scrolling'), 700);
  }, { passive: true });
  // The list is refilled on every open: watch the viewport and its content
  const ro = new ResizeObserver(update);
  ro.observe(viewport);
  [...viewport.children].forEach((child) => ro.observe(child));
  // Drag: pointer movement maps to scrollTop by the track-to-content ratio
  thumb.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const startY = e.clientY;
    const startScroll = viewport.scrollTop;
    const overflow = viewport.scrollHeight - viewport.clientHeight;
    const range = bar.clientHeight - thumb.offsetHeight;
    if (range <= 0) return;
    area.classList.add('is-dragging');
    thumb.setPointerCapture(e.pointerId);
    const move = (ev) => { viewport.scrollTop = startScroll + ((ev.clientY - startY) / range) * overflow; };
    const up = () => {
      area.classList.remove('is-dragging');
      thumb.removeEventListener('pointermove', move);
      thumb.removeEventListener('pointerup', up);
      thumb.removeEventListener('pointercancel', up);
    };
    thumb.addEventListener('pointermove', move);
    thumb.addEventListener('pointerup', up);
    thumb.addEventListener('pointercancel', up);
  });
  // A click on the track pages toward it, like a native bar
  bar.addEventListener('pointerdown', (e) => {
    if (e.target === thumb) return;
    const dir = e.clientY < thumb.getBoundingClientRect().top ? -1 : 1;
    viewport.scrollBy({ top: dir * viewport.clientHeight * 0.9, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  });
  update();
}

// Accordion slide, same timing as the design system's --motion-default
const MOTION = { duration: 150, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' };
// Tailwind's sm, as in the CSS: below it the gear view has no character picture
const phoneLayout = matchMedia('(max-width: 639px)');
const rowFor = (slug) => $(`.row[data-slug="${CSS.escape(slug)}"]`);

async function collapse(slug) {
  const row = slug && rowFor(slug);
  if (!row) return;
  row.setAttribute('aria-expanded', 'false');
  const detail = row.nextElementSibling;
  await slide(detail, 'close');
  detail?.remove();
}

// Character pictures, loaded and decoded ahead of time: on hover or focus of a row, so it's
// usually ready by the click. Phones don't show the picture, so they never load it
const pictures = new Map(); // src -> promise, settled once decoded (or failed)
const decoded = new Set();
const pictureOf = (m) => !phoneLayout.matches && (m.render || m.avatar);
function loadPicture(src) {
  if (!pictures.has(src)) {
    const img = new Image();
    img.src = src;
    pictures.set(src, img.decode().catch(() => {}).then(() => decoded.add(src)));
  }
  return pictures.get(src);
}
function preloadPicture(row) {
  const m = row && data?.members.find((x) => x.slug === row.dataset.slug);
  const src = m && pictureOf(m);
  if (src) loadPicture(src);
}

// instant: no slide (a character's link lands on them already open)
async function expand(slug, { instant = false } = {}) {
  const row = rowFor(slug);
  const m = data.members.find((x) => x.slug === slug);
  if (!row || !m) return;
  // Never wait for the picture: the row opens at once, with the picture if it's decoded,
  // otherwise a spinner in its place until it is (decoding it first keeps it from
  // popping in half-drawn mid-slide)
  const src = pictureOf(m);
  const ready = !src || decoded.has(src);
  row.setAttribute('aria-expanded', 'true');
  row.insertAdjacentHTML('afterend', renderDetail(m, m._stats, ready));
  const detail = row.nextElementSibling;
  if (!ready) loadPicture(src).then(() => detail.querySelector('.doll-figure')?.classList.remove('is-loading'));
  if (instant) return;
  // The hover surface covers the whole section as it opens and fades out alongside the
  // slide: set it without a transition, commit that style, then let it go
  const li = row.parentElement;
  li.classList.add('is-opening');
  getComputedStyle(li).backgroundColor;
  li.classList.remove('is-opening');
  await slide(detail, 'open');
}

// Opening/closing only touches the two affected rows, never the whole list,
// and both slides run at the same time
let animating = false;
async function toggle(slug) {
  if (animating) return;
  animating = true;
  const prev = state.open;
  state.open = prev === slug ? null : slug;
  // Fetch this character's item tooltips now, so a hover (or a tap's sheet) finds them ready
  if (state.open) prefetchTooltips(data.members.find((m) => m.slug === state.open));
  syncLink();
  // No re-render, so the clicked row keeps focus on its own (a focus() here scrolled/jumped)
  await Promise.all([collapse(prev), state.open && expand(state.open)]);
  animating = false;
}

// ── Links to a character ───────────────────────────────────────────────────
// The open character is in the address (…/henthe), so it can be copied and shared, and a
// link like that opens the page on them. A path, not a #: link previews (Discord) never see
// what's after a #, and the server fills in the character's own preview (api/_preview.mjs).
// Older #henthe links still open. Replaced rather than pushed: opening rows doesn't fill
// the back button
const linkedSlug = () => {
  try {
    return decodeURIComponent(location.hash.slice(1) || location.pathname.slice(1)).toLowerCase();
  } catch {
    return '';
  }
};
function syncLink() {
  const path = state.open ? `/${state.open}` : '/';
  if (location.pathname !== path || location.hash) history.replaceState(null, '', path + location.search);
}
async function openLinked(slug) {
  // The address cleared by hand: close whoever's open
  if (!slug) return state.open && toggle(state.open);
  const m = data.members.find((x) => decodeURIComponent(x.slug).toLowerCase() === slug);
  // Not someone the page lists (gone from the guild, a typo): the plain page
  if (!m || !inView(m)) return syncLink();
  if (state.open === m.slug) return;
  // The parse and enchant sorts list only some: then the one that lists everyone (the search
  // and class filter are cleared too, for a link opened in a tab that had them)
  if (!filtered().includes(m)) {
    state.search = '';
    $('#search').value = '';
    state.classId = '';
    if (!filtered().includes(m)) state.sort = levelling(data.members, rulesConfig()) ? 'level' : 'ilvl';
    sortMenu();
    drawChips();
    render();
  }
  const li = rowFor(m.slug).parentElement;
  // Someone else open (an old #link pasted into the tab): the usual slide from one to the
  // other, into view first, then to the top of the screen once the open view is in place
  if (state.open) {
    li.scrollIntoView({ block: 'start' });
    await toggle(m.slug);
    li.scrollIntoView({ block: 'start', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    return;
  }
  // Arriving by the link: already open and at the top, no slide or scrolling to watch (the
  // slide is for opening a row by hand)
  state.open = m.slug;
  prefetchTooltips(m);
  syncLink();
  await expand(m.slug, { instant: true });
  // Rows off screen skip layout (content-visibility in styles.css) and count as a closed
  // row's height, so the page isn't long enough to scroll it to the top: laid out until it
  // has been drawn on screen (back to auto any sooner and it's skipped once more, the page
  // shrinks for a frame and the scroll snaps back)
  li.style.contentVisibility = 'visible';
  li.scrollIntoView({ block: 'start' });
  requestAnimationFrame(() => requestAnimationFrame(() => { li.style.contentVisibility = ''; }));
}

async function slide(el, dir) {
  if (!el || reduceMotion.matches) return;
  const full = el.offsetHeight;
  const h = `${full}px`;
  // Content stays fully visible until the panel is down to 40% of its height,
  // and only fades in that last stretch
  const mid = { height: `${Math.round(full * 0.4)}px`, opacity: 1 };
  const frames = dir === 'open'
    ? [{ height: '0px', opacity: 0 }, { ...mid, offset: 0.4 }, { height: h, opacity: 1 }]
    : [{ height: h, opacity: 1 }, { ...mid, offset: 0.6 }, { height: '0px', opacity: 0 }];
  el.style.overflow = 'hidden';
  // A closing panel stays at 0 until the list re-renders, so it can't flash back open
  const fill = dir === 'close' ? 'forwards' : 'none';
  const anim = el.animate(frames, { ...MOTION, fill });
  // Don't rely on .finished alone (it can stall in background tabs); cap the wait
  await Promise.race([anim.finished.catch(() => {}), new Promise((r) => setTimeout(r, MOTION.duration + 50))]);
  el.style.overflow = '';
}

// Tabler outline icons (24px grid, 2px stroke), as in the design system
const TABLER = {
  chevron: '<path d="M6 9l6 6l6 -6"/>',
  chevronRight: '<path d="M9 6l6 6l-6 6"/>',
  arrowRight: '<path d="M5 12l14 0"/><path d="M13 18l6 -6"/><path d="M13 6l6 6"/>',
  externalLink: '<path d="M12 6h-6a2 2 0 0 0 -2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-6"/><path d="M11 13l9 -9"/><path d="M15 4h5v5"/>',
  sortAscending: '<path d="M4 6l7 0"/><path d="M4 12l7 0"/><path d="M4 18l9 0"/><path d="M15 9l3 -3l3 3"/><path d="M18 6l0 12"/>',
  check: '<path d="M5 12l5 5l10 -10"/>',
  x: '<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>',
  info: '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0"/><path d="M12 9h.01"/><path d="M11 12h1v4h1"/>',
  eye: '<path d="M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0"/><path d="M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6"/>',
  eyeOff: '<path d="M10.585 10.587a2 2 0 0 0 2.829 2.828"/><path d="M16.681 16.673a8.717 8.717 0 0 1 -4.681 1.327c-3.6 0 -6.6 -2 -9 -6c1.272 -2.12 2.712 -3.678 4.32 -4.674m2.86 -1.146a9.055 9.055 0 0 1 1.82 -.18c3.6 0 6.6 2 9 6c-.666 1.11 -1.379 2.067 -2.138 2.87"/><path d="M3 3l18 18"/>',
};
const tabler = (name, cls) =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TABLER[name]}</svg>`;

// Dropdown menu (design system pattern): a field-styled trigger opens a floating
// list with a check on the selected option. Native popover
// handles show/hide, outside click and Esc; this adds placement and the keyboard.
let menuCount = 0;
// compactIcon: a Tabler icon the trigger shrinks to on small screens (CSS decides when)
function menu(root, { label, value, options, onChange, compactIcon }) {
  const id = `menu-${++menuCount}`;
  root.innerHTML = `
    <button class="menu__trigger" type="button" popovertarget="${id}" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}" aria-label="${esc(label)}"></button>
    <div class="menu__list" id="${id}" popover role="listbox" aria-label="${esc(label)}">
      ${options.map((o) => `<button class="menu__item" type="button" role="option" tabindex="-1" data-value="${esc(o.value)}"><span>${esc(o.label)}</span>${tabler('check', 'menu__check')}</button>`).join('')}
    </div>`;
  const trigger = root.querySelector('.menu__trigger');
  const list = root.querySelector('.menu__list');
  const items = [...list.querySelectorAll('.menu__item')];

  const select = (v) => {
    value = v;
    const o = options.find((x) => x.value === v) || options[0];
    trigger.innerHTML = `${compactIcon ? tabler(compactIcon, 'menu__compact') : ''}<span class="menu__value">${esc(o.label)}</span>${tabler('chevron', 'menu__chevron')}`;
    // The name says what it's for and holds what it shows ("Sorter etter: Parse"), so voice
    // control finds it by the word on screen
    trigger.setAttribute('aria-label', `${label}: ${o.label}`);
    items.forEach((it) => it.setAttribute('aria-selected', String(it.dataset.value === v)));
  };
  // Fix the trigger to its widest option so it doesn't resize (and shift the
  // controls) when the choice changes. Re-measured once the web font has loaded.
  const fitWidth = () => {
    trigger.style.minWidth = '';
    const current = value; // select() updates value, so restore the real choice after measuring
    let widest = 0;
    for (const o of options) { select(o.value); widest = Math.max(widest, trigger.offsetWidth); }
    select(current);
    trigger.style.minWidth = `${Math.ceil(widest)}px`;
  };
  select(value);
  fitWidth();
  document.fonts?.ready.then(fitWidth);

  const place = () => {
    const r = trigger.getBoundingClientRect();
    list.style.minWidth = `${r.width}px`;
    // Measure at the left edge first, so the viewport can't squeeze (and wrap) it
    list.style.left = '0px';
    list.style.top = '0px';
    const w = list.offsetWidth;
    const h = list.offsetHeight;
    // Flip up when there's no room below, and align to the trigger's right edge
    // when there's no room to the right
    const below = r.bottom + 4;
    const top = below + h > innerHeight - 8 && r.top - h - 4 > 0 ? r.top - h - 4 : below;
    const vw = document.documentElement.clientWidth; // excludes the scrollbar, unlike innerWidth
    const start = r.left + w > vw - 8 ? r.right - w : r.left;
    const left = Math.max(8, Math.min(start, vw - w - 8));
    list.style.top = `${Math.round(top)}px`;
    list.style.left = `${Math.round(left)}px`;
  };
  const close = () => list.matches(':popover-open') && list.hidePopover();

  // popovertarget makes the trigger the native invoker: a click toggles it, and a
  // click on the trigger doesn't count as an outside click (so it closes, not reopens)
  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); list.showPopover(); }
  });
  list.addEventListener('toggle', (e) => {
    const open = e.newState === 'open';
    trigger.setAttribute('aria-expanded', String(open));
    if (open) {
      place();
      (items.find((it) => it.dataset.value === value) || items[0]).focus();
      addEventListener('scroll', close, { passive: true, once: true });
      addEventListener('resize', close, { once: true });
    } else if (!document.activeElement || document.activeElement === document.body || list.contains(document.activeElement)) {
      trigger.focus();
    }
  });
  list.addEventListener('click', (e) => {
    const it = e.target.closest('.menu__item');
    if (!it) return;
    close();
    if (it.dataset.value !== value) { select(it.dataset.value); onChange(value); }
  });
  list.addEventListener('pointermove', (e) => {
    const it = e.target.closest('.menu__item');
    if (it && it !== document.activeElement) it.focus({ preventScroll: true });
  });
  list.addEventListener('keydown', (e) => {
    const i = items.indexOf(document.activeElement);
    const go = (n) => { e.preventDefault(); items[(n + items.length) % items.length].focus(); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Tab') close();
  });
}

// Class filter: a scrollable row of chips (icon + live count) under the search
let drawChips = () => {};
function classChips(classIds) {
  // Chips for every class on the raid team; counts are live (they follow the search)
  const raiders = data.members.filter(inView);
  const chips = [
    { value: '', icon: 'inv_bannerpvp_01', label: 'All classes' },
    ...classIds.filter((id) => raiders.some((m) => m.classId === id)).map((id) => ({
      value: String(id), icon: `classicon_${CLASSES[id].name.toLowerCase()}`, label: CLASSES[id].name,
    })),
  ];
  const root = $('#class-chips');
  const draw = () => {
    const hits = data.members.filter(matches);
    // Nothing matches the search at all: hide the whole row
    root.hidden = !hits.length;
    root.innerHTML = chips.map((c) => {
      const n = c.value ? hits.filter((m) => String(m.classId) === c.value).length : hits.length;
      // Classes with no hits drop out, except the selected one (so you can see what's filtering)
      if (!n && c.value && c.value !== state.classId) return '';
      return `
      <button class="chip" type="button" data-value="${c.value}" aria-pressed="${state.classId === c.value}" aria-label="${esc(c.label)}: ${n}" title="${esc(c.label)}">
        <span class="chip__icon" style="background-image:url('${ICON_URL(c.icon)}')"></span>${n}
      </button>`;
    }).join('');
  };
  drawChips = draw;
  draw();
  root.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.classId = chip.dataset.value;
    draw();
    render();
  });
  dragScroll(root);
}

// Sideways scrolling for a row: touch and trackpads scroll natively; this adds
// click-and-drag for mice, plus edge fades that show there's more to scroll.
function dragScroll(el) {
  const fade = () => {
    const max = el.scrollWidth - el.clientWidth;
    el.style.setProperty('--fade-l', el.scrollLeft > 1 ? '32px' : '0px');
    el.style.setProperty('--fade-r', el.scrollLeft < max - 1 ? '32px' : '0px');
    el.classList.toggle('is-scrollable', max > 0);
  };
  el.addEventListener('scroll', fade, { passive: true });
  addEventListener('resize', fade);
  fade();

  let start = null;
  let dragged = false;
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || el.scrollWidth <= el.clientWidth) return;
    start = { x: e.clientX, left: el.scrollLeft };
    dragged = false;
  });
  el.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    // A few pixels of slack so a normal click never turns into a drag
    if (!dragged && Math.abs(dx) < 5) return;
    if (!dragged) { dragged = true; el.setPointerCapture(e.pointerId); el.classList.add('is-dragging'); }
    el.scrollLeft = start.left - dx;
  });
  const end = () => { start = null; el.classList.remove('is-dragging'); };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  // Letting go after a drag shouldn't also select the chip under the pointer
  el.addEventListener('click', (e) => {
    if (dragged) { e.stopPropagation(); e.preventDefault(); dragged = false; }
  }, true);
  // For a row that was hidden when this ran: call once it shows to measure its fades
  return fade;
}

function bind() {
  const search = $('#search');
  // Short placeholder on phones (the aria-label keeps the full text); same 640px breakpoint as the CSS
  const phone = phoneLayout;
  // The full text is the aria-label (index.html may already have shortened the placeholder)
  const fullPlaceholder = search.getAttribute('aria-label');
  const setPlaceholder = () => { search.placeholder = phone.matches ? 'Søk' : fullPlaceholder; };
  phone.addEventListener('change', setPlaceholder);
  setPlaceholder();
  const setSearch = (v) => {
    state.search = v;
    // A class filter with no hits for this search would leave an empty list: fall back to All
    if (state.classId && !data.members.some((m) => matches(m) && String(m.classId) === state.classId)) state.classId = '';
    drawChips();
    render();
  };
  search.addEventListener('input', (e) => setSearch(e.target.value));
  // The list filters as you type, so "Search" (and Enter) just closes the phone keyboard
  $('[data-search-submit]').addEventListener('click', () => search.blur());
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') search.blur(); });
  // Into the search from anywhere: Cmd/Ctrl+K, or / when not typing somewhere (as on GitHub
  // and Slack). Cmd/Ctrl+F stays the browser's find. Not while a dialog or sheet is open
  addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    const typing = e.target.closest?.('input, textarea, select, [contenteditable]');
    const k = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
    const slash = e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !typing;
    if (!k && !slash) return;
    e.preventDefault();
    search.focus();
    search.select();
  });
  $('[data-search-clear]').addEventListener('click', () => { search.value = ''; setSearch(''); search.focus(); });
  $('#roster').addEventListener('click', (e) => {
    const parses = e.target.closest('[data-parses]');
    if (parses) return openParseSheet(parses.dataset.parses);
    // Touch screens have no hover for the tooltip: a tap on an item (icon or name) shows it
    // in a sheet instead of going straight to Wowhead
    const slot = touchOnly.matches && e.target.closest('.detail .slot:not(.is-empty)');
    if (slot) {
      e.preventDefault();
      return openItemSheet(slot.querySelector('a.icon'));
    }
    // Gear links in the open view go to Wowhead instead of closing the row
    if (e.target.closest('a')) return;
    const row = e.target.closest('.row[data-slug]');
    if (row) toggle(row.dataset.slug);
  });
  // Start on a row's picture as soon as it's pointed at or focused
  $('#roster').addEventListener('pointerover', (e) => preloadPicture(e.target.closest('.row[data-slug]')));
  $('#roster').addEventListener('focusin', (e) => preloadPicture(e.target.closest('.row[data-slug]')));
  $('#roster').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('.row[data-slug]');
    if (!row || e.target !== row) return;
    e.preventDefault();
    toggle(row.dataset.slug);
  });
}

// Tooltip lines Wowhead's service has no setting for, stripped when a tooltip is drawn
const TOOLTIP_JUNK = [/<br>Durability \d+ \/ \d+/g, /Requires Level (<!--rlvl-->)?\d+<br>/g];

async function init() {
  // A remembered officer login, read while the roster loads
  const login = loadLogin();
  // CSS animations keep their clock running in a background tab; pause the fog there
  const fog = $('.fog');
  const syncFog = () => fog?.classList.toggle('is-paused', document.hidden);
  document.addEventListener('visibilitychange', syncFog);
  syncFog();
  bind();
  parseSheetInit();
  newsInit();
  sheetInit($('#item-sheet'));
  itemTipInit();
  try {
    // no-cache: always checked with the server, but an unchanged file comes back as a
    // near-empty 304 (the server's ETag) instead of being downloaded again
    const [res, cfg] = await Promise.all([
      fetch('data/roster.json', { cache: 'no-cache' }),
      // Public site settings (realm, region, Warcraft Logs host); no secrets in it
      fetch('config.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => ({})),
    ]);
    data = await res.json();
    config = cfg;
  } catch {
    doneLoading();
    $('.controls').hidden = true;
    $('#roster').innerHTML = '<li class="empty"><strong>Could not load roster data.</strong>Check that data/roster.json exists in the repo.</li>';
    return;
  }

  if (!data.members?.length) return renderEmpty();

  data.members.forEach((m) => (m._stats = stats(m)));

  document.title = data.guild.name;
  $('#guild-name').textContent = data.guild.name;
  // Norwegian: "Oppdatert 29. sep. kl. 12:31"
  const at = new Date(data.updatedAt);
  const day = at.toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' });
  const time = at.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
  $('#guild-meta').textContent = `Oppdatert ${day} kl. ${time}`;
  // The fetch runs every hour and marks each day it ran (checkedAt), even when nothing
  // changed. Two days without that means it has stopped, so the data may be out of date:
  // said under the title, not down with the date
  const checked = Date.parse(data.checkedAt || data.updatedAt);
  $('#guild-stale').hidden = Date.now() - checked <= 2 * 864e5;

  const classIds = [...new Set(data.members.map((m) => m.classId))].sort((a, b) => CLASSES[a]?.name.localeCompare(CLASSES[b]?.name));
  // The sort first: it decides who's listed (Parse lists only those with parses), and the
  // class chips count those
  sortMenu();
  classChips(classIds);
  officerInit(await login);
  // Read before the first render, which writes the (still closed) list's address. A reload
  // starts on the plain page: the link is for opening someone from elsewhere, and a refresh
  // shouldn't keep the last character open
  const reload = performance.getEntriesByType('navigation')[0]?.type === 'reload';
  const linked = reload ? '' : linkedSlug();
  render();
  drawNews();
  if (linked) openLinked(linked);
  // An old #link pasted into the same tab
  addEventListener('hashchange', () => openLinked(linkedSlug()));
}

// The same for everyone; officer insights live in the summary card, not here. It follows
// the guild through a new game (WoW Forever starts everyone at level 1). Each sort appears
// once it has something to go by, and the newest one is the default:
//   Level            while levelling (fewer than a raid, config.raidSize (20), at max level:
//                    officer-rules.mjs's levelling, which the officer tiles follow too),
//                    alone, so the menu is hidden; after that while levels differ, until the
//                    guild has parses: then levelling alts don't matter
//   Item level       once a raid is at max level; the default then
//   Parse            once a raid's worth of characters have parses; then the default
//   Mangler enchant  from then too: enchants matter once the guild is raiding for real
function sortMenu() {
  const team = data.members.filter(inView);
  const byParse = parsesReady();
  const raidReady = !levelling(data.members, rulesConfig());
  const byLevel = !byParse && (!raidReady || new Set(team.map((m) => m.level)).size > 1);
  const options = [
    byParse && { value: 'parse', label: 'Parse' },
    raidReady && { value: 'ilvl', label: 'Item level' },
    byLevel && { value: 'level', label: 'Level' },
    byParse && { value: 'enchants', label: 'Mangler enchant' },
  ].filter(Boolean);
  const fallback = byParse ? 'parse' : raidReady ? 'ilvl' : 'level';
  if (!options.some((o) => o.value === state.sort)) state.sort = fallback;
  // Nothing to choose between while levelling
  $('#sort-menu').hidden = options.length < 2;
  // The default leads the menu
  options.sort((a, b) => (b.value === fallback) - (a.value === fallback));
  menu($('#sort-menu'), {
    label: 'Sorter etter',
    value: state.sort,
    compactIcon: 'sortAscending',
    options,
    // The enchant and parse sorts hide characters (fully enchanted, no parses), so recount the
    // chips. An open character closes: the new order would move it, often off screen (a
    // search or class filter keeps it open, since that narrows down to someone)
    onChange: (v) => { state.sort = v; state.open = null; drawChips(); render(); },
  });
}

// ── Officer mode ───────────────────────────────────────────────────────────
// Last login and gear progress live in data/officer.enc.json, encrypted by the fetch
// script with OFFICER_PASSWORD (see scripts/officer.mjs). The password is asked for
// here and the file is decrypted in the browser; it's remembered for this tab only.
let officer = null; // { slug: { lastLogin, ilvlExact, upgrades7, unenchanted, levels7 } }, from each one's best gear
let officerDays = { 7: 0 }; // how many days of history the 7-day window really reaches
let officerSeries = {}; // { 'YYYY-MM-DD': { behind, enchants, levelling, stale } }, one per day
const off = (m) => officer?.[m.slug] || {};

// The password as a PBKDF2 key that can't be exported: it can derive the decryption key
// (the file's salt changes whenever it's rewritten), but no script can read it back
const passwordKey = (password) => crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);

// Rejects with a TypeError when the file can't be fetched, and an OperationError when the
// key doesn't open it (wrong or changed password)
async function decryptOfficer(base) {
  const box = await (await fetch('data/officer.enc.json', { cache: 'no-cache' })).json();
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: unb64(box.salt), iterations: box.iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
  );
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.data));
  // { stats, days7, counts }
  return JSON.parse(new TextDecoder().decode(plain));
}

// ── Remembered login ───────────────────────────────────────────────────────
// Logging in is remembered in this browser for REMEMBER_DAYS after the last visit: the
// password key (non-extractable, see passwordKey) and the last decrypted data live in
// IndexedDB. A flag in localStorage, holding only the expiry, lets index.html show the
// logout icon from the first paint. Logging out removes both.
const REMEMBER_DAYS = 30;
const REMEMBER_FLAG = 'officer-remembered';
// How many tiles the summary showed last (3, or 2 while levelling), so index.html shows as many
// skeletons and the list doesn't move when the real ones arrive
const TILES_FLAG = 'officer-tiles';
function loginStore(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('selskap', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('officer');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('officer', mode);
      const req = fn(tx.objectStore('officer'));
      tx.oncomplete = () => { open.result.close(); resolve(req.result); };
      tx.onerror = () => reject(tx.error);
    };
  });
}
// { key, data, until } or null (none, or storage blocked)
const loadLogin = () => loginStore('readonly', (store) => store.get('login')).catch(() => null);
function saveLogin(key, data) {
  const until = Date.now() + REMEMBER_DAYS * 864e5;
  try { localStorage.setItem(REMEMBER_FLAG, String(until)); } catch { /* storage blocked */ }
  return loginStore('readwrite', (store) => store.put({ key, data, until }, 'login')).catch(() => {});
}
function forgetLogin() {
  try {
    localStorage.removeItem(REMEMBER_FLAG);
    localStorage.removeItem(TILES_FLAG);
  } catch { /* storage blocked */ }
  return loginStore('readwrite', (store) => store.delete('login')).catch(() => {});
}

// "i dag", "i går", "3 d", "2 uker", "3 mnd"
function since(ts) {
  const d = Math.floor((Date.now() - ts) / 864e5);
  if (d <= 0) return 'i dag';
  if (d === 1) return 'i går';
  if (d < 14) return `${d} d`;
  if (d < 60) return `${Math.floor(d / 7)} uker`;
  return `${Math.floor(d / 30)} mnd`;
}

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// The change in a tile's count since a week ago, from the daily counts the fetch keeps
// (the oldest within the last 7 days; while history is younger, whatever there is).
// Null without history. Fewer is better on every tile, so down is better.
function weekChange(key, now) {
  const today = isoDay(Date.now());
  const weekAgo = isoDay(Date.now() - 7 * 864e5);
  const from = Object.keys(officerSeries).sort().find((d) => d >= weekAgo && d < today);
  const then = from && officerSeries[from][key];
  if (then == null) return null;
  const d = now - then;
  // No change keeps the muted ink, text and line alike: nothing to flag
  return { d, from, weekAgo, cls: d > 0 ? 'is-worse' : d < 0 ? 'is-better' : '' };
}

// Under the number: the change, signed and green down or red up (no change is a plain,
// muted 0), then what it's against
function trendLine(key, now) {
  const c = weekChange(key, now);
  if (!c) return '<span class="stat__trend">Ingen historikk ennå</span>';
  const against = c.from === c.weekAgo ? 'siste 7 dager' : `siden ${new Date(c.from).toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' })}`;
  // A real minus sign, as wide as the plus
  const change = c.d > 0 ? `+${c.d}` : c.d < 0 ? `−${-c.d}` : '0';
  return `<span class="stat__trend"><span class="stat__change ${c.cls}">${change}</span> ${against}</span>`;
}

// Monotone cubic through the points (d3's curveMonotoneX, which Recharts' "monotone" is):
// smooth, but never above or below the points on either side, so no made-up peaks or dips
function monotonePath(pts) {
  const n = pts.length;
  const slope = (i) => (pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0]);
  const t = pts.map((_, i) => {
    if (i === 0 || i === n - 1) return null;
    const h0 = pts[i][0] - pts[i - 1][0], h1 = pts[i + 1][0] - pts[i][0];
    const s0 = slope(i - 1), s1 = slope(i);
    const p = (s0 * h1 + s1 * h0) / (h0 + h1);
    return (Math.sign(s0) + Math.sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0;
  });
  // The ends: the slope that makes the curve's bend there match its neighbour's
  t[0] = n > 2 ? (3 * slope(0) - t[1]) / 2 : slope(0);
  t[n - 1] = n > 2 ? (3 * slope(n - 2) - t[n - 2]) / 2 : slope(n - 2);
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], dx = (x1 - x0) / 3;
    d += `C${x0 + dx},${y0 + t[i] * dx},${x1 - dx},${y1 - t[i + 1] * dx},${x1},${y1}`;
  }
  return d;
}

// Along the tile's bottom: the same week as the change above it, from the day it's against
// to today's live number, so the line starts at the old count and ends at the new one.
// Drawn as HeroUI's KPI chart (a Recharts area chart): a monotone line edge to edge, with
// a dotted fill fading downwards. 0 sits "bottom" px above the tile's edge, so a line at 0
// never runs along the border or into the corners, and the dots stop there too, so the
// fill is the count itself (none at 0). Left out until there are 3 days to draw.
const SPARK = { w: 240, h: 48, top: 4, bottom: 8 };
function sparkline(key, now) {
  const c = weekChange(key, now);
  if (!c) return '';
  const today = isoDay(Date.now());
  const points = Object.keys(officerSeries).sort()
    .filter((d) => d >= c.from && d < today && officerSeries[d][key] != null)
    .map((d) => [d, officerSeries[d][key]]);
  points.push([today, now]);
  if (points.length < 3) return '';
  const { w, h, top, bottom } = SPARK;
  const t0 = Date.parse(points[0][0]);
  const span = Date.parse(today) - t0;
  // The top is at least 5, so one player coming or going (1 to 0) is a dip, not a cliff
  const max = Math.max(5, ...points.map(([, v]) => v));
  const line = monotonePath(points.map(([d, v]) => [
    ((Date.parse(d) - t0) / span) * w,
    top + (1 - v / max) * (h - top - bottom),
  ]));
  // The fill is a dot grid (as on Coinbase's charts) in CSS, so the dots stay round
  // however the chart stretches; the area under the line masks it to shape
  const area = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><path d="${line}L${w},${h - bottom}L0,${h - bottom}Z"/></svg>`;
  return `<span class="stat__spark" style="--area: url('data:image/svg+xml,${encodeURIComponent(area)}'); --floor: ${bottom}px" aria-hidden="true">
    <span class="stat__dots"></span>
    <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <path d="${line}" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke"/>
    </svg>
  </span>`;
}

// Summary tiles above the roster: who needs a word, for the raid team
function renderOfficerSummary() {
  const box = $('#officer-summary');
  box.hidden = !officer;
  if (!officer) return;
  // Every tile has the same parts: label, number, trend and (with history) its line. The
  // number is the size of its list, and the tile opens that list (an empty one says so, happily)
  const tile = (key) => {
    const members = officerList(key);
    const n = members.length;
    return `<button class="stat" type="button" data-list="${key}">
      <span class="stat__label">${OFFICER_LISTS[key].title}</span>
      <span class="stat__value">${n} ${n === 1 ? 'spiller' : 'spillere'}</span>
      ${trendLine(key, n)}
      ${sparkline(key, n)}
    </button>`;
  };
  // While levelling, Henger etter goes by level instead of gear (nobody's gear is behind yet),
  // and Mangler enchant is left out: nobody enchants levelling gear, and it only counts max
  // level. Both come back by themselves once a raid's worth is at max level
  const tiles = levelling(data.members, rulesConfig()) ? ['levelling', 'stale'] : ['behind', 'enchants', 'stale'];
  box.innerHTML = tiles.map(tile).join('');
  try { localStorage.setItem(TILES_FLAG, String(tiles.length)); } catch { /* storage blocked */ }
}

// ── Officer lists (the sheet) ──────────────────────────────────────────────
const newestLogin = (a, b) => (off(b).lastLogin || 0) - (off(a).lastLogin || 0);
const loginValue = (m) => `<span title="Sist innlogget ${new Date(off(m).lastLogin).toLocaleString('nb-NO')}">${since(off(m).lastLogin)}</span>`;
const exact = (n) => n.toFixed(2);

// The tile thresholds (config.json) and the team's median, for the lists and their rules
const rulesConfig = () => ({ ...config, gearMinLevel: data.gearMinLevel });
const gap = (m, med) => off(m).ilvlExact - med;
// A real minus sign, as wide as the plus
const minus = (s) => String(s).replace('-', '−');
// Who the gear tiles leave out (officer-rules.mjs)
const notCounted = () => `Inaktive spillere og karakterer under level ${config.maxLevel || 60} er ikke med.`;
// The gear tiles go by each one's best gear lately (scripts/officer.mjs), not what they wear now
const bestGearNote = `Går etter det beste utstyret hver spiller har hatt på seg de siste ${KIT_DAYS} dagene, så fiskeutstyr og lignende teller ikke.`;
// While history is younger than the window, say how much there is
const days = (n) => `${n} ${n === 1 ? 'dag' : 'dager'}`;
const young = (n) => (officerDays[n] < n ? ` Bygger på ${days(officerDays[n])} med historikk så langt.` : '');

// One item in a row's details: icon and name in its quality colour
const sheetItem = (g) =>
  `<li class="sheet-item"><span class="icon q-${g.quality}"${iconStyle(g)}></span><span class="sheet-item__name t-${g.quality}">${esc(g.name)}</span></li>`;

// Which raiders each tile counts, in what order the sheet lists them, and what each
// row shows before the name (lead), on the right (value) and, when it opens, below (items). ctx: what the list
// measures against, handed to desc, sort and value
const OFFICER_LISTS = {
  // Not progressing and behind the team (upgrades = slots that got a new item with a
  // higher item level, see scripts/officer.mjs): bad luck is fine when you're already geared,
  // not when you're far behind (the inactive are listed on their own)
  behind: {
    title: 'Henger etter',
    ctx: () => teamMedian(data.members, off, rulesConfig()),
    desc: (med) => `Ingen oppgraderinger de siste 7 dagene og minst ${behindBy(config)} item level under medianen${med != null ? ` (${exact(med)})` : ''}. ${bestGearNote} ${notCounted()}${young(7)}`,
    // Furthest behind first
    sort: (a, b, med) => gap(a, med) - gap(b, med) || byName(a, b),
    value: (m, med) => minus(exact(gap(m, med))),
  },
  // Henger etter while levelling (officer-rules.mjs): well below the team in XP and gaining
  // less XP than the others still levelling, so not catching up. XP, since higher levels take
  // longer; the rows still say the gap in levels, which reads easier
  levelling: {
    title: 'Henger etter',
    ctx: () => teamLevels(data.members, off, rulesConfig()),
    desc: ({ median }) => `Under ${Math.round(behindXpShare(config) * 100)} % av XP-en medianen har${median != null ? ` (level ${median})` : ''}, og mindre XP de siste 7 dagene enn de andre som levler. Inaktive spillere er ikke med.${young(7)}`,
    // Their level before the name, so the gap on the right has something to go by
    lead: (m) => m.level,
    // Furthest behind first
    sort: (a, b) => a.level - b.level || byName(a, b),
    value: (m, { median }) => minus(m.level - median),
  },
  enchants: {
    title: 'Mangler enchant',
    desc: () => `Slots som kan enchantes, men ikke er det. ${bestGearNote} ${notCounted()}`,
    sort: (a, b) => off(b).unenchanted.length - off(a).unenchanted.length || byName(a, b),
    value: (m) => off(m).unenchanted.length,
    // Opens to the items that lack one
    items: (m) => off(m).unenchanted,
  },
  // Just the names (in class colour) and how long they've been gone
  stale: {
    title: 'Inaktive',
    desc: () => `Ikke logget inn på ${STALE_DAYS} dager eller mer.`,
    // Longest gone first
    sort: (a, b) => newestLogin(b, a),
    quiet: true,
    value: loginValue,
  },
};
// Who's in each list comes from the shared rules (officer-rules.mjs); the order is ours
const officerList = (key) => {
  const list = OFFICER_LISTS[key];
  const ctx = list.ctx?.();
  return officerLists(data.members, off, rulesConfig())[key].sort((a, b) => list.sort(a, b, ctx));
};


let sheetList = null; // the list the sheet shows, for opening a row's details
let sheetCtx = null; // and what it measures against (see OFFICER_LISTS)

function openOfficerSheet(key) {
  const sheet = $('#officer-sheet');
  const list = OFFICER_LISTS[key];
  const members = officerList(key);
  const ctx = list.ctx?.();
  sheet.querySelector('.sheet__title').innerHTML = `${list.title}<span class="sheet__count">${members.length}</span>`;
  // What the list means lives behind the info button (see officerSheetInit)
  sheet.querySelector('[data-sheet-info]').hidden = !list.desc;
  // Name (in class colour) and the number on the right. Rows are info only, except in a
  // list with details, where a row opens to them
  const row = (m) => {
    // The lead is read out with what it is ("Level 30, Runaldo"), not run into the name
    const lead = list.lead ? `<span class="sheet-row__level" aria-hidden="true">${list.lead(m)}</span><span class="sr-only">Level ${list.lead(m)}, </span>` : '';
    const inner = `<span class="who">${lead}<span class="name" style="color:${CLASSES[m.classId]?.color}">${esc(m.name)}</span></span>
      <span class="sheet-row__value">${list.value(m, ctx)}</span>`;
    return list.items
      ? `<li><button class="sheet-row sheet-row--button" type="button" aria-expanded="false" data-slug="${esc(m.slug)}">${inner}${tabler('chevron', 'sheet-row__chevron')}</button></li>`
      : `<li class="sheet-row${list.quiet ? ' sheet-row--quiet' : ''}">${inner}</li>`;
  };
  sheetList = list;
  sheetCtx = ctx;
  sheet.querySelector('.sheet-list').innerHTML = members.length ? members.map(row).join('')
    : '<li class="sheet-empty"><span class="sheet-empty__emoji" aria-hidden="true">🎉</span><strong>Woho!</strong>Ingenting å se her</li>';
  showSheet(sheet);
}

// A row with details opens below itself, with the same slide as the roster rows; one
// open at a time, so opening another closes the first (both slides run together)
let sheetBusy = false;
async function toggleSheetRow(row) {
  if (sheetBusy) return;
  sheetBusy = true;
  const close = async (r) => {
    r.setAttribute('aria-expanded', 'false');
    const detail = r.nextElementSibling;
    await slide(detail, 'close');
    detail?.remove();
  };
  const open = async (r) => {
    r.setAttribute('aria-expanded', 'true');
    const m = data.members.find((x) => x.slug === r.dataset.slug);
    const items = sheetList.items(m);
    // Decode the icons first so they don't pop in and stutter mid-slide (give up after 300ms)
    await Promise.race([
      Promise.all(items.filter((g) => g.icon).map((g) => { const img = new Image(); img.src = ICON_URL(g.icon); return img.decode().catch(() => {}); })),
      new Promise((r) => setTimeout(r, 300)),
    ]);
    // The slide animates the outer box, so the spacing lives on the list inside it (padding
    // on the animated box would stay behind at height 0 and jump at the end)
    r.insertAdjacentHTML('afterend', `<div class="sheet-detail"><ul class="sheet-detail__list">${items.map(sheetItem).join('')}</ul></div>`);
    await slide(r.nextElementSibling, 'open');
  };
  const current = row.closest('.sheet-list').querySelector('.sheet-row--button[aria-expanded="true"]');
  await Promise.all([current && close(current), current !== row && open(row)]);
  sheetBusy = false;
}

// The list's rule in a popover under the info button (design system Popover: the native
// popover gives outside-click and Esc dismissal and focus return; this places it under
// the button, clamped to the viewport, and keeps aria-expanded in sync)
function infoPopover(trigger, pop) {
  const GAP = 4;
  const PAD = 8;
  const place = () => {
    const t = trigger.getBoundingClientRect();
    const p = pop.getBoundingClientRect();
    let top = t.bottom + GAP;
    if (top + p.height + PAD > innerHeight && t.top - p.height - GAP > 0) top = t.top - p.height - GAP;
    const left = Math.max(PAD, Math.min(t.left, innerWidth - p.width - PAD));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  };
  trigger.setAttribute('aria-expanded', 'false');
  pop.addEventListener('beforetoggle', (e) => {
    if (e.newState === 'open') pop.textContent = sheetList.desc(sheetCtx);
  });
  pop.addEventListener('toggle', (e) => {
    trigger.setAttribute('aria-expanded', String(e.newState === 'open'));
    if (e.newState === 'open') {
      place();
      addEventListener('resize', place);
    } else {
      removeEventListener('resize', place);
    }
  });
}

function officerSheetInit() {
  const sheet = $('#officer-sheet');
  sheet.querySelector('[data-sheet-info]').innerHTML = tabler('info', 'sheet__close-icon');
  infoPopover(sheet.querySelector('[data-sheet-info]'), $('#sheet-info'));
  $('#officer-summary').addEventListener('click', (e) => {
    const opener = e.target.closest('[data-list]');
    if (opener) openOfficerSheet(opener.dataset.list);
  });
  sheetInit(sheet, (e) => {
    const row = e.target.closest('.sheet-row--button');
    if (row) toggleSheetRow(row);
  });
}

// ── Sheets (design system) ─────────────────────────────────────────────────
// What every sheet does: the close button, a click on the backdrop and the scroll area.
// onClick gets the clicks inside that are the sheet's own
function sheetInit(sheet, onClick) {
  sheet.querySelector('[data-sheet-close]').innerHTML = tabler('x', 'sheet__close-icon');
  sheet.addEventListener('click', (e) => {
    if (e.target.closest('[data-sheet-close]')) return sheet.close();
    // Backdrop click: the target is the <dialog> itself, outside its box
    if (e.target === sheet) {
      const r = sheet.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) sheet.close();
      return;
    }
    onClick?.(e);
  });
  scrollArea(sheet.querySelector('[data-scroll-area]'));
  dragToClose(sheet);
}

function showSheet(sheet) {
  const viewport = sheet.querySelector('.sheet__scroll');
  viewport.scrollTop = 0;
  lockScroll(sheet);
  sheet.showModal();
  // As in the design system: park focus on the scrolling viewport, so no button shows a
  // stray ring on open and the arrow keys scroll the list
  viewport.tabIndex = -1;
  viewport.focus({ preventScroll: true });
}

// A character's parses, one boss per row in raid order. With parses in more than one
// tier, a row of chips above the list switches between them (raid art and that tier's average, like the
// class chips' icon and count); the current tier is the one it opens on
let parseSheetMember = null;
let refreshTierChips = () => {};

function openParseSheet(slug) {
  const m = data.members.find((x) => x.slug === slug);
  if (!m || !showsParses(m)) return;
  parseSheetMember = m;
  const sheet = $('#parse-sheet');
  sheet.querySelector('.sheet__title').innerHTML = `<span style="color:${CLASSES[m.classId]?.color}">${esc(m.name)}</span>`;
  const tiers = parseTiers(m);
  const chips = $('#tier-chips');
  chips.parentElement.hidden = tiers.length < 2;
  chips.innerHTML = tiers.map((t, i) => {
    const avg = t.parses ? t.parses.avg.toFixed(1) : '–';
    return `
    <button class="chip" type="button" data-tier="${i}" aria-pressed="${i === 0}" aria-label="${esc(t.raid.name)}: ${t.parses ? avg : 'ingen parses'}" title="${esc(t.raid.name)}">
      <span class="chip__icon" style="background-image:url('${RAID_ICON_URL(t.raid)}')"></span>${avg}
    </button>`;
  }).join('');
  chips.scrollLeft = 0;
  drawParseTier(tiers[0]);
  showSheet(sheet);
  // The row was hidden or empty until now, so its edge fades are measured once it's shown
  refreshTierChips();
}

// One tier's summary and boss rows in the open sheet (parses null: dashes all through)
function drawParseTier({ raid, parses }) {
  const rows = raid.bosses.map((b, i) => {
    const v = parses?.best[i];
    return `<li class="sheet-row${v == null ? ' is-none' : ''}">
      <span class="sheet-row__boss"><span class="boss-icon" style="background-image:url('${BOSS_ICON_URL(b)}')"></span><span class="sheet-row__name">${esc(b.name)}</span></span>
      <span class="sheet-row__value${v == null ? '' : ` ${parseClass(v)}`}">${v ?? '–'}</span>
    </li>`;
  }).join('');
  $('#parse-sheet .parse-sheet').innerHTML = `<div class="parse-sheet__sum">
      <span class="parses__tier">${esc(raid.name)}</span>
      ${tierAvg(parses)}
    </div>
    <ul class="sheet-list">${rows}</ul>`;
}

// ── What's new ─────────────────────────────────────────────────────────────
// The fetch logs what's new (scripts/events.mjs): who reached max level, the first to reach 10,
// 20 and so on, an average of 95 or more (then 96, 97, ...) and a 99 or 100 on a boss, in either raid
// of the current season. The newest of the last FEED_DAYS days sits in a pill under the
// title, with cards stacked behind it while more are unseen in this browser, and opens the
// Nytt sheet, which lists them all by day. Only the raid team's, under the name they have now
const FEED_DAYS = 30;
const NEWS_FLAG = 'news'; // a pill last time: index.html shows its skeleton from the first paint
const NEWS_SEEN = 'news-seen'; // the newest event when the sheet was last opened

// The raid team's events, each with its character (m) and time (ms)
function newsEvents() {
  const team = new Map(data.members.filter(inView).map((m) => [m.slug, m]));
  return (data.events || []).filter((e) => team.has(e.slug)).map((e) => ({ ...e, m: team.get(e.slug), ms: Date.parse(e.at) }));
}
// The last FEED_DAYS days', newest first. One run often finds several (a raid night's 100s),
// all at its time: then a 100 leads, then a 99, an average, a ding, so the pill shows the best
const NEWS_RANK = { boss: 0, avg: 2, max: 3, first: 4 };
const newsRank = (e) => NEWS_RANK[e.type] + (e.type === 'boss' && e.value < 100 ? 1 : 0);
const feed = () => newsEvents().filter((e) => Date.now() - e.ms < FEED_DAYS * 864e5)
  .sort((a, b) => b.ms - a.ms || newsRank(a) - newsRank(b));

const seenUntil = () => {
  try {
    return Number(localStorage.getItem(NEWS_SEEN)) || 0;
  } catch {
    return 0;
  }
};

// Calendar days between then and now, in local time (for the sheet's "I går")
const dayStart = (ms) => new Date(ms).setHours(0, 0, 0, 0);
const daysAgo = (ms) => Math.round((dayStart(Date.now()) - dayStart(ms)) / 864e5);
// A day's heading in the sheet: "I dag", "I går", "Mandag 9. nov."
function dayTitle(ms) {
  const d = daysAgo(ms);
  if (d === 0) return 'I dag';
  if (d === 1) return 'I går';
  const s = new Date(ms).toLocaleDateString('nb-NO', { weekday: 'long', day: 'numeric', month: 'short' });
  return s[0].toUpperCase() + s.slice(1);
}

// What happened, after the name in its class colour; the number as heavy as the name, a parse
// in its colour. The pill says it in words; the sheet, a list of them, with an arrow in place
// of the verb (still read out) and the raid of an average or a boss parse (two run side by side; the
// pill has no room for it)
const NEWS_VERBS = { max: 'dinget', first: 'dinget', avg: 'har', boss: 'parset' };
function newsLine(e, { sheet = false } = {}) {
  const name = `<span class="name" style="color:${CLASSES[e.m.classId]?.color}">${esc(e.m.name)}</span>`;
  const verb = sheet ? `${tabler('arrowRight', 'news-arrow')}<span class="sr-only">${NEWS_VERBS[e.type]}</span>` : `${NEWS_VERBS[e.type]} `;
  const inRaid = sheet ? ` i ${esc(e.raidName)}` : '';
  if (e.type === 'max') return `${name} ${verb}<span class="news-num">${maxLevel()}</span>${e.first ? ' først' : ''}`;
  if (e.type === 'first') return `${name} ${verb}<span class="news-num">${e.level}</span> først`;
  if (e.type === 'avg') return `${name} ${verb}<span class="news-num ${parseClass(e.value)}">${e.value.toFixed(1)}</span> i snitt${inRaid}`;
  return `${name} ${verb}<span class="news-num ${parseClass(e.value)}">${e.value}</span> på ${esc(e.bossName)}${inRaid}`;
}

function drawNews() {
  const items = feed();
  const news = $('#news');
  try { localStorage.setItem(NEWS_FLAG, items.length ? '1' : '0'); } catch { /* storage blocked */ }
  news.hidden = !items.length;
  if (!items.length) return;
  const e = items[0];
  const unseen = e.ms > seenUntil();
  // More unseen than the one it shows: a card stacked behind it, two from three on. A hint
  // that there's more, not a count; it goes once the sheet has been opened
  const more = items.filter((x) => x.ms > seenUntil()).length - 1;
  news.dataset.stack = Math.min(Math.max(more, 0), 2);
  $('#news-btn').innerHTML = `<span class="sr-only">Nytt${unseen ? ', ulest' : ''}: </span>
    <span class="news__text">${newsLine(e)}</span>
    ${tabler('chevronRight', 'news__chevron')}`;
}

function openNews() {
  const items = feed();
  if (!items.length) return;
  const days = Map.groupBy(items, (e) => dayStart(e.ms));
  const time = (ms) => new Date(ms).toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
  // One line each, the time on the right
  const row = (e) => `<li><button class="sheet-row sheet-row--button news-row" type="button" data-slug="${esc(e.slug)}">
      <span class="news-row__line">${newsLine(e, { sheet: true })}</span>
      <span class="news-row__time">${time(e.ms)}</span>
    </button></li>`;
  $('#news-sheet .news-feed').innerHTML = [...days.values()].map((list) => `<section class="news-day">
      <h3 class="news-day__title">${dayTitle(list[0].ms)}</h3>
      <ul class="sheet-list">${list.map(row).join('')}</ul>
    </section>`).join('');
  // Seen: the stack goes until something newer comes
  try { localStorage.setItem(NEWS_SEEN, String(items[0].ms)); } catch { /* storage blocked */ }
  drawNews();
  showSheet($('#news-sheet'));
}

function newsInit() {
  $('#news-btn').addEventListener('click', openNews);
  const sheet = $('#news-sheet');
  // An event opens its character, as their link does, once the sheet has let go of the page
  sheetInit(sheet, (e) => {
    const row = e.target.closest('.news-row');
    if (!row) return;
    sheet.addEventListener('close', () => {
      const slug = row.dataset.slug;
      if (state.open === slug) return rowFor(slug).parentElement.scrollIntoView({ block: 'start', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
      openLinked(decodeURIComponent(slug).toLowerCase());
    }, { once: true });
    sheet.close();
  });
}

// ── Item sheet (touch screens) ─────────────────────────────────────────────
// Item tooltips come from Wowhead's tooltip service (what their own tooltip script uses),
// cleaned and with the worn set pieces marked. Desktop shows one beside the gear slot
// hovered or focused (itemTipInit); touch screens, which have no hover, a bottom sheet
// with the link to Wowhead at the bottom
const touchOnly = matchMedia('(hover: none)');
const tooltipCache = new Map();

async function itemTooltip(id, params) {
  const url = `https://nether.wowhead.com/classic/tooltip/item/${id}?dataEnv=4&locale=0${params ? `&${params}` : ''}`;
  if (!tooltipCache.has(url)) {
    tooltipCache.set(url, fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))));
  }
  try {
    return await tooltipCache.get(url);
  } catch (err) {
    tooltipCache.delete(url);
    throw err;
  }
}

// The tooltip's body: no name (the sheet's title has it; the desktop tooltip adds its own), durability,
// level requirement or sell price, and no links inside (they'd go nowhere here).
// worn: the character's item IDs, for the set (Wowhead's service leaves that to the page).
// Returns { html, tag }: tag is the grey label Wowhead puts on the name's line ("SoD Phase 2"),
// or null, for whoever draws the name to put beside it
function tooltipBody(html, worn) {
  const tpl = document.createElement('template');
  tpl.innerHTML = TOOLTIP_JUNK.reduce((h, re) => h.replace(re, ''), html);
  const root = tpl.content;
  // The name, alone or in a small table with the label on its right
  const name = root.querySelector('b[class^="q"]');
  const nameTable = name?.closest('table[style*="inline-table"]');
  const tag = nameTable?.querySelector('th')?.textContent.trim() || null;
  (nameTable || name)?.remove();
  root.querySelectorAll('.whtt-sellprice').forEach((el) => el.remove());
  // The flavour text (the yellow quote at the bottom) goes too; the service has no setting
  // for it. It's the one yellow line in quotes (Item Level shares the class), with its line break
  root.querySelectorAll('span.q').forEach((el) => {
    if (!/^\s*"/.test(el.textContent)) return;
    if (el.previousSibling?.nodeName === 'BR') el.previousSibling.remove();
    el.remove();
  });
  root.querySelectorAll('a').forEach((a) => {
    const span = document.createElement('span');
    span.className = a.className;
    span.append(...a.childNodes);
    a.replaceWith(span);
  });
  markSet(root, worn);
  // Class names ("Classes: Shaman") in the site's class colours; Wowhead tags them c{class ID}
  root.querySelectorAll('span[class^="c"]').forEach((el) => {
    const cls = CLASSES[el.className.match(/^c(\d+)$/)?.[1]];
    if (cls) el.style.color = cls.color;
  });
  // With the name gone the tooltip can start on empty lines: the line breaks before its first
  // text go, also those inside an element (Item Level's starts its own line, so without a
  // line above it, like Sanctified, it began with an empty one)
  dropLeadingBreaks(root);
  // Wowhead spaces sections with a whole empty line (a second <br>, or one straight after
  // the set's piece list); a set gap instead (.item-tip__gap)
  root.querySelectorAll('br').forEach((br) => {
    let prev = br.previousSibling;
    while (prev && (prev.nodeType === Node.COMMENT_NODE || (prev.nodeType === Node.TEXT_NODE && !prev.data.trim()))) prev = prev.previousSibling;
    if (prev?.nodeName !== 'BR' && prev?.nodeName !== 'DIV') return;
    const gap = document.createElement('span');
    gap.className = 'item-tip__gap';
    br.replaceWith(gap);
  });
  const out = document.createElement('div');
  out.append(root);
  return { html: out.innerHTML, tag };
}

// Removes the <br>s in node before its first text; true once that text is reached
function dropLeadingBreaks(node) {
  for (let n = node.firstChild; n;) {
    const next = n.nextSibling;
    if (n.nodeType === Node.TEXT_NODE && n.data.trim()) return true;
    if (n.nodeName === 'BR') n.remove();
    else if (n.nodeType === Node.ELEMENT_NODE && dropLeadingBreaks(n)) return true;
    n = next;
  }
  return false;
}

// The set, as Wowhead's own tooltip marks it: the pieces worn in their yellow, the
// count, and the bonuses reached in green. Pieces are tagged <!--si{id}--> in the list
function markSet(root, worn) {
  const pieces = [...root.querySelectorAll('.indent > span')];
  if (!pieces.length) return;
  const idOf = (el) => [...el.childNodes].find((n) => n.nodeType === Node.COMMENT_NODE && /^si\d+$/.test(n.data))?.data.slice(2);
  let count = 0;
  for (const el of pieces) {
    if (!worn.has(idOf(el))) continue;
    el.classList.add('q13');
    count++;
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const bonus = n.data.match(/^\((\d+)\) Set/);
    if (bonus && Number(bonus[1]) <= count) n.parentElement.classList.add('q2');
    if (/^\s*\(0\/(\d+)\)/.test(n.data)) n.data = n.data.replace(/\(0\//, `(${count}/`);
  }
}

function prefetchTooltips(m) {
  for (const item of m?.gear || []) itemTooltip(item.id, itemParams(item, m._stats)).catch(() => {});
}

// A gear link's item quality, from its q-{QUALITY} class
const linkQuality = (link) => [...link.classList].find((c) => c.startsWith('q-'))?.slice(2) || 'COMMON';

// A gear link's tooltip: { quality, html }, html being the cleaned body, or a line saying
// it couldn't be fetched. Settles either way
function linkTooltip(link) {
  const id = new URL(link.href).pathname.match(/item=(\d+)/)?.[1];
  const quality = linkQuality(link);
  const m = data.members.find((x) => x.slug === link.closest('li')?.querySelector('.row')?.dataset.slug);
  const worn = new Set((m?.gear || []).map((g) => String(g.id)));
  return itemTooltip(id, link.dataset.wowhead || '').then(
    (t) => ({ quality, ...tooltipBody(t.tooltip, worn) }),
    () => ({ quality, html: '<p class="item-tip__error">Fikk ikke hentet detaljene.</p>' }),
  );
}

// The gear link the item sheet shows, so a slow tooltip only fills it if it's still that item's
let itemSheetLink = null;

async function openItemSheet(link) {
  const sheet = $('#item-sheet');
  itemSheetLink = link;
  const quality = linkQuality(link);
  const pending = linkTooltip(link);
  // Wait a moment for the tooltip, so the sheet slides up at its full height instead of
  // growing mid-slide; slower than that, it opens with a spinner and fills in after
  const ready = await Promise.race([pending, new Promise((r) => setTimeout(() => r(null), 400))]);
  const tip = sheet.querySelector('.item-tip');
  // The label has no room beside the sheet's title (the close button is there), so it
  // leads the body, on the right as on Wowhead's name line
  const fill = (res) => { tip.innerHTML = (res.tag ? `<span class="item-tip__tag">${esc(res.tag)}</span>` : '') + res.html; };
  sheet.querySelector('.sheet__title').innerHTML = `<span class="icon q-${quality}" style="${esc(link.getAttribute('style') || '')}"></span><span class="t-${quality}">${esc(link.getAttribute('aria-label'))}</span>`;
  if (ready) fill(ready);
  else tip.innerHTML = `<div class="item-tip__loading">${SPINNER}</div>`;
  showSheet(sheet);
  if (ready) return;
  const res = await pending;
  // Still this item (not closed, or another opened meanwhile)
  if (sheet.open && itemSheetLink === link) fill(res);
}

// ── Item tooltip (desktop) ─────────────────────────────────────────────────
// Pointing at a gear slot's icon (or tabbing to it) shows its tooltip right beside the icon,
// in a Popover panel, placed like the design system's Tooltip: on the preferred side (the
// left column's to the right, the right column's to the left, over the item's own name as
// Wowhead's did), flipped when there's no room, top level with the icon and kept in the viewport.
// As with Wowhead's (not the design system's, which can be hovered), it goes the moment the
// pointer leaves the icon, and the pointer passes through it; scrolling or Esc dismisses it too.
// Tooltips are prefetched when a character opens (toggle), so it shows at once
function itemTipInit() {
  const PAD = 8;
  const GAP = 8;
  const pop = $('#item-pop');
  const body = pop.querySelector('.item-tip');
  // The slot shown, or being fetched for
  let current = null;

  const place = (slot) => {
    const t = slot.querySelector('a.icon').getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    let side = slot.closest('.doll-col.right') ? 'left' : 'right';
    if (side === 'right' && t.right + GAP + w > innerWidth - PAD) side = 'left';
    else if (side === 'left' && t.left - GAP - w < PAD) side = 'right';
    const left = side === 'right' ? t.right + GAP : t.left - GAP - w;
    pop.style.left = `${Math.round(Math.max(PAD, Math.min(left, innerWidth - w - PAD)))}px`;
    pop.style.top = `${Math.round(Math.max(PAD, Math.min(t.top, innerHeight - h - PAD)))}px`;
  };
  const hide = () => {
    current?.querySelector('a.icon')?.removeAttribute('aria-describedby');
    current = null;
    if (pop.matches(':popover-open')) pop.hidePopover();
  };
  const show = async (slot) => {
    if (slot === current) return;
    current?.querySelector('a.icon')?.removeAttribute('aria-describedby');
    current = slot;
    const link = slot.querySelector('a.icon');
    const res = await linkTooltip(link);
    // Moved on while it was fetching
    if (current !== slot || !slot.isConnected) return;
    // The name with Wowhead's label ("SoD Phase 2") on its line, as on Wowhead
    const tag = res.tag ? `<span class="item-pop__tag">${esc(res.tag)}</span>` : '';
    body.innerHTML = `<div class="item-pop__head"><b class="item-pop__name t-${res.quality}">${esc(link.getAttribute('aria-label'))}</b>${tag}</div>${res.html}`;
    // The border in the item's quality colour (styles.css)
    pop.dataset.quality = res.quality;
    link.setAttribute('aria-describedby', 'item-pop');
    if (!pop.matches(':popover-open')) pop.showPopover();
    place(slot);
  };

  const target = (e) => !touchOnly.matches && e.target.closest?.('.detail .slot:not(.is-empty) > a.icon')?.parentElement;
  const roster = $('#roster');
  roster.addEventListener('pointerover', (e) => {
    const slot = e.pointerType === 'mouse' && target(e);
    if (slot) show(slot);
  });
  roster.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'mouse' && target(e)) hide();
  });
  // Keyboard: tabbing to an item's link shows it, leaving hides it
  roster.addEventListener('focusin', (e) => {
    const slot = target(e);
    if (slot && e.target.matches(':focus-visible')) show(slot);
  });
  roster.addEventListener('focusout', (e) => {
    if (target(e)) hide();
  });
  // The panel is fixed, so it would float away from its slot on scroll: dismiss it instead.
  // A click opens the item on Wowhead (or closes the row), so it goes then too
  addEventListener('scroll', () => current && hide(), { capture: true, passive: true });
  addEventListener('pointerdown', () => current && hide(), true);
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && current) hide(); }, true);
}

// Drag a bottom sheet down by its header to close it: it follows the finger, and let go
// past a quarter of its height (or flicked down) it slides out; otherwise it springs back.
// The item sheet is one at any width, the others only on phones (styles.css)
function dragToClose(sheet) {
  const header = sheet.querySelector('.sheet__header');
  let start = null;
  // The last two moves, for the speed at release (the release itself lands where the last move did)
  let prev = null;
  let last = null;
  const offset = (y) => Math.max(0, y - start.y);
  const settle = (to, then) => {
    sheet.style.transition = `transform ${MOTION.duration}ms ${MOTION.easing}`;
    sheet.style.transform = to;
    setTimeout(() => {
      sheet.style.transition = '';
      then?.();
    }, MOTION.duration);
  };
  header.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || e.target.closest('button')) return;
    if (!sheet.classList.contains('sheet--bottom') && !phoneLayout.matches) return;
    start = { y: e.clientY, t: e.timeStamp };
    prev = start;
    last = start;
    header.setPointerCapture(e.pointerId);
  });
  header.addEventListener('pointermove', (e) => {
    if (!start) return;
    prev = last;
    last = { y: e.clientY, t: e.timeStamp };
    sheet.style.transition = 'none';
    sheet.style.transform = `translateY(${offset(e.clientY)}px)`;
  });
  const end = (e) => {
    if (!start) return;
    const dy = offset(e.clientY);
    // Speed over the last move, in px/ms: a quick flick closes even when short
    const speed = (last.y - prev.y) / Math.max(1, last.t - prev.t);
    start = null;
    if (dy > sheet.offsetHeight / 4 || (dy > 16 && speed > 0.5)) {
      settle('translateY(100%)', () => {
        sheet.close();
        sheet.style.transform = '';
      });
    } else {
      settle('', null);
    }
  };
  header.addEventListener('pointerup', end);
  header.addEventListener('pointercancel', end);
}

function parseSheetInit() {
  const sheet = $('#parse-sheet');
  // A tier chip swaps the list under it; the chips stay as they are (just which is
  // pressed), so focus stays on the one clicked, and the sheet scrolls back to the top
  const chips = $('#tier-chips');
  chips.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip || !parseSheetMember) return;
    chips.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
    drawParseTier(parseTiers(parseSheetMember)[chip.dataset.tier]);
    sheet.querySelector('.sheet__scroll').scrollTop = 0;
  });
  refreshTierChips = dragScroll(chips);
  sheetInit(sheet);
}

function officerInit(login) {
  const btn = $('#officer-btn');
  const dialog = $('#officer-dialog');
  const form = dialog.querySelector('form');
  const input = dialog.querySelector('input');
  const error = dialog.querySelector('.officer-error');
  const reveal = dialog.querySelector('[data-reveal]');
  // Eye toggle: show what's typed, or hide it again
  const setReveal = (on) => {
    input.type = on ? 'text' : 'password';
    reveal.setAttribute('aria-pressed', String(on));
    reveal.setAttribute('aria-label', on ? 'Skjul passord' : 'Vis passord');
    reveal.innerHTML = tabler(on ? 'eyeOff' : 'eye', 'officer-reveal__icon');
  };
  setReveal(false);
  // Keep focus (and the caret) in the field while toggling
  reveal.addEventListener('pointerdown', (e) => e.preventDefault());
  reveal.addEventListener('click', () => {
    setReveal(input.type === 'password');
    input.focus();
  });
  const setMode = (payload) => {
    officer = payload?.stats || null;
    officerDays = { 7: payload?.days7 ?? 0 };
    officerSeries = payload?.counts || {};
    document.body.classList.toggle('is-officer', Boolean(payload));
    // The corner button turns from lock (log in) to logout; CSS swaps the icon
    document.documentElement.classList.toggle('is-unlocked', Boolean(payload));
    btn.setAttribute('aria-label', payload ? 'Logg ut av offisersvisning' : 'Offisersvisning');
    renderOfficerSummary();
    render();
  };
  officerSheetInit();
  // Logging out asks first
  const logout = $('#officer-logout');
  logout.querySelector('[data-cancel]').addEventListener('click', () => logout.close());
  logout.querySelector('form').addEventListener('submit', () => {
    // method="dialog" closes it; focus goes back to the corner button, now the lock
    forgetLogin();
    setMode(null);
  });
  btn.addEventListener('click', (e) => {
    if (officer) {
      lockScroll(logout);
      logout.showModal();
      // The dialog focuses Avbryt, and iOS Safari rings it even after a tap. Opened with a
      // tap or click (detail: the click count, 0 from the keyboard), park focus on the
      // dialog instead, as the sheets do; from the keyboard Avbryt keeps it, so Enter cancels
      if (e.detail) logout.focus();
      return;
    }
    error.hidden = true;
    input.value = '';
    setReveal(false);
    lockScroll(dialog);
    dialog.showModal();
  });
  // Avbryt is a plain button, not a submit: Enter submits with the form's first submit
  // button, so a submit-type Avbryt would swallow Enter
  dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const key = await passwordKey(input.value);
      const payload = await decryptOfficer(key);
      saveLogin(key, payload);
      dialog.close();
      // The dialog hands focus back to the button, which would show its ring after Enter
      btn.blur();
      setMode(payload);
    } catch {
      error.hidden = false;
      input.select();
    }
  });

  // Remembered from an earlier visit: show the last data before the first render (no
  // jump), then decrypt the current file to pick up a newer fetch
  if (!login || !(login.until > Date.now())) {
    // Expired, or the flag outlived the stored login (site data partly cleared)
    if (login || document.documentElement.classList.contains('is-unlocked')) {
      forgetLogin();
      setMode(null);
    }
    return;
  }
  setMode(login.data);
  decryptOfficer(login.key)
    .then((payload) => {
      // Renews the 30 days
      saveLogin(login.key, payload);
      if (JSON.stringify(payload) !== JSON.stringify(login.data)) setMode(payload);
    })
    .catch((err) => {
      // The password changed: back to locked. Offline or a failed fetch: keep what we have
      if (err?.name !== 'OperationError') return;
      forgetLogin();
      setMode(null);
    });
}

init();
