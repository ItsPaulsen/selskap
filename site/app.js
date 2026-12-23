import {
  STALE_DAYS, needsEnchant, ENCHANTABLE, isRaider, atMaxLevel, levelling,
  officerLists, outOfRoleGear, specName as raidSpec,
} from './officer-rules.mjs';
import { CLASSES, classIcon, TALENT_TREES, specIcon } from './classes.mjs';
import { linkedMember } from './links.mjs';
import { themeInit } from './themes.mjs';
import { searchTerms as terms, itemSearch, rowMatches, itemHits as itemHitsIn } from './search.mjs';
import {
  $, esc, ICON_URL, ICON_BG, reduceMotion, DOTS, MOTION, phoneLayout, tabler, tablerFilled, menu, dragScroll, sheetInit, showSheet, infoPopover,
} from './ui.mjs';
import { touchOnly, itemTooltip, tooltipBody, itemTips, openSheetFor, itemUrl } from './item-tips.mjs';
import { modelOf, loadViewer, showModel, hideModel } from './model3d.mjs';
import { lootTable, actingPhase, pageConfig, fromCouncil, bisCount, sourceText } from './loot-rules.mjs';
import { simRole, standInNote } from './loot-specs.mjs';
import { decryptFile, TILES_FLAG, loadLogin, saveLogin, forgetLogin, passwordDialog, logoutDialog } from './officer-login.mjs';

// Whether they raid as a healer, by their WoWSims sim (scripts/fetch.mjs m.sim)
const isHealer = (m) => simRole(m.sim) === 'healer';

// Slot order in the gear strip. null = small visual gap between groups.
const SLOTS = [
  ['HEAD', 'Head'], ['NECK', 'Neck'], ['SHOULDER', 'Shoulders'], ['BACK', 'Back'],
  ['CHEST', 'Chest'], ['WRIST', 'Wrist'], ['HANDS', 'Hands'], ['WAIST', 'Waist'],
  ['LEGS', 'Legs'], ['FEET', 'Feet'], null,
  ['FINGER_1', 'Ring 1'], ['FINGER_2', 'Ring 2'], ['TRINKET_1', 'Trinket 1'], ['TRINKET_2', 'Trinket 2'], null,
  ['MAIN_HAND', 'Main hand'], ['OFF_HAND', 'Off hand'], ['RANGED', 'Ranged'],
];
const iconStyle = (item) => (item.icon ? ` style="background-image:${ICON_BG(esc(item.icon))}"` : '');
// What Wowhead's tooltip needs besides the item: its enchant and, for a set piece, the
// pieces worn (the gear icons' data-wowhead, which the tooltip and item sheet ask with)
const itemParams = (item, st) => [item.enchantId && `ench=${item.enchantId}`, item.set && `pcs=${st.pieces}`].filter(Boolean).join('&');
// Puts those on the gear icon, for the tooltip's query
function whData(item, st) {
  const params = itemParams(item, st);
  return params ? ` data-wowhead="${esc(params)}"` : '';
}
const REAL_SLOTS = SLOTS.filter(Boolean);

// sort: set by sortMenu to the default for where the guild is (level, BiS, parse)
const state = { search: '', classId: '', sort: null, open: null, raid: null };
let data = null;
let config = {};


function stats(m) {
  if (!m.gear) return null;
  const bySlot = Object.fromEntries(m.gear.map((g) => [g.slot, g]));
  // Enchants only matter at max level (nobody enchants levelling gear), as on the officer
  // tile: below it nothing is marked missing, in the gear or the "Mangler enchant" sort
  const enchants = atMaxLevel(m, config);
  const missing = enchants ? REAL_SLOTS.filter(([s]) => needsEnchant(bySlot[s], enchantable(m), m.classId)).length : 0;
  const pieces = m.gear.map((g) => g.id).join(':');
  // The enchant WoWSims' BiS list has for each slot, named on the missing line (scripts/fetch.mjs)
  return { bySlot, missing, pieces, enchants, classId: m.classId, slots: enchantable(m), bisEnchants: m.bisEnchants || {} };
}
// An item missing an enchant that counts (see stats)
const lacksEnchant = (st, item) => st.enchants && needsEnchant(item, st.slots, st.classId);
// The slots that take an enchant for someone, from WoWSims (scripts/fetch.mjs): the ones their
// spec's lists enchant (m.enchantSlots), else the ones every list does (roster.json's), else the
// default
const enchantable = (m) => m.enchantSlots || data?.enchantSlots || ENCHANTABLE;

// Only the raid team for now (the Raiders / Max level tabs were removed); see officer-rules.mjs
const inView = (m) => isRaider(m, data.gearMinLevel);

// Everything except the class filter: the view, the search and the enchant sort.
// The class chips count with this, so their numbers follow the search.
function matches(m) {
  if (!inView(m)) return false;
  // Every word must match the name, class, spec or an equipped item, so
  // "elemental sham" and "rogue dragonstalker" both work
  // (search.mjs: while the item words are one item's name, the row needs that item)
  const words = searchTerms();
  if (words.length && !rowMatches(words, itemSearchNow(), `${m.name} ${CLASSES[m.classId]?.name || ''} ${m.spec?.name || ''}`, (m.gear || []).map((g) => g.name))) return false;
  // When sorting by missing enchants, only show the ones that have something to fix. By
  // parse everyone, those without parses last: it's the public default, and BiS (which
  // listed everyone) is officers' only
  if (state.sort === 'enchants' && !m._stats?.missing) return false;
  // By BiS, only max level: levelling gear isn't measured against a raid's BiS
  if (state.sort === 'score' && !atMaxLevel(m, config)) return false;
  return true;
}

// Norwegian alphabet order, so Æ, Ø and Å come after Z (ties in every sort)
const byName = (a, b) => a.name.localeCompare(b.name, 'nb');

const searchTerms = () => terms(state.search);

// Item search highlighting (search.mjs): while some words are in an item's name, every row
// dims its strip and lights only its matching items; a character who's listed because of
// their name but has none stays fully dimmed
let currentItemSearch = { words: [], together: false };
let itemSearchFor = null;
// The item side of the current search, worked out once per search text
const itemSearchNow = () => {
  if (itemSearchFor !== state.search) {
    itemSearchFor = state.search;
    currentItemSearch = itemSearch(searchTerms(), data.members.flatMap((m) => (m.gear || []).map((g) => g.name)));
  }
  return currentItemSearch;
};
const itemHits = (m) => itemHitsIn(itemSearchNow(), (m.gear || []).map((g) => [g, g.name]));

function filtered() {
  let list = data.members.filter((m) => matches(m) && (!state.classId || String(m.classId) === state.classId));

  const s = (m) => m._stats || { missing: 0 };
  // At max level, who got there first (the race, see raceOrder), so first place is on top;
  // those without a time (already there when the site first saw them) after
  const reached = new Map(newsEvents().filter((e) => e.type === 'max').map((e) => [e.slug, e.reachedMs]));
  const reachedAt = (m) => reached.get(m.slug) ?? Number.MAX_SAFE_INTEGER;
  const sorters = {
    ilvl: (a, b) => (b.ilvl || 0) - (a.ilvl || 0) || byName(a, b),
    level: (a, b) => b.level - a.level || reachedAt(a) - reachedAt(b) || (b.ilvl || 0) - (a.ilvl || 0) || byName(a, b),
    // Best parse average, high to low; those without parses after, by name
    parse: (a, b) => (hasParses(b) ? raidParses(b).avg : -1) - (hasParses(a) ? raidParses(a).avg : -1) || byName(a, b),
    enchants: (a, b) => s(b).missing - s(a).missing || byName(a, b),
    // Closest to BiS first; those WoWSims has no weights for yet (no score) after, by name, and
    // healers (never scored) at the very bottom (user, 2026-12-03)
    score: (a, b) => (b.score ?? -1) - (a.score ?? -1) || isHealer(a) - isHealer(b) || byName(a, b),
  };
  return list.sort(sorters[state.sort]);
}

// Armor on one line; rings through ranged/relic as a second group that
// drops to its own line when the row is too narrow
function renderStrip(st, hits) {
  const cell = (slot) => {
    if (!slot) return '<span class="gap"></span>';
    // A picture of the gear, with the item's tooltip when the mouse points at it (a click
    // opens the character); left to the open view for touch and the keyboard
    const item = st.bySlot[slot[0]];
    if (!item) return '<i class="icon is-empty"></i>';
    const warn = lacksEnchant(st, item);
    const hit = hits?.has(item) ? ' is-hit' : '';
    return `<i class="icon q-${item.quality}${warn ? ' no-ench' : ''}${hit}"${iconStyle(item)} data-item="${item.id}"${whData(item, st)} data-name="${esc(item.name)}"></i>`;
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

// An enchant line with an icon after it, whose hover tooltip names the enchant WoWSims' list
// has for the slot (enchantTipInit): an info icon by "Mangler enchant", a warning icon by a
// worn enchant that's weaker for the spec (scripts/fetch.mjs bisEnchants), both muted, as a
// weaker enchant may be close enough. Desktop only (styles.css hides it on phones), so a
// tooltip, not a button. A worn enchant that can't be told apart from the list's (a proc, run
// speed) gets the info icon too: different, not called worse. One line, the text cut short first
const enchantLine = (cls, text, pick, icon) => `<span class="ench${cls} ench--info"><span class="ench__text">${esc(text)}</span><span class="ench__hint" tabindex="0" role="img" aria-label="${icon === 'info' ? 'Enchant i WoWSims-listen' : 'Svakere enn WoWSims-listens enchant'}" data-enchant-pick="${esc(pick.name)}"${pick.gives ? ` data-enchant-gives="${esc(pick.gives)}"` : ''}>${tablerFilled(icon, 'ench__hint-icon')}</span></span>`;

function renderSlot(st, key, hits) {
  const item = st.bySlot[key];
  if (!item) return '<div class="slot is-empty"><i class="icon"></i></div>';
  const hit = hits?.has(item) ? ' is-hit' : '';
  const pick = st.bisEnchants[key];
  const ench = item.enchant
    ? (pick?.weaker ? enchantLine('', item.enchant, pick, 'alertTriangle')
      : pick?.differs ? enchantLine('', item.enchant, pick, 'info') : `<span class="ench">${esc(item.enchant)}</span>`)
    : lacksEnchant(st, item) ? (pick ? enchantLine(' missing', 'Mangler enchant', pick, 'info') : '<span class="ench missing">Mangler enchant</span>') : '';
  // The icon links to the item's Wowhead page, always in a new tab, and pointing at it (or
  // tabbing to it) shows the tooltip; the name is plain text. On touch a tap on either shows
  // the item sheet instead, whose title is the link
  return `<div class="slot${hit}">
    <a class="icon q-${item.quality}"${iconStyle(item)} href="${esc(itemUrl(item.id, config.wowhead))}" target="_blank" rel="noopener" data-item="${item.id}"${whData(item, st)} aria-label="${esc(item.name)}"></a>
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
// The season's raids, the ones the raid menu picks between: data.raid, then the older tiers
// still marked current (Barrow Deeps beside Hyjal Summit)
const seasonRaids = () => (data.raid ? [data.raid, ...(data.pastRaids || []).filter((r) => r.current)] : []);
// The raid the Parse sort, the parse line, the open view's parses and the 1-2-3 lights go
// by (user, 2026-12-22): the menu's pick (state.raid, a zone ID), else data.raid
const shownRaid = () => seasonRaids().find((r) => r.id === state.raid) || data.raid;
// A character's parses in a raid (by default the shown one): m.parses for data.raid, else
// m.pastParses by zone ID
const raidParses = (m, raid = shownRaid()) => (raid?.id === data.raid?.id ? m.parses : m.pastParses?.[raid?.id]) || null;
const hasParses = (m, raid = shownRaid()) => Boolean(raid && raidParses(m, raid)?.avg != null);
const parseAvg = (m) => raidParses(m).avg.toFixed(1);
// A character's tiers, each { raid, parses }: the current one first, always (parses null
// while they have none there: a new tier has just come, and it's the one that counts), then
// the older ones in data.pastRaids they have parses in (m.pastParses, by zone ID), newest first
// A tier whose every kill was voided (they died early each time) has parses with no
// average: its rows say so, its average is a dash
const parseTiers = (m) => (data.raid ? [
  { raid: data.raid, parses: m.parses || null },
  ...(data.pastRaids || []).map((raid) => ({ raid, parses: m.pastParses?.[raid.id] })).filter((t) => t.parses),
] : []);
// The panel and the sheet show for anyone with parses in any tier
const showsParses = (m) => parseTiers(m).some((t) => t.parses);
// A tier's average in the panel and the sheet; a grey dash with none in it
const tierAvg = (parses) => (parses?.avg != null
  ? `<span class="parses__avg ${parseClass(parses.avg)}">${parses.avg.toFixed(1)}</span>`
  : '<span class="parses__avg is-none">–</span>');

// In the open view, under the talents: the tier and the average, and on desktop one bar per
// boss with its parse under it. The bars are one quiet colour and the numbers plain, so
// the average is the one parse colour here; hovering a bar names its boss. Detaljer opens the sheet.
// Always the raid the menu shows: with parses only in other ones, a dash and empty bars
function renderParses(m) {
  if (!showsParses(m)) return '';
  const raid = shownRaid();
  const parses = raidParses(m, raid);
  const bars = raid.bosses.map((b, i) => {
    const v = parses?.best[i];
    // The bars go from 50 to 100, where the raid team's parses are, so 95 and 99 look apart
    // (from 0 they were all nearly full); under 50 a stub, the number says the rest. Unkilled:
    // an empty track and a dash, so the gap shows
    return `<li class="parses__boss${v == null ? ' is-none' : ''}" data-boss="${esc(b.name)}">
      <span class="parses__track"><span class="parses__fill" style="height: ${v == null ? 0 : Math.max((v - 50) * 2, 4)}%"></span></span>
      <span class="parses__num">${v ?? '–'}</span>
    </li>`;
  }).join('');
  return `<section class="parses" aria-label="Parses">
    <div class="parses__sum">
      <span class="parses__tier">${esc(raid.name)}</span>
      ${tierAvg(parses)}
      <button class="pill-button parses__more" type="button" data-parses="${esc(m.slug)}">Detaljer${tabler('chevronRight', 'pill-button__icon')}</button>
    </div>
    <ol class="parses__bars" aria-hidden="true">${bars}</ol>
  </section>`;
}

// The character picture: Blizzard's render, else their avatar
const pictureHtml = (m) => (m.render
  ? `<div class="render" style="background-image:url('${esc(m.render)}')"></div>`
  : m.avatar ? `<img class="avatar" src="${esc(m.avatar)}" alt="">` : '');

// How many of their BiS items they have, "BiS 5/16" (user, 2026-12-23: a number, not the %, and in
// the button, not over the picture); opens the list itself (openBisSheet). At the picture's foot,
// on phones after the gear (styles.css). m.sim: only those the fetch found a spec with lists for
const renderBisButton = (m) => (m.sim
  ? `<button class="pill-button doll-list" type="button" aria-haspopup="dialog" data-bis="${esc(m.slug)}"${m.bis ? ` aria-label="BiS-liste, har ${m.bis.have} av ${m.bis.of}"` : ''}>${m.bis ? `BiS <span class="doll-list__count">${m.bis.have}/${m.bis.of}</span>` : 'BiS-liste'}${tabler('chevronRight', 'pill-button__icon')}</button>`
  : '');

// Out of role, which gear the view shows and when it was seen: "Fury-gear, sist sett 29. nov.",
// in the BiS list's info (user, 2026-12-23: nothing over the picture). Only once it's a raid week
// old: fresher, it's as good as what they have on, and today or yesterday says nothing (user, 2026-12-03)
const RAID_GEAR_OLD_DAYS = 7;
function raidGearNote(m) {
  if (!m?.raidGear || Date.now() - Date.parse(m.raidGear.at) < RAID_GEAR_OLD_DAYS * 864e5) return '';
  const day = new Date(m.raidGear.at).toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' });
  return ` ${m.raidGear.spec}-gear, sist sett ${day}`;
}

// figureReady: false while the character picture is still loading, which puts hopping dots
// in its place until it's there. The 3D character (model3d.mjs) takes the picture's place
// where it can be drawn, with the dots until it's drawn (mountModel). Nothing over
// the picture: the BiS count is in the button at its foot (user, 2026-12-23)
function renderDetail(m, st, figureReady = true) {
  // Searching for an item: the gear view lights it up and dims the rest, like the strip
  const hits = itemHits(m);
  const col = (keys) => keys.map((k) => renderSlot(st, k, hits)).join('');
  const model = modelFor(m);
  if (model) figureReady = false;
  const figure = (figureReady ? '' : DOTS) + (model ? '<div class="model3d"></div>' : pictureHtml(m));
  return `<div class="detail"><div class="doll${hits ? ' is-searching' : ''}">
    <div class="doll-col left">${col(PAPERDOLL.left)}<div class="weapons">${col(PAPERDOLL.weapons.filter((k) => st.bySlot[k]))}</div></div>
    <div class="doll-figure${figureReady ? '' : ' is-loading'}">${figure}</div>
    <div class="doll-col right">${col(PAPERDOLL.right)}<div class="jewellery">${col(PAPERDOLL.jewellery)}</div></div>
    ${renderBisButton(m)}
  </div>${renderTalents(m)}${renderParses(m)}</div>`;
}

// A talent group's points per tree, in the game's order
const talentSplit = (m, g) => (TALENT_TREES[m.classId] || []).map(([tree]) => g.points[tree] || 0);

// Their talent groups with each one's index in m.talents, the spec they raid as first (the
// role's tree for a healer or tank, the spec config.json's roles names, as the gear shown):
// which one is active doesn't matter, the gear follows the raid spec. Else as Blizzard has
// them (user, 2026-12-03)
function talentGroups(m) {
  const plain = (name) => name?.replace(' Combat', '');
  const raid = plain(raidSpec(m, config));
  return (m.talents || []).map((g, i) => ({ g, i })).sort((a, b) => (plain(b.g.name) === raid) - (plain(a.g.name) === raid));
}

// The talents under the gear, above the parses: a card per talent group, the raid spec's
// first (talentGroups); with no dual spec yet, an empty second card, as an empty gear slot
// shows. Each opens its trees: the spec's icon, its name with the points in the class's three
// trees under it in the game's order (0/20/31, as players write it; the trees by name on
// hover), and a chevron
function renderTalents(m) {
  const groups = talentGroups(m);
  if (!groups.length) return '';
  const trees = TALENT_TREES[m.classId] || [];
  const card = ({ g, i }) => {
    const points = talentSplit(m, g);
    return `<button class="talent-card" type="button" data-talents="${esc(m.slug)}" data-group="${i}">
      <span class="talent-card__icon" style="background-image:${ICON_BG(specIcon(m.classId, g.name))}"></span>
      <span class="talent-card__text">
        <span class="talent-card__name">${esc(g.name.replace(' Combat', ''))}</span>
        <span class="talent-card__points" title="${esc(trees.map(([tree], j) => `${tree} ${points[j]}`).join(', '))}">${points.join('/')}</span>
      </span>
      ${tabler('chevronRight', 'talent-card__chevron')}
    </button>`;
  };
  return `<section class="talents" aria-label="Talenter">
    ${groups.map(card).join('')}
    ${groups.length < 2 ? '<div class="talent-card talent-card--empty">Ingen dual spec ennå</div>' : ''}
  </section>`;
}

// The level, in yellow as part of the name ("42 Runaldo"): only while a character is below max
// level (config.json), or for everyone while sorting by level, as it's the number the list
// goes by then
const maxLevel = () => config.maxLevel || 60;
const showsLevel = (m) => m.level < maxLevel() || state.sort === 'level';
const levelPart = (m) => (showsLevel(m) ? `<span class="name__level"><span class="sr-only">Level </span>${m.level}</span> ` : '');

// The spec by name ("Feral Combat" is split into Feral and Guardian by the fetch)
const specName = (m) => m.spec?.name.replace(' Combat', '') || CLASSES[m.classId]?.name || '';

// A plain number and a muted unit. The parse's colour waits for the open view: the row
// has the class colour already. By level the level is part of the name, so the line says
// their place ("5. plass", the Norwegian ordinal, number first as the other sorts' lines)
function subLine(m) {
  if (state.sort === 'level') return `<span class="sub__place"><b>${standings.get(m.slug)}.</b> plass</span>${placeMove(m)}`;
  if (state.sort === 'parse') return hasParses(m) ? `<span title="Beste snitt, ${esc(shownRaid().name)}"><b>${parseAvg(m)}</b> parse</span>` : `Ingen parses${wclServerButton(m)}`;
  // "8 items mangler enchant", "1 item mangler enchant", as the sort is named
  if (state.sort === 'enchants') {
    const n = m._stats.missing;
    return `<b>${n}</b> ${n === 1 ? 'item' : 'items'} mangler enchant`;
  }
  // Without weights for the spec (no score), the reason in the same "source: value" form
  // (user, 2026-12-03). Healers have no score (scripts/fetch.mjs) and just say Healer
  if (state.sort === 'score') return bisLine(m) || (isHealer(m) ? 'Healer' : 'WoWSims: ingen stat weights');
  return m.ilvl ? `<b>${m.ilvl}</b> ilvl` : '';
}

// "BiS: 87 %": their gear's worth against their BiS list's, rounded down as on Pre-BiS (can
// pass 100), in the BiS sort's line; '' without a score.
// A tank's % is against a tank list, so it says so ("BiS: 91 % · Tank"); dps is the norm and
// untagged (user, 2026-12-03). m.sim is the spec they raid as
// An info button after it where the % isn't against the real thing: our stand-in weights, or
// a pre-raid list (WoWSims has no raid BiS for the spec yet; m.scorePreRaid)
const bisLine = (m) => (m.score == null ? ''
  : `BiS: <b>${Math.floor(m.score * 100)} %</b>${simRole(m.sim) === 'tank' ? ' · Tank' : ''}${m.scorePreRaid ? preRaidButton(m) : m.scoreStandIn ? standInButton(m.classId) : ''}`);
const preRaidButton = (m) =>
  `<button class="info-btn info-btn--small sub__info" type="button" aria-label="Om scoren" popovertarget="standin-info" data-standin data-note="${esc(`Pre-BiS: WoWSims har ingen raid-BiS for ${specName(m)} ennå, så BiS er mot pre-raid-listen. Den bytter av seg selv når listen kommer.`)}">${tabler('info', 'info-btn__icon')}</button>`;

// After a score from our stand-in weights (WoWSims has none for the spec yet): an info button
// saying so, its panel shared (#standin-info, standInInit). In the row's line, so the click
// that opens it doesn't open the row (the roster's click handler)
const standInButton = (classId) =>
  `<button class="info-btn info-btn--small sub__info" type="button" aria-label="Om scoren" popovertarget="standin-info" data-standin="${classId}">${tabler('info', 'info-btn__icon')}</button>`;
// After "Ingen parses" for someone Warcraft Logs files under another ruleset than the guild's
// (m.wclServer; Ru En on normal): the same small info button and shared panel, saying so
const wclServerButton = (m) => (!m.wclServer ? ''
  : `<button class="info-btn info-btn--small sub__info" type="button" aria-label="Om parsene" popovertarget="standin-info" data-standin data-note="${esc(`Warcraft Logs har ${m.name} på ruleset ${m.wclServer}, ikke PvP som resten av guilden. Parsene hentes derfra og kommer her snart.`)}">${tabler('info', 'info-btn__icon')}</button>`);
let standInFor = null; // the info button whose panel is open (or opening)
function standInInit() {
  infoPopover(() => standInFor, $('#standin-info'), (pop) => { pop.textContent = standInFor?.dataset.note || standInNote(CLASSES[standInFor?.dataset.standin]?.name); });
}

// Parses only count once half a raid (config.raidSize, 20) of the team has them: before
// that, two people with a first log aren't a ranking, and a raider or two without a log
// (benched, not logged yet) shouldn't hold it back. Then the Parse sort appears (sortMenu,
// the default) and the top three get their medals
const parseTeam = (raid = shownRaid()) => data.members.filter((m) => inView(m) && hasParses(m, raid));
const parsesReady = (team = parseTeam()) => team.length >= (config.raidSize || 20) / 2;
// The Parse sort is there once any of the season's raids ranks the team
const anyParsesReady = () => seasonRaids().some((r) => parsesReady(parseTeam(r)));

// The raid team's top three by parse: { slug: 1, 2 or 3 }, for the gold, silver and bronze
// lights, by the Parse sort only (user, 2026-12-22). A place is one more than the number of
// teammates with a higher average, so a tie shares one (two golds, then bronze). From the
// whole team, not the filtered list, so a search or class filter never hands a place to
// someone else
function parsePlaces() {
  const team = parseTeam();
  if (!parsesReady(team)) return new Map();
  // Best first: a place is where the first average as good as theirs sits, plus one
  const avgs = team.map((m) => raidParses(m).avg).sort((a, b) => b - a);
  const places = team.map((m) => [m.slug, avgs.indexOf(raidParses(m).avg) + 1]);
  return new Map(places.filter(([, place]) => place <= 3));
}
const PLACE_WORDS = { 1: 'førsteplass', 2: 'andreplass', 3: 'tredjeplass' };

// Before parses rank anyone (levelling, then the first raids): the race to max level. The
// first three of the raid team to get there (the fetch's events, see newsEvents), by when they
// did: the game's achievement minute, else the hour the fetch saw it, so the same time shares
// a place. As with parses, a place is one more than the number who got there sooner. until:
// the race as the site knew it then (by when the fetch saw each)
function raceOrder(until = Infinity) {
  const reached = newsEvents().filter((e) => e.type === 'max' && e.ms <= until);
  const times = reached.map((e) => e.reachedMs).sort((a, b) => a - b);
  return new Map(reached.map((e) => [e.slug, times.indexOf(e.reachedMs) + 1]));
}

// Everyone's place by level, on the whole raid team (a search or class filter doesn't change
// it), as the level sort has them: higher level ahead; at max level, the race's order, those
// already there when the site first saw them after it. Equals share a place: the same level
// below max (the public data has no XP), or the same hour at max. levelOf and until give the
// places at another time (a day ago, see dayAgo): the levels then, and the race so far
function levelStandings(levelOf = (m) => m.level, until = Infinity) {
  const team = data.members.filter((m) => inView(m) && levelOf(m) != null);
  const race = raceOrder(until);
  const max = maxLevel();
  // At max: a race place, or one past the last for those with none
  const rank = (m) => (levelOf(m) >= max ? race.get(m.slug) ?? Infinity : null);
  const ahead = (o, m) => levelOf(o) > levelOf(m) || (levelOf(o) >= max && levelOf(m) >= max && rank(o) < rank(m));
  return new Map(team.map((m) => [m.slug, 1 + team.filter((o) => ahead(o, m)).length]));
}

// The level sort's places now and a day ago, set by render. A day ago is the fetch's level log
// (scripts/levels.mjs): the newest levels from at least a day back, with the race as it was
// then. Null without a day of log yet
let standings = new Map();
let dayAgo = null;
function standingsDayAgo() {
  const then = (data.levelLog || []).filter((e) => Date.now() - Date.parse(e.at) >= 864e5).at(-1);
  return then ? { places: levelStandings((m) => then.levels[m.slug], Date.parse(then.at)), levels: then.levels } : null;
}

// How far a character has moved in the level sort since a day ago: up only when they levelled
// themselves, down only when someone went past them. Someone leaving or joining the team, or
// two sharing a place, moves the numbers without anyone doing anything, so that says nothing
function placeMove(m) {
  const before = dayAgo?.places.get(m.slug);
  const now = standings.get(m.slug);
  if (before == null || before === now) return '';
  const passed = [...standings].some(([slug, place]) => place < now && dayAgo.places.has(slug) && dayAgo.places.get(slug) >= before);
  const up = before > now;
  if (up ? m.level <= dayAgo.levels[m.slug] : !passed) return '';
  const n = Math.abs(before - now);
  return `<span class="move ${up ? 'is-better' : 'is-worse'}" title="${up ? 'Opp' : 'Ned'} ${n} siste døgn">${tabler(up ? 'arrowUp' : 'arrowDown', 'move__icon')}${n}<span class="sr-only"> ${up ? 'opp' : 'ned'} siste døgn</span></span>`;
}

// Who has the gold, silver and bronze lights, and what a screen reader says about it: the
// top three by parse, once parses rank the team; ties share a place. Until then nobody (the
// level race's top three had them until 2026-12-03, when the page turned to BiS; git
// history has that)
function podium() {
  // Only by a raid's parses: none under Mangler enchant (user, 2026-12-22)
  return { places: state.sort === 'parse' && parsesReady() ? parsePlaces() : new Map(), words: (place) => `${PLACE_WORDS[place]} på parse i ${shownRaid().name}` };
}

// The top three's light (.podium__ring in styles.css) runs round the character's edge: a
// line of light that slides through four strips, one per edge, one after the other, so at
// a corner it's partly on both and bends round it at its full length. Each strip's light
// is a transform animation, which the compositor runs without the main thread. The
// timings depend on the edge's size, so they're set from it, and again whenever it changes
// (a resize, the gear strip wrapping, every frame of opening or closing).
// Every light goes round in the same time, on the page's clock: a closed row's at one speed
// on every screen, an open character's faster and longer by as much as its edge is longer,
// so it's always at the same point of its lap as the closed ones. Closing just shrinks it
// back to theirs, in step, and re-renders (every keystroke in the search) never move it.

// The ring: four edge strips, each with its light (a line and its glow)
const PODIUM_RING = `<span class="podium__ring" aria-hidden="true">${'<span class="podium__edge"><span class="podium__light"></span></span>'.repeat(4)}</span>`;
// px per ms round a closed row: a phone's in about 8 seconds, a desktop one in about 20
const PODIUM_LIGHT_SPEED = 0.11;
const podiumObserver = new ResizeObserver((entries) => entries.forEach((e) => runPodiumLight(e.target)));
// Back on screen after scrolling away, it's made anew (from the clock): Safari can leave an
// animation stopped once its row has been off screen
const podiumOnScreen = new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && runPodiumLight(e.target)));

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
  const w = ring.offsetWidth, h = ring.offsetHeight;
  if (!w || !h) return;
  const rowH = row.offsetHeight;
  const perimeter = 2 * (w + h);
  // Closed, the ring is the row's; how many times longer this one is, and its lap's time
  const scale = perimeter / (2 * (w + rowH));
  const lap = perimeter / scale / PODIUM_LIGHT_SPEED;
  // The line: about 4.8 times the closed row's height; open, as much longer as the
  // edge is, and three times that again, growing with the slide (how far the open view is
  // down: its content's full height even while the slide clips it). Never so long that
  // it's on both ends of an edge at once
  const view = row.nextElementSibling;
  const opened = view ? Math.min(1, (h - rowH) / Math.max(1, view.scrollHeight)) : 0;
  const length = Math.min((4 * rowH - 16) * 1.2 * scale * (1 + 2 * opened), perimeter - Math.max(w, h) - 1);
  // The line's head, from the share of the lap the clock is at: its middle is there, so it
  // grows (and shrinks) the same at both ends
  const along = (((performance.now() % lap) / lap) * perimeter + length / 2) % perimeter;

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
    const anim = light.animate(edgeKeyframes(start, len, length, perimeter), { duration: lap, iterations: Infinity });
    anim.currentTime = (along / perimeter) * lap;
  });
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
  const cls = CLASSES[m.classId] || { name: 'Unknown', color: 'var(--muted)' };
  const st = m._stats;
  const open = state.open === m.slug;
  // Class is left out: the name color already says it (still searchable)
  // The spec (name and talent points) is on the name's hover; below the name, the one
  // number the list is sorted by: the reason the character is where it is
  const line = subLine(m);
  const sub = line ? `<span class="sub">${line}</span>` : '';
  // The spec they raid as (config.json's roles first), as the gear shown: its icon leads the name
  // (user, 2026-12-23), and the hover has the points when it's the one active now
  const spec = raidSpec(m, config)?.replace(' Combat', '') || '';
  const specTitle = !spec ? cls.name : spec === specName(m) && m.spec?.trees ? `${spec}: ${m.spec.trees}` : spec;
  const place = places.get(m.slug);

  // The ring goes round the whole character, so it follows the open view's height too
  return `<li${place ? ` class="podium podium--${place}"` : ''}>
    ${place ? PODIUM_RING : ''}
    <div class="row" data-slug="${esc(m.slug)}" role="button" tabindex="0" aria-expanded="${open}">
      <span class="who who--spec"><span class="who__spec" title="${esc(specTitle)}" aria-hidden="true" style="background-image:${ICON_BG(specIcon(m.classId, spec))}"></span><span class="name" title="${esc(specTitle)}" style="color:${cls.color}">${levelPart(m)}${esc(m.name)}</span>${place ? `<span class="sr-only">, ${words(place, m)}</span>` : ''}${sub}</span>
      <div class="strip-wrap" aria-hidden="true"><div class="strip${hits ? ' is-searching' : ''}">${renderStrip(st, hits)}</div></div>
      ${tabler('chevron', 'row__chevron')}
    </div>
    ${open ? renderDetail(m, st) : ''}
  </li>`;
}

function render() {
  const list = filtered();
  // An open character stays open while it's in the results; filtered out, it closes for
  // good (rather than coming back open when the search or class filter is cleared)
  if (state.open && !list.some((m) => m.slug === state.open)) state.open = null;
  syncLink();
  doneLoading();
  // The red missing-enchant marks under the gear only show when sorting by them
  $('#roster').classList.toggle('show-enchants', state.sort === 'enchants');
  standings = state.sort === 'level' ? levelStandings() : new Map();
  dayAgo = state.sort === 'level' ? standingsDayAgo() : null;
  const places = podium();
  $('#roster').innerHTML = list.length
    ? list.map((m) => renderRow(m, places)).join('')
    : state.sort === 'enchants'
      ? '<li class="empty"><strong>Ingen mangler enchant 🎉</strong></li>'
      : state.sort === 'parse' && !state.search
        ? '<li class="empty"><strong>Ingen parses her</strong></li>'
        : '<li class="empty"><strong>Ingen treff 😕</strong></li>';
  // The open character's 3D figure carries over into the redrawn list; anyone else's goes
  hideModel(null, { keep: state.open });
  if (state.open) mountModel(rowFor(state.open).nextElementSibling);
  preloadViewer();
  startPodiumLights();
}

// The 3D viewer's script, fetched while the page is idle once the list is up, so the first
// open view with a character only waits for the character (not on phones, which don't draw one)
function preloadViewer() {
  if (!data.members.some(modelFor)) return;
  const load = () => loadViewer(config.modelviewer).catch(() => {});
  if ('requestIdleCallback' in window) requestIdleCallback(load, { timeout: 3000 });
  else setTimeout(load, 1000);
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
    <strong>Ingen data ennå</strong>
    Kjør «Fetch roster» under Actions i GitHub. Siden fylles ut når den er ferdig.
  </li>`;
  $('.controls').hidden = true;
}

const rowFor = (slug) => $(`.row[data-slug="${CSS.escape(slug)}"]`);

async function collapse(slug) {
  const row = slug && rowFor(slug);
  if (!row) return;
  row.setAttribute('aria-expanded', 'false');
  const detail = row.nextElementSibling;
  await slide(detail, 'close');
  detail?.remove();
  hideModel(slug);
}

// The 3D character, where the open view shows a picture (not on phones) and the viewer has
// the character's race (model3d.mjs)
const modelFor = (m) => !phoneLayout.matches && modelOf(m, config.modelviewer);
// Draws the open character in their open view (detail), once it's in the page; the picture
// instead if the viewer can't load
function mountModel(detail) {
  const el = detail?.querySelector('.model3d');
  const m = el && data.members.find((x) => x.slug === state.open);
  if (!m) return;
  const figure = el.parentElement;
  showModel(el, m.slug, modelFor(m))
    .catch(() => {
      el.insertAdjacentHTML('afterend', pictureHtml(m));
      el.remove();
    })
    .finally(() => figure.classList.remove('is-loading'));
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
  if (m && modelFor(m)) return;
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
  if (modelFor(m)) mountModel(detail);
  else if (!ready) loadPicture(src).then(() => detail.querySelector('.doll-figure')?.classList.remove('is-loading'));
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
// the back button. A first name alone opens them too while it's theirs alone (links.mjs)
const linkedSlug = () => location.hash.slice(1) || location.pathname.slice(1);
function syncLink() {
  const path = state.open ? `/${state.open}` : '/';
  if (location.pathname !== path || location.hash) history.replaceState(null, '', path + location.search);
}
async function openLinked(slug) {
  // The address cleared by hand: close whoever's open
  if (!slug) return state.open && toggle(state.open);
  const m = linkedMember(data.members, slug);
  // Not someone the page lists (gone from the guild, a typo): the plain page
  if (!m || !inView(m)) return syncLink();
  if (state.open === m.slug) return;
  // The parse and enchant sorts list only some: then the one that lists everyone (the search
  // and class filter are cleared too, for a link opened in a tab that had them)
  if (!filtered().includes(m)) {
    state.search = '';
    $('#search').value = '';
    state.classId = '';
    // BiS lists everyone at max level; an alt below it shows by level
    if (!filtered().includes(m)) state.sort = anyParsesReady() ? 'parse' : !levelling(data.members, rulesConfig()) && atMaxLevel(m, config) ? 'score' : 'level';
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

// Class filter: a scrollable row of chips (icon + live count) under the search
let drawChips = () => {};
function classChips(classIds) {
  // Chips for every class on the raid team; counts are live (they follow the search)
  const raiders = data.members.filter(inView);
  const chips = [
    { value: '', icon: 'inv_bannerpvp_01', label: 'Alle klasser' },
    ...classIds.filter((id) => raiders.some((m) => m.classId === id)).map((id) => ({
      value: String(id), icon: classIcon(id), label: CLASSES[id].name,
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
        <span class="chip__icon" style="background-image:${ICON_BG(c.icon)}"></span>${n}
      </button>`;
    }).join('');
  };
  drawChips = draw;
  draw();
  // A newer roster redraws the chips; the listeners are bound once
  if (root.dataset.bound) return;
  root.dataset.bound = '1';
  root.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.classId = chip.dataset.value;
    drawChips();
    render();
  });
  dragScroll(root);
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
    // The stand-in score's info: its panel opens (popovertarget), not the row
    const standIn = e.target.closest('[data-standin]');
    if (standIn) { standInFor = standIn; return; }
    const parses = e.target.closest('[data-parses]');
    if (parses) return openParseSheet(parses.dataset.parses);
    const bis = e.target.closest('[data-bis]');
    if (bis) return openBisSheet(bis.dataset.bis);
    const talents = e.target.closest('[data-talents]');
    if (talents) return openTalents(talents.dataset.talents, Number(talents.dataset.group));
    // Touch screens have no hover for the tooltip: a tap on an item (icon or name) shows it
    // in a sheet (its title links to Wowhead), so the icon's link doesn't open here
    const slot = touchOnly.matches && e.target.closest('.detail .slot:not(.is-empty)');
    if (slot) {
      e.preventDefault();
      return openItemSheet(slot.querySelector('.icon'));
    }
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

async function init() {
  themeInit($('#theme-menu'));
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
  fameInit();
  talentsInit();
  bisInit();
  enchantTipInit();
  standInInit();
  sheetInit($('#item-sheet'));
  itemTipInit();
  let next;
  try {
    next = await loadRoster();
  } catch {
    doneLoading();
    $('.controls').hidden = true;
    $('#roster').innerHTML = '<li class="empty"><strong>Fikk ikke hentet medlemmene</strong>Prøv igjen om litt.</li>';
    return;
  }
  if (!next.data.members?.length) return renderEmpty();
  useRoster(next);
  // Read before anything renders, which writes the (still closed) list's address (a
  // remembered officer login renders at once). A reload starts on the plain page: the link
  // is for opening someone from elsewhere, and a refresh shouldn't keep the last character open
  const reload = performance.getEntriesByType('navigation')[0]?.type === 'reload';
  const linked = reload ? '' : linkedSlug();
  refreshOfficer = officerInit(await login);
  render();
  drawNews();
  drawFame();
  if (linked) openLinked(linked);
  // An old #link pasted into the same tab
  addEventListener('hashchange', () => openLinked(linkedSlug()));
  refreshOnReturn();
}

// roster.json and the site settings. no-cache: always checked with the server, but an
// unchanged file comes back as a near-empty 304 (the server's ETag) instead of being
// downloaded again
async function loadRoster() {
  const [text, cfg] = await Promise.all([
    fetch('data/roster.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status)))),
    // Public site settings (realm, region, Warcraft Logs host); no secrets in it
    fetch('config.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => ({})),
  ]);
  return { text, data: JSON.parse(text), config: cfg };
}

// A raider out of their role (an elemental shaman healing a dungeon, a fury warrior tanking
// one) is shown in the gear last seen in their raid spec, as their BiS %, Pre-BiS and the
// BiS list have it (outOfRoleGear): its items, its item level (Blizzard's, saved with it;
// none where it wasn't) and, where it was saved with its looks, the 3D character in it.
// m.raidGear says so in the open view; m.worn keeps what they have on (user, 2026-12-03)
function inRaidGear(m) {
  const saved = outOfRoleGear(m, config);
  if (!saved) return;
  m.worn = { gear: m.gear, ilvl: m.ilvl };
  // In a PvP set: "PvE-gear, sist sett …"
  m.raidGear = { spec: m.pvpGear ? 'PvE' : raidSpec(m, config).replace(' Combat', ''), at: saved.at };
  if (!saved.gear.some((g) => g.display)) m.modelGear = m.gear;
  m.gear = saved.gear;
  m.ilvl = saved.ilvl ?? null;
}

// Everything drawn from roster.json but the list itself: on the first load, and again when
// a newer file comes in
let rosterText = '';
function useRoster(next) {
  rosterText = next.text;
  data = next.data;
  // The BiS lists come with the roster's update: read again the next time one is opened
  lootLoad = null;
  config = next.config;
  data.members.forEach((m) => { inRaidGear(m); m._stats = stats(m); });

  document.title = data.guild.name;
  $('#guild-name').textContent = data.guild.name;
  // Who the list holds (ranks 0 to RAIDER_MAX_RANK, so the rest know why they're missing),
  // then, in Norwegian, "Oppdatert 29. sep. kl. 12:31"
  const at = new Date(data.updatedAt);
  const day = at.toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' });
  const time = at.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
  $('#guild-meta').textContent = `Kun raidere og over · Oppdatert ${day} kl. ${time}`;
  // Blizzard's API only gives the first saved outfit, not the one worn (user, 2026-12-23)
  $('#model-meta').textContent = config.modelviewer ? '3D-modellene viser transmog fra slot 1' : '';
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
}

// The page is loaded once, but a tab (or the home-screen app, which has no reload) can stay
// open for days while the fetch updates the data every hour. Coming back to it after a few
// minutes away checks for a newer file and redraws quietly: the open character, search, sort
// and filter stay. Not while a sheet or menu is open (it lists the old data); the next
// return catches up
const RECHECK_AFTER = 5 * 60e3;
let refreshOfficer = async () => null;
function refreshOnReturn() {
  let checkedAt = Date.now();
  const check = async () => {
    if (document.hidden || Date.now() - checkedAt < RECHECK_AFTER) return;
    checkedAt = Date.now();
    const busy = () => animating || document.querySelector('dialog[open], :popover-open');
    const next = await loadRoster().catch(() => null);
    const fresh = next?.data.members?.length && next.text !== rosterText;
    // The officer file is fetched hourly too, and is often the only one that changed
    const showOfficer = await refreshOfficer();
    if ((!fresh && !showOfficer) || busy()) return;
    if (fresh) useRoster(next);
    showOfficer?.();
    renderOfficerSummary();
    render();
    drawNews();
    drawFame();
  };
  document.addEventListener('visibilitychange', check);
  // Back to a page kept in memory (Safari's back-forward cache)
  addEventListener('pageshow', (e) => e.persisted && check());
}

// The same for everyone; officer insights live in the summary card, not here. It follows
// the guild through a new game (WoW Forever starts everyone at level 1). Each sort appears
// once it has something to go by, and the newest one is the default:
//   BiS              once anyone is at max level (only they are listed by it); the default
//                    until parses come (user, 2026-12-03: the page leads with gear, not the race).
//                    Gone once parses lead (user, 2026-12-17): the open view shows everyone's %
//   Mangler enchant  from then too (enchants only count at max level)
//   Level            only while levelling (fewer than a raid, config.raidSize (20), at max
//                    level: officer-rules.mjs's levelling, which the officer tiles follow
//                    too); after that a few alts below max level don't make it worth a sort
//                    (user, 2026-12-08), except while a link to one of them has it on; the
//                    default only while nobody is at max level
//   (Item level was one; dropped 2026-12-08: BiS is the one to follow, user)
//   Parse            once half a raid has parses; then the default, listing everyone
function sortMenu() {
  const team = data.members.filter(inView);
  const byParse = anyParsesReady();
  const raidReady = !levelling(data.members, rulesConfig());
  const anyMax = team.some((m) => atMaxLevel(m, config));
  const byLevel = (!byParse && !raidReady) || state.sort === 'level';
  // Parse is one entry per season raid, by its name (user, 2026-12-22: one menu, and both are
  // parse raids, so no "Parse" in them), Hyjal Summit (data.raid) first; "Parse" with one raid.
  // The raid isn't kept: Hyjal each visit
  const raids = seasonRaids();
  const parseOptions = raids.length > 1
    ? raids.map((r) => ({ value: `parse:${r.id}`, label: r.name }))
    : [{ value: `parse:${data.raid?.id}`, label: 'Parse' }];
  const options = [
    anyMax && !byParse && { value: 'score', label: 'BiS' },
    ...(byParse ? parseOptions : []),
    anyMax && { value: 'enchants', label: 'Mangler enchant' },
    byLevel && { value: 'level', label: 'Level' },
  ].filter(Boolean);
  const current = () => (state.sort === 'parse' ? `parse:${shownRaid().id}` : state.sort);
  const fallback = byParse ? 'parse' : anyMax ? 'score' : 'level';
  if (!options.some((o) => o.value === current())) { state.sort = fallback; state.raid = null; }
  // Nothing to choose between while levelling
  $('#sort-menu').hidden = options.length < 2;
  // The default leads the menu (the raids keep their order)
  const isDefault = (o) => o.value.split(':')[0] === fallback;
  options.sort((a, b) => isDefault(b) - isDefault(a));
  menu($('#sort-menu'), {
    label: 'Sorter etter',
    value: current(),
    compactIcon: 'sortAscending',
    options,
    // The enchant and parse sorts hide characters (fully enchanted, no parses), so recount the
    // chips. An open character closes: the new order would move it, often off screen (a
    // search or class filter keeps it open, since that narrows down to someone)
    onChange: (v) => {
      const [sort, raid] = v.split(':');
      state.sort = sort;
      if (raid) state.raid = Number(raid);
      state.open = null;
      drawChips();
      render();
    },
  });
}

// ── Officer mode ───────────────────────────────────────────────────────────
// Last login and gear progress live in data/officer.enc.json, encrypted by the fetch
// script with OFFICER_PASSWORD (see scripts/officer.mjs). The password is asked for
// here and the file is decrypted in the browser; it's remembered for this tab only.
let officer = null; // { slug: { lastLogin, unenchanted, score } }
let officerSeries = {}; // { 'YYYY-MM-DD': { enchants, score } }, one per day
const off = (m) => officer?.[m.slug] || {};
// { stats, counts }
const decryptOfficer = (key) => decryptFile('data/officer.enc.json', key);

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// The change in a tile's count since a week ago, from the daily counts the fetch keeps
// (the oldest within the last 7 days; while history is younger, whatever there is).
// Null without history. Fewer is better on the count tiles, so down is better; on the
// Gear-score tile (higherIsBetter) up is
function weekChange(key, now) {
  const today = isoDay(Date.now());
  const weekAgo = isoDay(Date.now() - 7 * 864e5);
  const from = Object.keys(officerSeries).sort().find((d) => d >= weekAgo && d < today);
  const then = from && officerSeries[from][key];
  if (then == null) return null;
  const d = Math.round((now - then) * 10) / 10;
  const better = OFFICER_LISTS[key]?.higherIsBetter ? d > 0 : d < 0;
  // No change keeps the muted ink, text and line alike: nothing to flag
  return { d, from, weekAgo, cls: d === 0 ? '' : better ? 'is-better' : 'is-worse' };
}

// Under the number: the change, signed and green down or red up (no change is a plain,
// muted 0), then what it's against
function trendLine(key, now) {
  const c = weekChange(key, now);
  if (!c) return '<span class="stat__trend">Ingen historikk ennå</span>';
  const against = c.from === c.weekAgo ? 'siste 7 dager' : `siden ${new Date(c.from).toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' })}`;
  // A real minus sign, as wide as the plus; the Gear-score tile's in percentage points
  const unit = OFFICER_LISTS[key]?.unit || '';
  const num = (v) => v.toLocaleString('nb-NO', { maximumFractionDigits: 1 });
  const change = (c.d > 0 ? `+${num(c.d)}` : c.d < 0 ? `−${num(-c.d)}` : '0') + unit;
  return `<span class="stat__trend"><span class="stat__change ${c.cls}">${change}</span> ${against}</span>`;
}

// Monotone cubic through the points (d3's curveMonotoneX, which Recharts' "monotone" is):
// smooth, but never above or below the points on either side, so no made-up peaks or dips
// The monotone curve through the points, as cubic Bézier segments [p0, c1, c2, p1]
function monotoneCurve(pts) {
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
  return pts.slice(0, -1).map(([x0, y0], i) => {
    const [x1, y1] = pts[i + 1], dx = (x1 - x0) / 3;
    return [[x0, y0], [x0 + dx, y0 + t[i] * dx], [x1 - dx, y1 - t[i + 1] * dx], [x1, y1]];
  });
}
const monotonePath = (pts) => monotoneCurve(pts).reduce((d, [, c1, c2, p1]) => `${d}C${c1},${c2},${p1}`, `M${pts[0][0]},${pts[0][1]}`);

// Along the tile's bottom: the same week as the change above it, from the day it's against
// to today's live number, so the line starts at the old count and ends at the new one.
// Drawn as HeroUI's KPI chart (a Recharts area chart): a monotone line edge to edge, with
// a dotted fill fading downwards. 0 sits "bottom" px above the tile's edge, so a line at 0
// never runs along the border or into the corners, and the dots stop there too, so the
// fill is the count itself (none at 0). Left out until there are 3 days to draw.
const SPARK = { h: 48, top: 4, bottom: 8 };
function sparkline(key, now) {
  const c = weekChange(key, now);
  if (!c) return '';
  const today = isoDay(Date.now());
  const points = Object.keys(officerSeries).sort()
    .filter((d) => d >= c.from && d < today && officerSeries[d][key] != null)
    .map((d) => [d, officerSeries[d][key]]);
  points.push([today, now]);
  if (points.length < 3) return '';
  const { h, top, bottom } = SPARK;
  const t0 = Date.parse(points[0][0]);
  const span = Date.parse(today) - t0;
  // The top is at least 5, so one player coming or going (1 to 0) is a dip, not a cliff. The
  // Gear-score tile (a percentage) spans its own values instead, 5 points round them, so a
  // change of a few points shows
  const values = points.map(([, v]) => v);
  const [lo, hi] = OFFICER_LISTS[key]?.unit
    ? [Math.max(0, Math.min(...values) - 5), Math.min(100, Math.max(...values) + 5)]
    : [0, Math.max(5, ...values)];
  // x as a share of the width (the tile's, known once it's drawn), y in px down the 48px chart
  const xy = points.map(([d, v]) => [
    (Date.parse(d) - t0) / span,
    top + (1 - (v - lo) / (hi - lo)) * (h - top - bottom),
  ]);
  return `<span class="stat__spark" data-key="${key}" data-spark="${JSON.stringify(xy.map(([x, y]) => [+x.toFixed(4), +y.toFixed(2)]))}" aria-hidden="true"></span>`;
}

// The chart itself, drawn as Coinbase draws theirs: an SVG at the tile's real size, in pixels,
// nothing stretched, the dots real circles in a 4px pattern (CSS dots in a stretched chart came
// out uneven on Windows' scaled screens, a row of them on the line). The dots fill the area from
// the line (drawn over them) down to 0, fading downwards; none at 0. Redrawn when the tile resizes.
// The line is 2px with round joins and ends, as Coinbase's: a line of one screen pixel or less
// Chrome draws as a "hairline" (the curve cut into short pieces drawn one by one), which on a
// 100% screen showed dots where the pieces met
const sparkSizes = new ResizeObserver((entries) => entries.forEach((e) => drawSpark(e.target)));
function drawSpark(el) {
  const w = Math.round(el.clientWidth);
  if (!w || el.dataset.width === String(w)) return;
  el.dataset.width = w;
  const { h, bottom } = SPARK;
  const floor = h - bottom;
  const xy = JSON.parse(el.dataset.spark).map(([x, y]) => [x * w, y]);
  const line = monotonePath(xy);
  const id = `spark-${el.dataset.key}`;
  const dots = xy.some(([, y]) => y < floor - 1)
    ? `<defs>
        <pattern id="${id}-dots" patternUnits="userSpaceOnUse" width="4" height="4"><circle cx="2" cy="2" r="1" fill="currentColor"/></pattern>
        <linearGradient id="${id}-fade" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${floor}">
          <stop offset="0" stop-color="#fff" stop-opacity="0.5"/><stop offset="1" stop-color="#fff" stop-opacity="0.075"/>
        </linearGradient>
        <mask id="${id}-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="url(#${id}-fade)"/></mask>
      </defs>
      <path d="${line}L${w},${floor}L0,${floor}Z" fill="url(#${id}-dots)" mask="url(#${id}-mask)"/>`
    : '';
  el.innerHTML = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${dots}
    <path class="stat__line" d="${line}" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

// Summary tiles above the roster: who needs a word, for the raid team
// Off for now (user, 2026-12-18): Mangler enchant and Gear-score aren't shown; their lists, rules
// and history stay, so putting their keys back in OFFICER_TILES brings them back
const OFFICER_TILES = [];
function renderOfficerSummary() {
  const box = $('#officer-summary');
  box.hidden = !officer || !OFFICER_TILES.length;
  // Pre-BiS (the Loot Council once raiding starts): for officers, levelling or not, as gearing
  // up starts with the first at max level (the page says when no one is yet)
  $('#loot-link').hidden = !officer;
  if (box.hidden) return;
  // Every tile has the same parts: label, number, trend and (with history) its line. The
  // number is the size of its list, and the tile opens that list (an empty one says so, happily)
  // The Gear-score tile's number is its list's average (tileValue), in percent
  const tile = (key) => {
    const list = OFFICER_LISTS[key];
    const members = officerList(key);
    const n = list.tileValue ? list.tileValue(members) : members.length;
    const value = list.tileValue ? (n == null ? '–' : `${Math.round(n)}${list.unit}`) : `${n} ${n === 1 ? 'spiller' : 'spillere'}`;
    return `<button class="stat" type="button" data-list="${key}">
      <span class="stat__label">${list.title}</span>
      <span class="stat__value">${value}</span>
      ${n == null ? '<span class="stat__trend">Ingen med score ennå</span>' : trendLine(key, n)}
      ${n == null ? '' : sparkline(key, n)}
    </button>`;
  };
  // While levelling, Mangler enchant is left out: nobody enchants levelling gear, and it only
  // counts max level. It comes back by itself once a raid's worth is at max level
  const tiles = OFFICER_TILES.filter((key) => key !== 'enchants' || !levelling(data.members, rulesConfig()));
  box.innerHTML = tiles.map(tile).join('');
  sparkSizes.disconnect();
  box.querySelectorAll('.stat__spark[data-spark]').forEach((el) => sparkSizes.observe(el));
  try { localStorage.setItem(TILES_FLAG, String(tiles.length)); } catch { /* storage blocked */ }
}

// ── Officer lists (the sheet) ──────────────────────────────────────────────

// The tile rules' config (config.json), for the lists
const rulesConfig = () => ({ ...config, gearMinLevel: data.gearMinLevel });
// Who the enchant tile leaves out (officer-rules.mjs)
const notCounted = () => `Spillere som ikke har logget inn på ${STALE_DAYS} dager, og karakterer under level ${config.maxLevel || 60}, er ikke med.`;

// One item in a row's details: icon and name in its quality colour
const sheetItem = (g) =>
  `<li class="sheet-item"><span class="icon q-${g.quality}"${iconStyle(g)}></span><span class="sheet-item__name t-${g.quality}">${esc(g.name)}</span></li>`;

// Which raiders each tile counts, in what order the sheet lists them, and what each
// row shows on the right (value) and, when it opens, below (items)
const OFFICER_LISTS = {
  enchants: {
    title: 'Mangler enchant',
    desc: () => `Slots som kan enchantes, men ikke er det. ${notCounted()}`,
    sort: (a, b) => off(b).unenchanted.length - off(a).unenchanted.length || byName(a, b),
    value: (m) => off(m).unenchanted.length,
    // Opens to the items that lack one
    items: (m) => off(m).unenchanted,
  },
  // Each scored raider's gear against their BiS, as Pre-BiS's Score (scripts/officer.mjs): the
  // tile shows the average, in percent, and higher is better
  score: {
    title: 'Gear-score',
    unit: ' %',
    higherIsBetter: true,
    tileValue: (members) => (members.length ? (members.reduce((sum, m) => sum + off(m).score, 0) / members.length) * 100 : null),
    desc: () => 'Snittet av hvor nær BiS gearet er. Teller bare dem WoWSims har stat weights for.',
    // Furthest from BiS first
    sort: (a, b) => off(a).score - off(b).score || byName(a, b),
    value: (m) => `${Math.floor(off(m).score * 100)} %`,
  },
};
// Who's in each list comes from the shared rules (officer-rules.mjs); the order is ours
const officerList = (key) => officerLists(data.members, off, rulesConfig())[key].sort(OFFICER_LISTS[key].sort);

let sheetList = null; // the list the sheet shows, for opening a row's details

function openOfficerSheet(key) {
  const sheet = $('#officer-sheet');
  const list = OFFICER_LISTS[key];
  const members = officerList(key);
  sheet.querySelector('.sheet__title').innerHTML = `${list.title}<span class="sheet__count">${members.length}</span>`;
  // What the list means lives behind the info button (see officerSheetInit)
  sheet.querySelector('[data-sheet-info]').hidden = !list.desc;
  // Name (in class colour) and the number on the right. Rows are info only, except in a
  // list with details, where a row opens to them
  const row = (m) => {
    const inner = `<span class="who"><span class="name" style="color:${CLASSES[m.classId]?.color}">${esc(m.name)}</span></span>
      <span class="sheet-row__value">${list.value(m)}</span>`;
    return list.items
      ? `<li><button class="sheet-row sheet-row--button" type="button" aria-expanded="false" data-slug="${esc(m.slug)}">${inner}${tabler('chevron', 'sheet-row__chevron')}</button></li>`
      : `<li class="sheet-row">${inner}</li>`;
  };
  sheetList = list;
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

function officerSheetInit() {
  const sheet = $('#officer-sheet');
  sheet.querySelector('[data-sheet-info]').innerHTML = tabler('info', 'sheet__close-icon');
  infoPopover(sheet.querySelector('[data-sheet-info]'), $('#sheet-info'), (pop) => { pop.textContent = sheetList.desc(); }, { align: 'end' });
  $('#officer-summary').addEventListener('click', (e) => {
    const opener = e.target.closest('[data-list]');
    if (opener) openOfficerSheet(opener.dataset.list);
  });
  sheetInit(sheet, (e) => {
    const row = e.target.closest('.sheet-row--button');
    if (row) toggleSheetRow(row);
  });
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
  // It opens on the raid the menu shows, when they have parses there
  const shown = Math.max(0, tiers.findIndex((t) => t.raid.id === shownRaid().id));
  const chips = $('#tier-chips');
  chips.parentElement.hidden = tiers.length < 2;
  chips.innerHTML = tiers.map((t, i) => {
    const avg = t.parses?.avg != null ? t.parses.avg.toFixed(1) : '–';
    return `
    <button class="chip" type="button" data-tier="${i}" aria-pressed="${i === shown}" aria-label="${esc(t.raid.name)}: ${t.parses?.avg != null ? avg : 'ingen parses'}" title="${esc(t.raid.name)}">
      <span class="chip__icon" style="background-image:url('${RAID_ICON_URL(t.raid)}')"></span>${avg}
    </button>`;
  }).join('');
  chips.scrollLeft = 0;
  // Their character page, as Warcraft Logs addresses it: region, server (the realm, or for
  // WoW Forever the ruleset: theirs if it isn't the first, m.wclServer; scripts/parses.mjs)
  // and the name in lower case
  const logs = $('#parse-logs');
  const server = m.wclServer || [config.warcraftlogsServer || config.realm].flat()[0];
  logs.hidden = !config.warcraftlogs || !server;
  logs.href = `${config.warcraftlogs}/character/${config.region}/${encodeURIComponent(server)}/${encodeURIComponent(m.name.toLowerCase())}`;
  logs.title = `Åpne ${m.name} i Warcraft Logs`;
  drawParseTier(tiers[shown]);
  showSheet(sheet);
  // The row was hidden or empty until now, so its edge fades are measured once it's shown
  refreshTierChips();
}

// One tier's summary and boss rows in the open sheet (parses null: dashes all through). A
// boss they killed but died early in every time (void) says "Teller ikke" instead of a
// dash; the header's info button says why
function drawParseTier({ raid, parses }) {
  const rows = raid.bosses.map((b, i) => {
    const v = parses?.best[i];
    const voided = v == null && parses?.void?.[i];
    return `<li class="sheet-row${v == null ? ' is-none' : ''}">
      <span class="sheet-row__boss"><span class="boss-icon" style="background-image:url('${BOSS_ICON_URL(b)}')"></span><span class="sheet-row__name">${esc(b.name)}</span></span>
      <span class="sheet-row__value${v == null ? '' : ` ${parseClass(v)}`}${voided ? ' sheet-row__value--note' : ''}">${voided ? 'Teller ikke' : v ?? '–'}</span>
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
  return (data.events || []).filter((e) => team.has(e.slug)).map((e) => ({ ...e, m: team.get(e.slug), ms: Date.parse(e.at), reachedMs: Date.parse(e.reached ?? e.at) }));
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

// How long ago, as a notification says it: "nå", "30 min", "1 time", "2 timer", "1 dag",
// "6 dager", "1 uke", "4 uker"
function ago(ms) {
  const min = Math.floor((Date.now() - ms) / 6e4);
  const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  if (min < 1) return 'nå';
  if (min < 60) return `${min} min`;
  if (min < 1440) return n(Math.floor(min / 60), 'time', 'timer');
  if (min < 7 * 1440) return n(Math.floor(min / 1440), 'dag', 'dager');
  return n(Math.floor(min / (7 * 1440)), 'uke', 'uker');
}

// What happened, after the name in its class colour; the number a step heavier, a parse in its
// colour and a level in the level badge's yellow. Pill and sheet alike; neither names the raid:
// the boss says enough
const NEWS_VERBS = { max: 'dinget', first: 'dinget', avg: 'har', boss: 'parset' };
function newsLine(e) {
  const name = `<span class="name" style="color:${CLASSES[e.m.classId]?.color}">${esc(e.m.name)}</span>`;
  const verb = `${NEWS_VERBS[e.type]} `;
  if (e.type === 'max') return `${name} ${verb}<span class="news-num news-num--level">${maxLevel()}</span>${e.first ? ' først' : ''}`;
  if (e.type === 'first') return `${name} ${verb}<span class="news-num news-num--level">${e.level}</span> først`;
  if (e.type === 'avg') return `${name} ${verb}<span class="news-num ${parseClass(e.value)}">${e.value.toFixed(1)}</span> i snitt`;
  return `${name} ${verb}<span class="news-num ${parseClass(e.value)}">${e.value}</span> på ${esc(e.bossName)}`;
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
  // A timeline: a line down the left with a grey dot per event, the
  // sentence, and how long ago under it; a dot on the right on what's new since the sheet was
  // last opened. The exact time is on hover
  const seen = seenUntil();
  const row = (e) => {
    const at = new Date(e.ms).toLocaleString('nb-NO', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return `<li class="news-item">
      <span class="news-item__rail" aria-hidden="true"></span>
      <span class="news-item__text">
        <span class="news-item__line">${e.ms > seen ? '<span class="sr-only">Ny: </span>' : ''}${newsLine(e)}</span>
        <span class="news-item__ago" title="${esc(at)}">${ago(e.ms)}</span>
      </span>
      ${e.ms > seen ? '<span class="news-item__dot" aria-hidden="true"></span>' : ''}
    </li>`;
  };
  $('#news-sheet .news-feed').innerHTML = `<ul class="news-list">${items.map(row).join('')}</ul>`;
  // Seen: the stack goes until something newer comes
  try { localStorage.setItem(NEWS_SEEN, String(items[0].ms)); } catch { /* storage blocked */ }
  drawNews();
  showSheet($('#news-sheet'));
}

function newsInit() {
  $('#news-btn').addEventListener('click', openNews);
  // A list to read: the events don't open anything
  sheetInit($('#news-sheet'));
}

// ── Talents ────────────────────────────────────────────────────────────────
// A talent card under the gear opens its group's trees: the class's three side by side, as
// the game shows them, each talent where it sits (site/talent-trees.json, from the game's own
// tables, see scripts/talent-trees.mjs), lit with its rank when taken, grey when not, and an
// arrow from a talent another needs, over the tree's art (Wowhead's, by the game's tree ID).
// Hovering a talent (a tap on phones) shows what it does, as the gear's tooltips do. With dual
// spec a chip per group switches between them.
// The layout file is loaded the first time, as only some open it
let talentTrees = null;
let talentTreesLoad = null;
const loadTalentTrees = () => (talentTreesLoad ||= fetch('talent-trees.json')
  .then((r) => r.json())
  .then((d) => (talentTrees = d.trees))
  .catch(() => (talentTreesLoad = null)));
let talentMember = null;

// One tree, in the game's grid (4 columns, rows down): the talents placed in it and the arrows
// between them. Cells are 40 with 12 between; the arrows run in those 12
const TALENT_CELL = 40;
const TALENT_GAP = 12;
const TALENT_ART = (tree) => `https://wow.zamimg.com/images/wow/talents/backgrounds/classic/${tree.id}.jpg`;
function drawTalentTree(tree, taken, icon) {
  const step = TALENT_CELL + TALENT_GAP;
  const byId = new Map(tree.talents.map((t) => [t.id, t]));
  const rank = (t) => taken[t.id] || 0;
  const points = tree.talents.reduce((n, t) => n + rank(t), 0);
  const rows = Math.max(...tree.talents.map((t) => t.row)) + 1;
  // An arrow from the talent needed to the one needing it: down a column, or along a row
  const arrows = tree.talents.filter((t) => byId.has(t.needs)).map((t) => {
    const from = byId.get(t.needs);
    const lit = rank(t) > 0 ? ' is-taken' : '';
    if (from.col === t.col) {
      const top = from.row * step + TALENT_CELL;
      return `<span class="talent-arrow talent-arrow--down${lit}" style="left:${t.col * step + TALENT_CELL / 2 - 1}px;top:${top}px;height:${t.row * step - top}px"></span>`;
    }
    const right = t.col > from.col;
    const start = right ? from.col * step + TALENT_CELL : t.col * step + TALENT_CELL;
    const end = right ? t.col * step : from.col * step;
    return `<span class="talent-arrow talent-arrow--${right ? 'right' : 'left'}${lit}" style="top:${t.row * step + TALENT_CELL / 2 - 1}px;left:${start}px;width:${end - start}px"></span>`;
  }).join('');
  const cells = tree.talents.map((t) => {
    const r = rank(t);
    const max = t.text.length;
    const state = r === 0 ? '' : r === max ? ' is-max' : ' is-partial';
    return `<span class="talent${state}" data-talent="${t.id}" style="left:${t.col * step}px;top:${t.row * step}px">
      <span class="talent__icon" style="background-image:${ICON_BG(t.icon)}"></span>
      ${r ? `<span class="talent__rank">${r}/${max}</span>` : ''}
    </span>`;
  }).join('');
  return `<section class="talent-tree" aria-label="${esc(tree.name)}: ${points}" style="--art:url('${TALENT_ART(tree)}')">
    <header class="talent-tree__head${points ? '' : ' is-empty'}">
      <span class="talent-tree__icon" style="background-image:${ICON_BG(icon)}"></span>
      <span class="talent-tree__name">${esc(tree.name)}</span>
      <span class="talent-tree__points">${points}</span>
    </header>
    <div class="talent-grid" style="width:${4 * step - TALENT_GAP}px;height:${rows * step - TALENT_GAP}px">${arrows}${cells}</div>
  </section>`;
}

// The group shown: its talents by ID with their ranks, for the tooltips
let talentShown = { byId: new Map(), taken: {} };
function drawTalentGroup(m, group) {
  const icons = new Map((TALENT_TREES[m.classId] || []).map(([name, icon]) => [name, icon]));
  talentShown = { byId: new Map((talentTrees[m.classId] || []).flatMap((tree) => tree.talents.map((t) => [String(t.id), t]))), taken: group.taken || {} };
  $('#talent-sheet .talent-trees').innerHTML = (talentTrees[m.classId] || [])
    .map((tree) => drawTalentTree(tree, group.taken || {}, icons.get(tree.name) || classIcon(m.classId))).join('');
}

async function openTalents(slug, index = 0) {
  const m = data.members.find((x) => x.slug === slug);
  const groups = m?.talents || [];
  if (!groups[index]) return;
  if (!(await loadTalentTrees())) return;
  talentMember = m;
  const sheet = $('#talent-sheet');
  sheet.querySelector('.sheet__title').innerHTML = `<span style="color:${CLASSES[m.classId]?.color}">${esc(m.name)}</span>`;
  // A chip per group with dual spec, in the cards' order: the spec's icon and its split (two of
  // a spec tell apart by it), named in full for screen readers and on hover; the one opened pressed
  const chips = $('#talent-chips');
  chips.parentElement.hidden = groups.length < 2;
  const trees = TALENT_TREES[m.classId] || [];
  chips.innerHTML = talentGroups(m).map(({ g, i }) => {
    const points = talentSplit(m, g);
    const label = `${g.name.replace(' Combat', '')}: ${trees.map(([tree], j) => `${tree} ${points[j]}`).join(', ')}`;
    return `<button class="chip" type="button" data-group="${i}" aria-pressed="${i === index}" aria-label="${esc(label)}" title="${esc(label)}">
      <span class="chip__icon" style="background-image:${ICON_BG(specIcon(m.classId, g.name))}"></span><span class="chip__split">${points.join('/')}</span>
    </button>`;
  }).join('');
  drawTalentGroup(m, groups[index]);
  showSheet(sheet);
}

// The open view's enchant icons: pointing at one (or tabbing to it) shows the enchant
// WoWSims' list has for the slot, as the gear's tooltips show (itemTips: under it, gone on
// leaving or scrolling), with what it gives under the name, as the gear's enchant line
function enchantTipInit() {
  itemTips({
    root: $('#roster'),
    pop: $('#enchant-pop'),
    target: (e) => e.target.closest?.('.detail .ench__hint'),
    content: async (hint) => {
      const { enchantPick: name = '', enchantGives: gives } = hint.dataset;
      return { quality: 'COMMON', name, html: gives ? `<div class="enchant-pop__gives">${esc(gives)}</div>` : '' };
    },
    // Under the icon, centred on it (over it when there's no room below), as small tooltips sit
    side: () => 'center',
  });
}

function talentsInit() {
  const sheet = $('#talent-sheet');
  // Blizzard keeps the talents a character logged out with: said behind the info button
  const info = sheet.querySelector('[data-sheet-info]');
  info.innerHTML = tabler('info', 'sheet__close-icon');
  infoPopover(info, $('#talent-info'), (pop) => { pop.textContent = `Talentene slik de var sist ${talentMember?.name || 'spilleren'} logget ut.`; }, { align: 'end' });
  // A talent's tooltip, in the gear's panel: its name and rank ("Rank 2/5"), what the rank
  // taken does (the first's, if none), and the next rank's while there is one, in the game's
  // talent yellow (the game's own words: Rank, Next rank)
  itemTips({
    root: sheet,
    pop: $('#talent-pop'),
    target: (e) => e.target.closest?.('.talent'),
    content: async (cell) => {
      const t = talentShown.byId.get(cell.dataset.talent);
      const r = talentShown.taken[t.id] || 0;
      const text = (s) => `<div class="q talent-tip__text">${esc(s)}</div>`;
      const next = r > 0 && r < t.text.length ? `<div class="talent-tip__next">Next rank:</div>${text(t.text[r])}` : '';
      return { quality: 'COMMON', name: t.name, tag: `Rank ${r}/${t.text.length}`, html: text(t.text[Math.max(0, r - 1)]) + next };
    },
    side: () => 'right',
    tap: true,
  });
  $('#talent-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip || !talentMember) return;
    $('#talent-chips').querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
    drawTalentGroup(talentMember, talentMember.talents[chip.dataset.group]);
  });
  sheetInit(sheet);
}

// ── BiS list ───────────────────────────────────────────────────────────────
// The list a raider's BiS % is against, slot by slot, from the button under their picture: the
// same rules and config as the fetch scores with (loot-rules.mjs lootTable, pageConfig), with
// the Loot Council's own changes (m.council), so the two pages have the same BiS. Read from data/loot.json, loaded the first time as only some open it
let lootLoad = null;
const loadLoot = () => (lootLoad ||= fetch('data/loot.json', { cache: 'no-cache' })
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
  .catch(() => (lootLoad = null)));
// WoWSims' item qualities by number, as the roster's names (the q-/t- colour classes)
const QUALITIES = ['POOR', 'COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY'];
let bisShown = { member: null, from: '', manual: [] };

async function openBisSheet(slug) {
  const loot = await loadLoot();
  const m = data.members.find((x) => x.slug === slug);
  // Not loaded, or another dialog opened while it was
  if (!loot || !m || document.querySelector('dialog[open]')) return;
  const cfg = pageConfig({ ...rulesConfig(), faction: data.guild?.faction });
  const phase = actingPhase(loot, cfg);
  const { rows: [row], raid } = lootTable({ loot, members: [m], ...fromCouncil([m], phase), phase, config: cfg });
  const sheet = $('#bis-sheet');
  sheet.querySelector('.sheet__title').innerHTML = `<span style="color:${CLASSES[m.classId]?.color}">${esc(m.name)}</span>`;
  const set = row?.set;
  // The slots that aren't the list's own: ours (set.manual) and the officers' on the Loot Council
  const manual = [...new Set([...(set?.manual || []), ...Object.keys(m.council?.picks || {}).map(Number)])].sort((a, b) => a - b)
    .map((slot) => REAL_SLOTS[slot][1].replace(/ \d$/, ''));
  bisShown = { member: m, manual: [...new Set(manual)], from: set?.source === 'wowhead' ? set.site || 'Wowhead' : 'WoWSims' };
  sheet.querySelector('[data-sheet-info]').hidden = !set;
  // The list in the game's slot order. An item that can't be got yet (hidden) is on it too, and
  // says why; a slot the list leaves empty (the off hand by a two-hander) isn't
  const items = (row?.cells || []).map((c) => ({ ...c, id: c.item || c.hidden?.item })).filter((c) => loot.items[c.id]);
  const rows = items.map((c) => {
    const it = loot.items[c.id];
    const quality = QUALITIES[Math.min(it.quality ?? 1, 5)];
    // "Ring 1" is just a ring: which of the two it's in says nothing
    const slot = REAL_SLOTS[c.slot][1].replace(/ \d$/, '');
    const from = c.item ? sourceText(loot, it, { faction: cfg.faction, raid, withToken: false })
      : c.hidden.why === 'faction' ? `Bare for ${it.faction === 1 ? 'Alliance' : 'Horde'}` : 'Ikke ute ennå';
    return `<li class="sheet-row bis-row">
      <span class="icon q-${quality}" tabindex="0" role="img" aria-label="${esc(it.name)}" data-item="${c.id}"${it.icon ? ` style="background-image:${ICON_BG(it.icon)}"` : ''}></span>
      <span class="bis-row__text"><span class="bis-row__name t-${quality}" aria-hidden="true">${esc(it.name)}</span><span class="bis-row__meta">${esc([slot, from].filter(Boolean).join(' · '))}</span></span>
      ${c.has ? `<span class="sr-only">Har den</span>${tabler('check', 'bis-row__check')}` : ''}
    </li>`;
  }).join('');
  const spec = raidSpec(m, config).replace(' Combat', '');
  const count = row && bisCount(row);
  sheet.querySelector('.bis-sheet').innerHTML = items.length
    ? `<div class="parse-sheet__sum">
      <span class="parses__tier">${esc(spec)}</span>
      <span class="parses__avg"><span class="sr-only">Har </span>${count.have}/${count.of}</span>
    </div>
    <ul class="sheet-list">${rows}</ul>`
    : `<ul class="sheet-list"><li class="sheet-empty">Ingen BiS-liste for ${esc(spec)} ennå.</li></ul>`;
  showSheet(sheet);
}

// " Wrist er byttet manuelt til noe vi mener er bedre." (user, 2026-12-23)
const manualNote = (slots) => (slots.length
  ? ` ${new Intl.ListFormat('nb', { type: 'conjunction' }).format(slots)} er byttet manuelt til noe vi mener er bedre.` : '');

function bisInit() {
  const sheet = $('#bis-sheet');
  const info = sheet.querySelector('[data-sheet-info]');
  info.innerHTML = tabler('info', 'sheet__close-icon');
  // Which site's list, what the checks are, and saved gear that's getting old
  infoPopover(info, $('#bis-info'), (pop) => { pop.textContent = `BiS-listen er fra ${bisShown.from}.${manualNote(bisShown.manual)}${bisShown.member?.scorePreRaid ? ' Det er pre-raid-listen, siden det ikke finnes en raidliste for specen ennå.' : ''} Haken viser det ${bisShown.member?.name || 'spilleren'} har.${raidGearNote(bisShown.member)}`; }, { align: 'end' });
  // Each item's tooltip, as the gear's: to the left of its icon, over the page. The set's pieces
  // are marked by what they wear
  const tooltip = (icon) => {
    const quality = iconQuality(icon);
    const worn = new Set((bisShown.member?.gear || []).map((g) => String(g.id)));
    return itemTooltip(icon.dataset.item, '', config.wowhead).then(
      (t) => ({ quality, ...tooltipBody(t.tooltip, worn) }),
      () => ({ quality, html: '<p class="item-tip__error">Fikk ikke hentet detaljene.</p>' }),
    );
  };
  itemTips({
    root: sheet,
    pop: $('#item-pop'),
    target: (e) => e.target.closest?.('.bis-row > .icon'),
    content: (icon) => tooltip(icon).then((res) => ({ ...res, name: iconName(icon) })),
    side: () => 'left',
    // The panel is outside the modal sheet, where screen readers can't reach it
    describes: () => false,
  });
  sheetInit(sheet, (e) => {
    // Touch screens: a tap on an item shows its tooltip in a sheet, as in the open view
    const icon = touchOnly.matches && e.target.closest('.bis-row')?.querySelector('.icon');
    if (icon) openSheetFor($('#item-sheet'), icon, { quality: iconQuality(icon), name: iconName(icon), url: itemUrl(icon.dataset.item, config.wowhead), pending: tooltip(icon) });
  });
}

// ── Hall of fame ───────────────────────────────────────────────────────────
// The trophy in the corner opens it: each raid tier's best three by average parse, newest tier
// first, then the first three to max level. The fetch keeps the places (scripts/fame.mjs), so
// they stay as they were when someone leaves
const FAME_FLAG = 'fame'; // a trophy last time: index.html shows it from the first paint

// Only raids that are over (lockedAt): the current ones are still being raced for, not history (user,
// 2026-12-23)
function fameSections() {
  const fame = data?.fame;
  if (!fame) return [];
  const avg = (e) => `<span class="sheet-row__value ${parseClass(e.avg)}">${e.avg.toFixed(1)}</span>`;
  const dinged = (e) => {
    const at = new Date(e.at);
    return `<span class="sheet-row__value fame__date" title="${esc(at.toLocaleString('nb-NO', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }))}">${at.toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' })}</span>`;
  };
  return [
    ...fame.raids.filter((r) => r.lockedAt && r.top.length).map((r) => ({ title: r.name, places: r.top, value: avg })),
    ...(fame.race.length ? [{ title: `Først til ${maxLevel()}`, places: fame.race, value: dinged }] : []),
  ];
}

// The trophy shows only with a place to show
function drawFame() {
  const has = fameSections().length > 0;
  document.documentElement.classList.toggle('has-fame', has);
  try { localStorage.setItem(FAME_FLAG, has ? '1' : '0'); } catch { /* storage blocked */ }
}

function openFame() {
  const sections = fameSections();
  if (!sections.length) return;
  const row = (e, value) => `<li class="sheet-row podium--${e.place}">
      <span class="who"><span class="fame__place" aria-hidden="true">${e.place}</span><span class="sr-only">Nummer ${e.place}, </span><span class="name" style="color:${CLASSES[e.classId]?.color || 'inherit'}">${esc(e.name)}</span></span>
      ${value(e)}
    </li>`;
  $('#fame-sheet .fame').innerHTML = sections.map((s, i) => `<section>
      <h3 class="sheet-sub${i === 0 ? ' sheet-sub--top' : ''}">${esc(s.title)}</h3>
      <ul class="sheet-list">${s.places.map((e) => row(e, s.value)).join('')}</ul>
    </section>`).join('');
  showSheet($('#fame-sheet'));
}

function fameInit() {
  $('#fame-btn').addEventListener('click', openFame);
  // A list to read: the places don't open anything
  sheetInit($('#fame-sheet'));
}

function prefetchTooltips(m) {
  for (const item of m?.gear || []) itemTooltip(item.id, itemParams(item, m._stats), config.wowhead).catch(() => {});
}

// A gear icon's item name: the open view's is its label, the row's (hidden from screen
// readers, as the open view lists the gear) in data-name
const iconName = (icon) => icon.getAttribute('aria-label') || icon.dataset.name;
// A gear icon's item quality, from its q-{QUALITY} class
const iconQuality = (icon) => [...icon.classList].find((c) => c.startsWith('q-'))?.slice(2) || 'COMMON';

// A gear icon's tooltip: { quality, html }, html being the cleaned body, or a line saying
// it couldn't be fetched. Settles either way
function iconTooltip(icon) {
  const quality = iconQuality(icon);
  const m = data.members.find((x) => x.slug === icon.closest('li')?.querySelector('.row')?.dataset.slug);
  const worn = new Set((m?.gear || []).map((g) => String(g.id)));
  // The same rule as the row's red mark and the open view's "Mangler enchant"
  const item = m?.gear?.find((g) => String(g.id) === icon.dataset.item);
  const missing = !!item && lacksEnchant(m._stats, item);
  return itemTooltip(icon.dataset.item, icon.dataset.wowhead || '', config.wowhead).then(
    (t) => ({ quality, ...tooltipBody(t.tooltip, worn, missing) }),
    () => ({ quality, html: '<p class="item-tip__error">Fikk ikke hentet detaljene.</p>' }),
  );
}

async function openItemSheet(icon) {
  openSheetFor($('#item-sheet'), icon, {
    quality: iconQuality(icon), name: iconName(icon), url: itemUrl(icon.dataset.item, config.wowhead), pending: iconTooltip(icon),
  });
}

// ── Item tooltip (desktop) ─────────────────────────────────────────────────
// The open view's left column's tooltip goes to the right of its icon, the right column's to
// the left (over the item's own name, as Wowhead's did), a row's under its strip, so the next
// icon along stays in sight. Tooltips are prefetched when a character opens (toggle) or the
// mouse reaches a row's strip, so it shows at once
function itemTipInit() {
  itemTips({
    root: $('#roster'),
    pop: $('#item-pop'),
    // An item's icon in the open view, or in a closed row's strip (the mouse only: it's out of
    // the tab order)
    target: (e, mouse) => e.target.closest?.(mouse ? '.detail .slot:not(.is-empty) > .icon, .strip .icon[data-item]' : '.detail .slot:not(.is-empty) > .icon'),
    content: (icon) => iconTooltip(icon).then((res) => ({ ...res, name: iconName(icon) })),
    side: (icon) => (icon.closest('.strip') ? 'below' : icon.closest('.doll-col.right') ? 'left' : 'right'),
    // The open view's icons are what screen readers reach; a row's strip is hidden from them
    describes: (icon) => !icon.closest('.strip'),
    onMouseOver: (e) => {
      // Reaching a row's strip: its gear's tooltips, so the first one shows at once
      const strip = e.target.closest?.('.row .strip');
      if (strip) prefetchTooltips(data.members.find((m) => m.slug === strip.closest('.row').dataset.slug));
    },
  });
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
  $('#parse-logs').insertAdjacentHTML('beforeend', tabler('arrowUpRight', 'pill-button__icon'));
  // Which kills count (scripts/parses.mjs, DEATH_GRACE): said behind the info button, as
  // the talent sheet's
  const info = sheet.querySelector('[data-sheet-info]');
  info.innerHTML = tabler('info', 'sheet__close-icon');
  infoPopover(info, $('#parse-info'), (pop) => { pop.textContent = 'Beste parse per boss fra Warcraft Logs. Kills der spilleren døde 30 sekunder eller mer før bossen, teller ikke.'; }, { align: 'end' });
  sheetInit(sheet);
}

function officerInit(login) {
  const btn = $('#officer-btn');
  let current = null;
  const setMode = (payload, draw = true) => {
    current = payload;
    officer = payload?.stats || null;
    officerSeries = payload?.counts || {};
    document.body.classList.toggle('is-officer', Boolean(payload));
    // The corner button turns from lock (log in) to logout; CSS swaps the icon
    document.documentElement.classList.toggle('is-unlocked', Boolean(payload));
    btn.setAttribute('aria-label', payload ? 'Logg ut av offisersvisning' : 'Offisersvisning');
    if (!draw) return;
    renderOfficerSummary();
    render();
  };
  officerSheetInit();
  const unlock = passwordDialog($('#officer-dialog'), {
    check: decryptOfficer,
    done: (key, payload) => {
      saveLogin(key, payload);
      // The dialog hands focus back to the button, which would show its ring after Enter
      btn.blur();
      setMode(payload);
    },
  });
  // Logging out asks first
  const logout = logoutDialog($('#officer-logout'), () => setMode(null));
  btn.addEventListener('click', (e) => (officer ? logout.open(e) : unlock.open()));

  // Remembered from an earlier visit: show the last data before the first render (no
  // jump), then decrypt the current file to pick up a newer fetch
  // For refreshOnReturn: the officer file decrypted again, and a way to show it once the
  // page may redraw, or null when it hasn't changed (or the login is gone or expired: the
  // next page load handles that)
  const refresh = async () => {
    if (!current) return null;
    const remembered = await loadLogin();
    if (!(remembered?.until > Date.now())) return null;
    const payload = await decryptOfficer(remembered.key).catch(() => null);
    if (!payload || JSON.stringify(payload) === JSON.stringify(current)) return null;
    saveLogin(remembered.key, payload);
    return () => setMode(payload, false);
  };
  if (!login || !(login.until > Date.now())) {
    // Expired, or the flag outlived the stored login (site data partly cleared)
    if (login || document.documentElement.classList.contains('is-unlocked')) {
      forgetLogin();
      setMode(null);
    }
    return refresh;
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
  return refresh;
}

init();
