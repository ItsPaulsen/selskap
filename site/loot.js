// The loot council page (loot.html, at /loot): each raider's target per slot, who competes
// for what, and who should get an item that dropped. Officers only: it opens with the officer
// password, like the roster's officer mode, and reads the encrypted item history with it.
//
// The rules (targets, what someone has, competition, upgrade %) are loot-rules.mjs's; this
// draws them. Data: data/roster.json, data/loot.json (WoWSims, scripts/wowsims.mjs) and
// data/seen.enc.json (when each character first wore each item, scripts/officer.mjs).

import { $, esc, ICON_BG, tabler, menu, sheetInit, showSheet, infoPopover, dragScroll, phoneLayout } from './ui.mjs';
import { itemTooltip, tooltipBody, itemTips, itemUrl } from './item-tips.mjs';
import { decryptFile, loadLogin, saveLogin, forgetLogin, passwordDialog, logoutDialog } from './officer-login.mjs';
import { GEAR_SLOTS } from './officer-rules.mjs';
import { lootTable, specTable, wantedBy, lootLog, givenNow, targetItems, takers, raidShare, addAttendance, byNeed, isLoss, nearOption, gearWorth, standing, stillNeeds, isOwn, isRaidLoot, released, raidZones, isTwoHand, scored, actingPhase as actingPhaseOf, parseEdits, editField, slotCandidates, listSite, sourceText as itemSource, tokenText as itemTokenText } from './loot-rules.mjs';
import { authToken } from './officer-auth.mjs';
import { raidToken, tierToken, phaseLabel, PRE_RAID } from './loot-specs.mjs';
import { searchTerms, itemSearch, rowMatches, itemHits, hasWord } from './search.mjs';
import { CLASSES } from './classes.mjs';
import { bisCsv } from './lewt-export.mjs';
import { themeInit } from './themes.mjs';

// WoWSims' item qualities by number, as the roster's names (the q-/t- colour classes)
const QUALITY = ['POOR', 'COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY', 'LEGENDARY', 'LEGENDARY'];
// The grid's columns (WoWSims' slot order) and their names in the sheet
const SLOT_SHORT = ['Head', 'Neck', 'Shoulder', 'Back', 'Chest', 'Wrist', 'Hands', 'Waist', 'Legs', 'Feet', 'Ring', 'Ring', 'Trinket', 'Trinket', 'Main', 'Off', 'Ranged'];
const SLOT_NAMES = ['Head', 'Neck', 'Shoulder', 'Back', 'Chest', 'Wrist', 'Hands', 'Waist', 'Legs', 'Feet', 'Ring 1', 'Ring 2', 'Trinket 1', 'Trinket 2', 'Main hand', 'Off hand', 'Ranged'];
// What goes in a slot, for "Beste for ring" and "Søk etter ring": the name without its number
const slotKind = (slot) => SLOT_NAMES[slot].replace(/ \d$/, '').toLowerCase();
// An item's slot by its WoWSims type (and for weapons how it's held), for the item's sheet
const TYPE_SLOT = { 1: 'Head', 2: 'Neck', 3: 'Shoulder', 4: 'Back', 5: 'Chest', 6: 'Wrist', 7: 'Hands', 8: 'Waist', 9: 'Legs', 10: 'Feet', 11: 'Ring', 12: 'Trinket', 14: 'Ranged' };
const HAND_SLOT = { 1: 'Main hand', 2: 'One-hand', 3: 'Off hand', 4: 'Two-hand' };
const RELICS = new Set([4, 5, 7]); // idol, libram, totem
const itemSlot = (it) => (!it ? '' : it.type === 13 ? HAND_SLOT[it.hand] || 'Weapon' : it.type === 14 && RELICS.has(it.ranged) ? 'Relic' : TYPE_SLOT[it.type] || '');
// No label for their own (crafts, quests, dungeon drops): the sheet's Fra says where it's from
const STATUS = { obtained: 'Ferdig', competition: 'Konkurranse', open: 'Ingen konkurranse', none: 'Ingen BiS' };
const PHASE_KEY = 'loot-phase';

// byBis: the grid furthest along first (the Score heading turned on), else by armour and class
// (the default, user 2026-12-17: plate, mail, leather, cloth, as officers read loot)
// status: the chip picked under the search ('' for all, 'competition'; while raiding)
// raid: the raid menu's pick, one of raidChoices' values (the first by default, set in init; ''
// every raid, before there are any)
const state = { phase: null, search: '', status: '', byBis: false, lockoutOpen: false, raid: '' };
// Classes by armour, so those who compete for the same pieces sit together: warrior, paladin,
// hunter, shaman, rogue, druid, mage, warlock, priest; by name within a class
const CLASS_ORDER = [1, 2, 3, 7, 4, 11, 8, 9, 5];
const byClass = (a, b) => CLASS_ORDER.indexOf(a.member.classId) - CLASS_ORDER.indexOf(b.member.classId)
  || a.member.name.localeCompare(b.member.name, 'nb');
let roster = null;
let config = {};
let loot = null;
let seen = null;
let table = null;
let unlocked = false;
// Officers' edits (api/loot.mjs): { field: value }, and the token they're read and saved with.
// editable: false when there's no store to save to (the page is read-only then)
let edits = {};
let token = null;
let editable = false;

const item = (id) => loot.items[id] || null;
const quality = (it) => QUALITY[it?.quality ?? 1];
// A raider's name in their class colour, as the roster's, with no icon: the grid
// is icons enough
const nameStyle = (m) => ` style="color:${CLASSES[m.classId]?.color || 'inherit'}"`;
const iconStyle = (icon) => (icon ? ` style="background-image:${ICON_BG(esc(icon))}"` : '');
// A row by its key (data-char): the character ID, or the slug in a roster from before IDs
const rowById = (key) => table.rows.find((r) => r.key === key);
// The phase to act in: Pre-raid while the guild gears up from dungeons (no raids in
// config.json's raidZones yet), the latest once raiding starts. The others are to look at only
const actingPhase = () => actingPhaseOf(loot, rulesConfig());
const currentPhase = () => state.phase === actingPhase();
// Edits are kept by character ID: none for a row without one (until the next fetch has them),
// and none in an older phase
// Raiding: config.json's raidZones has the guild's raids. Before that (Pre-BiS) the page only
// shows: BiS follows WoWSims by itself, and no one hands out dungeon gear
const raiding = () => raidZones(loot, rulesConfig()).raiding;
const canEdit = (row) => editable && raiding() && row.member.id != null && currentPhase();
// "+1,4 %", "−0,3 %" (the want list leaves it empty where there's no number: trinkets, unknown
// items)
const percent = (v) => {
  const n = Math.round(v * 1000) / 10;
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('nb-NO', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
};
// Green for an upgrade, red for a downgrade, muted for none or no number (rounded as shown)
const upClass = (v) => {
  const n = v == null ? 0 : Math.round(v * 1000);
  return n > 0 ? ' is-up' : n < 0 ? ' is-down' : ' is-quiet';
};

// Where an item comes from, in a few words: the boss and raid, a token's raid, or the craft
// Under an item's name in a list: where it's from and its item level ("Solistrasza · Scarlet
// Enclave · ilvl 98")
// A tier piece's token last, its classes in brackets (user, 2026-12-19): "Onyxia · Onyxia's Lair
// · ilvl 70 · Token (Hunter, Mage, Druid)"
const itemMeta = (it) => [sourceText(it, false), it?.ilvl && `ilvl ${it.ilvl}`, tokenText(it)].filter(Boolean).join(' · ');
const tokenText = (it) => itemTokenText(loot, it);
// A cell's names for the search: its item's, and a tier piece's or raid quest's token's ("Corrupted Chestguard of
// the Sentinel"), so searching for the token lights every piece it buys
const tokenName = (id) => {
  const token = tierToken(loot.source.repo, item(id)) || raidToken(loot.source.repo, id);
  return token?.id ? item(token.id)?.name : null;
};
const cellNames = (c) => [item(c.item)?.name, tokenName(c.item)].filter(Boolean);
// Where an item comes from (loot-rules.mjs). withToken: a tier piece's "Token (…)" at the end (the
// sheets' Fra line); itemMeta puts it after the item level instead
const sourceText = (it, withToken = true) => itemSource(loot, it, { faction: roster?.guild?.faction, raid: table?.raid, withToken });

// ── Data ───────────────────────────────────────────────────────────────────
// The guild's raids, the menu's choices: the council's together (raidZones and lootZones: Hyjal
// Summit and Onyxia, one raid night's loot; user, 2027-01-02), then each of those left out of its
// loot ("loot": false, Barrow Deeps). [{ value, names, label }]
const raidChoices = () => {
  const zones = (config.raidZones || []).map((z) => (typeof z === 'object' ? z : { name: z }));
  const council = [...zones.filter((z) => z.loot !== false).map((z) => z.name), ...(config.lootZones || [])];
  return [council, ...zones.filter((z) => z.loot === false).map((z) => [z.name])].filter((names) => names.length)
    .map((names) => ({ value: names.join('+'), names, label: names.map(shortRaid).join(' + ') }));
};
// The menu's pick, one of raidChoices, for the grid, tokens, BiS count, search and note alike:
// the council's raids by default (user, 2027-01-02; every raid's loot was the default and a
// choice until then). '' or null: every raid's, Barrow Deeps' too, for the loot log, BiS denne
// reseten and the Master Lewt copy. The front page and the fetch keep config.json's
const raidConfig = (raid = state.raid) => {
  if (!raid) return { ...config, raidZones: (config.raidZones || []).map((z) => (typeof z === 'object' ? { ...z, loot: true } : z)) };
  const names = raidChoices().find((c) => c.value === raid)?.names || [];
  return {
    ...config,
    raidZones: (config.raidZones || []).map((z) => (typeof z === 'object' ? { ...z, loot: names.includes(z.name) } : { name: z, loot: names.includes(z) })),
    lootZones: (config.lootZones || []).filter((z) => names.includes(z)),
    listZones: config.lootZones,
  };
};
const rulesConfig = (raid = state.raid) => ({ ...raidConfig(raid), gearMinLevel: roster.gearMinLevel, faction: roster.guild?.faction });

// The item history, or null before the fetch has written one. A wrong key throws (the
// password changed), a missing file doesn't
async function loadSeen(key) {
  try {
    return await decryptFile('data/seen.enc.json', key);
  } catch (err) {
    if (err?.name === 'OperationError') throw err;
    return null;
  }
}

const buildTable = (raid = state.raid) => lootTable({ loot, members: roster.members, seen, overrides: parseEdits(edits), phase: state.phase, config: rulesConfig(raid) });
// The council's own raids picked, not one whose loot is the raider's own (Barrow Deeps)
const councilsOwn = () => state.raid === raidChoices()[0]?.value;
function rebuild() {
  table = buildTable();
  // Who was in the raids, for the council's own: the nights are of its main raid (Hyjal Summit)
  addAttendance(table, councilsOwn() ? roster.raidNights : []);
  // BiS denne reseten is every raid's, whichever the grid shows: with no Alle in the menu, Barrow
  // Deeps' would be missing from it (user, 2027-01-02)
  if (!state.raid) return;
  const all = new Map(buildTable('').rows.map((r) => [r.key, r.lockout]));
  for (const r of table.rows) r.lockout = all.get(r.key) || r.lockout;
}

// ── Officer edits ──────────────────────────────────────────────────────────
const api = (init = {}) => fetch('/api/loot', { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` }, cache: 'no-store' });

async function loadEdits() {
  try {
    const res = await api();
    editable = res.ok;
    edits = res.ok ? (await res.json()).edits : {};
  } catch {
    editable = false;
  }
}

// Saves one edit (value null removes it). The page changes at once; if the save fails it
// goes back and says so
async function save(field, value) {
  saves++;
  const before = edits[field];
  const apply = (v) => {
    if (v == null) delete edits[field];
    else edits[field] = v;
    rebuild();
    render();
  };
  apply(value);
  try {
    const res = await api({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ field, value }) });
    if (!res.ok) throw new Error(res.status);
  } catch {
    apply(before);
    toast('Fikk ikke lagret. Prøv igjen.');
  }
}

let toastTimer;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  if (!el.matches(':popover-open')) el.showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.hidePopover(), 4000);
}

const award = (key, itemId) => save(editField.obtained(rowById(key).id, itemId), { at: new Date().toISOString(), award: true });
const unmark = (key, itemId) => save(editField.obtained(rowById(key).id, itemId), null);

// ── Header bar ─────────────────────────────────────────────────────────────
function since(ms) {
  const min = Math.round((Date.now() - ms) / 6e4);
  if (min < 1) return 'nå nettopp';
  if (min < 60) return `for ${min} min siden`;
  const h = Math.round(min / 60);
  if (h < 24) return `for ${h} t siden`;
  return new Date(ms).toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' });
}

// The sites the shown lists come from (user, 2026-12-21: not WoWSims alone any more), each
// linked, WoWSims first with its date: "Fra WoWSims (20. des.), wowtbc.gg og Wowhead."
const LIST_SITES = {
  'wowtbc.gg': 'https://wowtbc.gg/warcraftforever/bis-list/',
  Wowhead: 'https://www.wowhead.com/forever/guides',
};
function listSources() {
  const sites = new Set((table?.rows || []).filter((r) => r.set).map((r) => (r.set.source === 'wowhead' ? r.set.site || 'Wowhead' : 'WoWSims')));
  const date = loot.source.date ? ` (${new Date(Date.parse(loot.source.date)).toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' })})` : '';
  const links = [
    sites.has('WoWSims') && `<a href="https://github.com/${esc(loot.source.repo)}" target="_blank" rel="noopener">WoWSims</a>${esc(date)}`,
    ...Object.entries(LIST_SITES).filter(([name]) => sites.has(name)).map(([name, url]) => `<a href="${url}" target="_blank" rel="noopener">${name}</a>`),
  ].filter(Boolean);
  const joined = links.length > 1 ? `${links.slice(0, -1).join(', ')} og ${links.at(-1)}` : links[0] || 'WoWSims';
  return `Fra ${joined}.`;
}

// Where the page's data comes from, in the BiS heading's info button
function bisInfo(pop) {
  // A date ends with its own full stop ("30. okt."), "for 3 t siden" doesn't
  const stop = (t) => (t.endsWith('.') ? t : `${t}.`);
  pop.innerHTML = `
    <dl class="info-list">
      <dt>Gear</dt>
      <dd>Oppdatert ${esc(stop(since(Date.parse(roster.updatedAt))))} Endres når spilleren logger ut.</dd>
      <dt>BiS-lister</dt>
      <dd>${listSources()}</dd>
      ${raiding() ? '' : `
      <dt>Score</dt>
      <dd>Hvor nær gearet er BiS, etter WoWSims' stat weights. Uten enchants, trinkets og settbonuser.${table?.rows.some((r) => r.weights?.standIn) ? ' Mage og warlock: Claudes egne vekter.' : ''}</dd>`}
    </dl>`;
}

// The phases the menu offers while raiding: the raid ones (pre-raid lists are no use once the
// raids are on; user, 2026-12-18)
const raidPhases = () => loot.phases.filter((p) => p !== PRE_RAID);
// The phase menu: only while raiding, and only with two raid phases or more to choose between.
// Pre-BiS shows the pre-raid lists (actingPhase) and nothing else is any use yet
function phaseMenu() {
  $('#phase-menu').hidden = !raiding() || raidPhases().length < 2;
  if ($('#phase-menu').hidden) return;
  const options = raidPhases().map((p) => ({ value: String(p), label: phaseLabel(p) })).reverse();
  menu($('#phase-menu'), {
    label: 'Phase',
    value: String(state.phase),
    compactIcon: 'stack',
    options,
    onChange: (v) => {
      state.phase = Number(v);
      try { localStorage.setItem(PHASE_KEY, v); } catch { /* storage blocked */ }
      rebuild();
      render();
    },
  });
}

// The raid menu, beside the search while raiding (user, 2026-12-21): the council's raids together
// (the default each visit, not kept), then each other raid; no Alle (user, 2027-01-02). Only with
// two choices or more. Onyxia's Lair as said aloud
const shortRaid = (name) => name.replace(/^The /, '').replace(/'s Lair$/, '');
function raidMenu() {
  const choices = raidChoices();
  $('#raid-menu').hidden = !raiding() || choices.length < 2;
  if ($('#raid-menu').hidden) return;
  menu($('#raid-menu'), {
    label: 'Raid',
    value: state.raid,
    compactIcon: 'flag',
    options: choices.map(({ value, label }) => ({ value, label })),
    onChange: (v) => {
      state.raid = v;
      rebuild();
      render();
    },
  });
}

// ── Lockout ────────────────────────────────────────────────────────────────
function renderLockout() {
  const rows = table.rows.filter((r) => r.lockout.length).sort(byClass);
  // While raiding always there, for the loot log's button; before, never
  $('#loot-lockout').hidden = !raiding();
  $('#lockout-none').hidden = rows.length > 0;
  // A pill opens the raider's sheet: what they got this lockout, with the names and tooltips.
  // The pill's icons are only a glance, so no tooltip on them (a row of pills under the mouse
  // would keep popping them up, as the grid's cells would)
  $('#lockout-list').innerHTML = rows.map((r) => `
    <li data-char="${r.key}">
      <button class="lockout" type="button" data-raider="${r.key}">
        <span class="lockout__name"${nameStyle(r.member)}>${esc(r.member.name)}</span>
        <span class="lockout__items" aria-hidden="true">${r.lockout.map((id) => `<span class="icon q-${quality(item(id))}"${iconStyle(item(id)?.icon)}></span>`).join('')}</span>
      </button>
    </li>`).join('');
  clampLockout(rows.length);
}

// Who's being left behind (standing in loot-rules.mjs; user, 2027-01-02), worst first: a pill each with
// how close their gear is to BiS (raid BiS for a healer), which opens why and what they need; only for the
// council's own raids. Gone when there's no one
function renderBehind() {
  const rows = raiding() && councilsOwn() ? [...standing(table).behind] : [];
  $('#loot-behind').hidden = !rows.length;
  $('#behind-list').innerHTML = rows.map((r) => `
    <li><button class="lockout behind" type="button" data-behind="${r.key}">
      <span class="lockout__name"${nameStyle(r.member)}>${esc(r.member.name)}</span>
      <span class="behind__why">${gearWorth(r) == null ? `${r.raidBis.have}/${r.raidBis.of}` : share(gearWorth(r))}</span>
    </button></li>`).join('');
}

// On phones the pills keep to two rows, with "Vis alle" for the rest: thirty raiders took a
// whole screen before the grid. Measured after drawing, so it only shows when there's more
function clampLockout(count) {
  const list = $('#lockout-list');
  const more = $('#lockout-more');
  list.classList.toggle('is-clamped', phoneLayout.matches && !state.lockoutOpen);
  const hidden = list.classList.contains('is-clamped') && list.scrollHeight > list.clientHeight + 1;
  more.hidden = !phoneLayout.matches || (!hidden && !state.lockoutOpen);
  more.textContent = state.lockoutOpen ? 'Vis færre' : `Vis alle (${count})`;
  more.setAttribute('aria-expanded', String(state.lockoutOpen));
}

// ── Grid ───────────────────────────────────────────────────────────────────
function renderCell(row, c, hit = false) {
  if (raiding()) return targetCell(row, c, hit);
  // What they wear in the slot, as the front page's gear strip shows it: the picture in a 1px
  // border of its quality, an empty slot a plain field square. The cell opens the slot's BiS
  // (its target, or for an officer the pick of one where WoWSims has none or it isn't out);
  // Pre-BiS, the item they wear and the slot's ranked list
  const worn = row.member.gear?.find((g) => g.slot === GEAR_SLOTS[c.slot]);
  const icon = worn ? `<span class="icon q-${worn.quality}"${iconStyle(worn.icon)}></span>` : '<span class="icon is-empty"></span>';
  const hiddenName = c.hidden && (item(c.hidden.item)?.name || 'WoWSims\' BiS');
  const bis = c.item ? `BiS ${item(c.item)?.name || `Item ${c.item}`}`
    : !c.hidden ? 'ingen BiS' : c.hidden.why === 'faction' ? `${hiddenName} er bare for ${item(c.hidden.item)?.faction === 1 ? 'Alliance' : 'Horde'}` : `${hiddenName} er ikke ute ennå`;
  const label = esc(`${SLOT_NAMES[c.slot]}: ${worn?.name || 'tom'}. ${bis}`);
  // Pre-BiS every slot opens (its sheet is what they wear); raiding, those with a BiS to see
  return c.item || canEdit(row) || !raiding()
    ? `<td class="g-cell"><button class="cell${hit ? ' is-hit' : ''}" type="button"${c.item ? ` data-item="${c.item}"` : ''} data-slot="${c.slot}" aria-label="${label}">${icon}</button></td>`
    : `<td class="g-cell"><span class="cell" aria-label="${label}">${icon}</span></td>`;
}

// Loot Council: the slot's target, framed in its status's colour (status bar); an officer's
// pick looks as any. No target: a field square, a button for an
// officer to pick one
function targetCell(row, c, hit) {
  if (!c.item) {
    return canEdit(row)
      ? `<td class="g-cell"><button class="cell cell--none" type="button" data-slot="${c.slot}" aria-label="${esc(`${SLOT_NAMES[c.slot]}: ingen BiS, velg en`)}"></button></td>`
      : '<td class="g-cell"><span class="cell cell--none" aria-label="Ingen BiS"></span></td>';
  }
  const it = item(c.item);
  const name = it?.name || `Item ${c.item}`;
  // A tier piece shows its token's picture: the drop it comes from (user, 2026-12-19)
  const token = tierToken(loot.source.repo, it);
  const icon = token?.icon || it?.icon;
  // Not from the raids (crafted, a dungeon drop, a quest): theirs to get, not the council's, so
  // an empty slot's square rather than an icon that reads as one they have (user, 2026-12-19).
  // Still a button: the sheet shows the item. An officer's pick too (user, 2026-12-21: only
  // council loot shows)
  // What they have, likewise (user, 2026-12-21): nothing left to hand out, so the same square,
  // not a dimmed icon; the BiS column counts them, the sheet still shows the item
  // Konkurranse picked: the uncontested too (user, 2026-12-21), so only the contested show
  if (c.own || c.status === 'obtained' || (state.status === 'competition' && c.status !== 'competition')) {
    return `<td class="g-cell"><button class="cell cell--none" type="button" data-item="${c.item}" data-slot="${c.slot}" aria-label="${esc(`${SLOT_NAMES[c.slot]}: ${name}, ${c.own ? 'ikke fra raid' : c.status === 'obtained' ? 'har den' : 'ingen konkurranse'}`)}"></button></td>`;
  }
  // A token tinted by its class group (token-tint-0 to 2), so who competes reads down the column
  return `<td class="g-cell"><button class="cell cell--target cell--${c.status}${hit ? ' is-hit' : ''}" type="button" data-item="${c.item}" data-slot="${c.slot}" aria-label="${esc(`${SLOT_NAMES[c.slot]}: ${name}${STATUS[c.status] ? `, ${STATUS[c.status].toLowerCase()}` : ''}`)}"><span class="icon${token ? ` token-tint-${token.group}` : ''}"${iconStyle(icon)}></span></button></td>`;
}

// ── Item search and armour filter ──────────────────────────────────────────
// The search is for items (search.mjs's item rules): as you type, the matching targets light
// up and the rest dims, and a list of items drops down, the most needed first. Picking one
// opens its sheet: who should get it. Raiders without it as a target leave the grid meanwhile
// While raiding, not the items outside the raids: their cells show no icon to light up
const targetNames = (r) => r.cells.filter((c) => !raiding() || !c.own).flatMap(cellNames);
let itemSearchCache = null;
const itemSearchNow = () => {
  if (itemSearchCache?.query !== state.search || itemSearchCache.table !== table) {
    itemSearchCache = { query: state.search, table, search: itemSearch(searchTerms(state.search), table.rows.flatMap(targetNames)) };
  }
  return itemSearchCache.search;
};
const searchMatch = (r) => rowMatches(searchTerms(state.search), itemSearchNow(), '', targetNames(r));
// In the grid: raiders whose spec WoWSims has a BiS list and stat weights for
// Loot Council: only lists for the phase shown, so a spec WoWSims has only pre-raid lists for
// (no raid BiS yet) waits until it has one, rather than competing over dungeon gear
// Without stat weights a raider is still in, with a count of BiS pieces for the %. Healers stay
// on again with Wowhead's guides (user, 2026-12-19)
const inGrid = (r) => (raiding() ? Boolean(r.set) && r.set.phase >= state.phase : scored(r));
// What the grid says when no one has the status bar's colour
const STATUS_EMPTY = {
  competition: 'Ingen konkurrerer om noe.',
};
// A cell with the picked chip's status
const inStatus = (c) => c.status === state.status;
// With a colour picked, only the raiders who have one of it
const shownRows = () => {
  // A raider waiting for a raid list shows no items, so only while nothing narrows the grid
  const rows = table.rows.filter((r) => inGrid(r) && searchMatch(r) && (!state.status || r.cells.some(inStatus))
    && (!waiting(r) || (!state.status && !state.search.trim()))).sort(gridOrder);
  return state.status === 'competition' && !state.byBis ? byRivals(rows) : rows;
};
// Konkurranse picked: rivals under each other (user, 2026-12-18). Each raider's contested items;
// the one with most first, then always the raider who shares the most of them with those
// already placed (ties: more contested items, then the armour order), so the rows wanting the
// same drops sit together and the grid's columns line up
const contested = (r) => new Set(r.cells.filter((c) => c.status === 'competition').map((c) => c.item));
function byRivals(rows) {
  const items = new Map(rows.map((r) => [r, contested(r)]));
  const left = [...rows];
  const out = [];
  const shared = new Map(rows.map((r) => [r, 0]));
  while (left.length) {
    const next = left.reduce((best, r) => (shared.get(r) > shared.get(best)
      || (shared.get(r) === shared.get(best) && items.get(r).size > items.get(best).size) ? r : best));
    out.push(next);
    left.splice(left.indexOf(next), 1);
    for (const r of left) for (const id of items.get(next)) if (items.get(r).has(id)) shared.set(r, shared.get(r) + 1);
  }
  return out;
}
// How far along a raider's gear is, 0 to 1: their gear's worth against BiS (gearShare), else
// the share of BiS pieces they have
const bisProgress = (r) => r.bis.share ?? (r.bis.of ? r.bis.have / r.bis.of : 0);
// The heading turned on: while raiding the least of their raid BiS first (who's had the least), before
// the raids the furthest along first; ties and the heading off in class order. Raiders with no
// BiS lists (WoWSims has none for some specs) last either way
const gridOrder = (a, b) => !a.bis.of - !b.bis.of
  || (state.byBis && (raiding() ? raidShare(a) - raidShare(b) || a.raidBis.have - b.raidBis.have : bisProgress(b) - bisProgress(a))) || byClass(a, b);
// The BiS column: what they wear as a % of BiS's worth ("97 %", rounded down so 100 % is only
// ever a match or better in every slot), with the pieces they have in its title; x/n where the spec has no
// weights; a dash without BiS lists
function bisCell(r) {
  if (raiding()) return raidCell(r);
  if (!r.bis.of) return '<span class="g-dash" aria-label="Ingen BiS"></span>';
  const pieces = `${r.bis.have} av ${r.bis.of} BiS-items`;
  if (r.bis.share == null) return `<span title="${pieces}"><b class="g-have">${r.bis.have}</b><span class="g-of">/${r.bis.of}</span></span>`;
  return `<span title="${pieces}" aria-label="${Math.floor(r.bis.share * 100)} % av BiS, ${pieces}"><b class="g-have">${Math.floor(r.bis.share * 100)}</b><span class="g-of">&#8239;%</span></span>`;
}
// While raiding: the raid BiS they have of their list's ("2/15", lootTable's raidBis), the
// fair-share numbers; a dash where their list has no raid items
const raidCell = (r) => (r.raidBis.of
  ? `<span aria-label="${r.raidBis.have} av ${r.raidBis.of} BiS fra raid"><b class="g-have">${r.raidBis.have}</b><span class="g-of">/${r.raidBis.of}</span></span>`
  : '<span class="g-dash" aria-label="Ingen BiS fra raid"></span>');
// Stand-in weights (mage, warlock) get no icon by the number: the Score heading's info says so
// (user, 2026-12-18)

// The chips under the search, while raiding (user, 2026-12-18: in place of the armour chips
// and the floating status bar): all and Konkurranse (contested items lit, the rest dimmed,
// rivals under each other); no Endret (user, 2026-12-21). A chip with nothing to show drops
// out, unless it's the one picked
const STATUS_CHIPS = [['', 'Alle'], ['competition', 'Konkurranse']];
function renderStatusChips() {
  const root = $('#status-chips');
  const hits = table.rows.filter((r) => inGrid(r) && searchMatch(r));
  root.hidden = !raiding() || !hits.length;
  if (root.hidden) return;
  root.innerHTML = STATUS_CHIPS.map(([value, label]) => {
    const some = !value || hits.some((r) => r.cells.some((c) => c.status === value));
    if (!some && value !== state.status) return '';
    return `<button class="chip" type="button" data-status="${value}" aria-pressed="${state.status === value}">${label}</button>`;
  }).join('');
}

function pickStatus(status) {
  state.status = status;
  renderStatusChips();
  renderGrid();
}

function setSearch(value) {
  state.search = value;
  renderStatusChips();
  renderGrid();
}

// The items the list offers for the search (every word in the name): raid loot someone still
// needs as BiS, the most needed first, then any other epic from the guild's raids (no one's BiS,
// everyone has it, or no lists yet), the highest item level first. The raiders' own items
// (isOwn: crafts, quests, dungeon and world drops; nothing for officers to hand out): not offered
const SUGGESTIONS = 8;
const SUGGEST_FROM = 2;
let raidLootCache = null;
// Every epic from the guild's raids in the item data, by ID (once per loot.json and raid list)
const raidLoot = () => {
  if (raidLootCache?.loot !== loot || raidLootCache.raid !== table.raid) {
    raidLootCache = { loot, raid: table.raid, ids: Object.keys(loot.items).map(Number).filter((id) => released(loot, id, rulesConfig()) && isRaidLoot(item(id), table.raid, raidToken(loot.source.repo, id))) };
  }
  return raidLootCache.ids;
};
function suggestions(query) {
  const words = searchTerms(query);
  const named = (id) => item(id) && words.every((w) => hasWord(item(id).name.toLowerCase(), w));
  const handOut = (id) => !isOwn(item(id), table.raid, raidToken(loot.source.repo, id));
  const needed = targetItems(table).filter((t) => t.need && named(t.item) && handOut(t.item))
    .sort((a, b) => b.need - a.need || item(a.item).name.localeCompare(item(b.item).name));
  const taken = new Set(needed.map((t) => t.item));
  const other = raidLoot().filter((id) => !taken.has(id) && named(id))
    .sort((a, b) => item(b).ilvl - item(a).ilvl || item(a).name.localeCompare(item(b).name))
    .map((id) => ({ item: id, need: 0 }));
  return [...needed, ...other].slice(0, SUGGESTIONS);
}

function renderSuggest() {
  const input = $('#grid-search');
  const list = $('#grid-suggest');
  // Only once there's something to go by (2 letters), not on focus or right after clearing
  const hits = document.activeElement === input && input.value.trim().length >= SUGGEST_FROM ? suggestions(input.value) : [];
  input.setAttribute('aria-expanded', String(hits.length > 0));
  // A list icon's tooltip goes with the list it was on, as it's redrawn or closed
  if (list.matches(':popover-open') && list.querySelector('.icon[data-item]') && $('#item-pop').matches(':popover-open')) $('#item-pop').hidePopover();
  if (!hits.length) {
    if (list.matches(':popover-open')) list.hidePopover();
    return;
  }
  // Two items of one name (versions with other stats, as AQ's Signet Ring, or of other phases):
  // each says who needs it in place of how many, which tells them apart (their item levels are
  // often the same)
  const twice = new Set(hits.filter((t) => t.need).map((t) => item(t.item).name).filter((n, i, all) => all.indexOf(n) !== i));
  // Two names and "+N", or (fitWho, when that doesn't fit) one name and "+N"
  const needers = (id) => wantedBy(table, loot, id).filter(({ cell }) => !cell.has).map(({ row }) => row.member.name);
  const who = (names, shown) => (names.length > shown ? `${names.slice(0, shown).join(', ')} +${names.length - shown}` : names.join(', '));
  list.innerHTML = hits.map((t, i) => {
    const it = item(t.item);
    return `<button class="suggest${i === 0 ? ' is-active' : ''}" type="button" role="option" tabindex="-1" data-suggest="${t.item}">
      <span class="icon q-${quality(it)}${tintClass(it)}" data-item="${t.item}"${iconStyle(it.icon)}></span>
      <span class="suggest__name t-${quality(it)}">${esc(it.name)}</span>
      ${!t.need ? ''
    : twice.has(it.name)
      ? `<span class="suggest__count suggest__who" data-short="${esc(who(needers(t.item), 1))}" title="${t.need} trenger">${esc(who(needers(t.item), 2))}<span class="sr-only">: ${t.need} trenger</span></span>`
      : `<span class="suggest__count" title="${t.need} trenger">${t.need}<span class="sr-only"> trenger</span></span>`}
    </button>`;
  }).join('');
  if (!list.matches(':popover-open')) list.showPopover();
  placeSuggest();
  // At its width now: when the two names would cut the item's name off, one and "+N"
  list.querySelectorAll('.suggest__who').forEach((el) => {
    const name = el.previousElementSibling;
    if (name.scrollWidth > name.clientWidth + 1) el.firstChild.textContent = el.dataset.short;
  });
}

// The list under the field, as wide as it (again as the page scrolls)
function placeSuggest() {
  const r = $('#grid-search').getBoundingClientRect();
  const list = $('#grid-suggest');
  list.style.left = `${Math.round(r.left)}px`;
  list.style.top = `${Math.round(r.bottom + 4)}px`;
  list.style.width = `${Math.round(r.width)}px`;
}

// Set while a closed item sheet puts the focus back in the search, so the list stays shut
let quietFocus = false;

// An item picked from the list: its name in the field (so it's what lights up) and its sheet
function pick(id) {
  const input = $('#grid-search');
  input.value = item(id)?.name || '';
  setSearch(input.value);
  input.blur();
  renderSuggest();
  openItem(id);
}

function gridSearchInit() {
  const input = $('#grid-search');
  const list = $('#grid-suggest');
  const move = (dir) => {
    const all = [...list.querySelectorAll('.suggest')];
    const i = all.findIndex((o) => o.classList.contains('is-active'));
    all.forEach((o) => o.classList.remove('is-active'));
    all[(i + dir + all.length) % all.length]?.classList.add('is-active');
  };
  input.addEventListener('input', () => {
    quietFocus = false;
    setSearch(input.value);
    renderSuggest();
  });
  // Focus opens the list, except when a closed sheet hands focus back (quietFocus): then only
  // typing does
  input.addEventListener('focus', () => {
    if (!quietFocus) renderSuggest();
  });
  input.addEventListener('blur', () => { quietFocus = false; });
  input.addEventListener('blur', () => setTimeout(renderSuggest));
  // Phones: the field goes to the top, so the list has the screen under it rather than one row
  // above the keyboard (placeSuggest keeps the list under the field as it scrolls)
  input.addEventListener('focus', () => {
    if (!phoneLayout.matches) return;
    const top = input.getBoundingClientRect().top + scrollY - 16;
    scrollTo({ top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
  addEventListener('scroll', () => $('#grid-suggest').matches(':popover-open') && placeSuggest(), { passive: true });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : -1);
    }
    if (e.key === 'Enter') {
      const active = list.querySelector('.suggest.is-active');
      if (active) pick(Number(active.dataset.suggest));
      else input.blur();
    }
    if (e.key === 'Escape') input.blur();
  });
  // pointerdown, before the field's blur closes the list
  list.addEventListener('pointerdown', (e) => {
    const option = e.target.closest('[data-suggest]');
    if (!option) return;
    e.preventDefault();
    pick(Number(option.dataset.suggest));
  });
  addEventListener('resize', () => list.matches(':popover-open') && renderSuggest());
  const controls = input.closest('.controls');
  // The search button picks what Enter would (the highlighted item, the first by default), or
  // goes to the field when there's nothing to pick yet
  controls.querySelector('[data-search-submit]').addEventListener('click', () => {
    const hits = input.value.trim().length >= SUGGEST_FROM ? suggestions(input.value) : [];
    const active = Number(list.querySelector('.suggest.is-active')?.dataset.suggest);
    if (hits.length) pick(hits.some((t) => t.item === active) ? active : hits[0].item);
    else input.focus();
  });
  controls.querySelector('[data-search-clear]').addEventListener('click', () => {
    input.value = '';
    setSearch('');
    input.focus();
    renderSuggest();
  });
  // Into the search from anywhere, as on the roster: Cmd/Ctrl+K, or / when not typing
  addEventListener('keydown', (e) => {
    if (!unlocked || document.querySelector('dialog[open]')) return;
    const typing = e.target.closest?.('input, textarea, select, [contenteditable]');
    const k = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
    const slash = e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !typing;
    if (!k && !slash) return;
    e.preventDefault();
    input.focus();
    input.select();
  });
  const chips = $('#status-chips');
  chips.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-status]');
    if (chip) pickStatus(chip.dataset.status);
  });
  // Esc shows all again, unless it's closing something (a sheet, a menu, a popover) or the
  // search field (which clears itself)
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !state.status || document.querySelector('dialog[open], :popover-open')) return;
    if (e.target.closest?.('input, textarea, select')) return;
    pickStatus('');
  });
  dragScroll(chips);
}

// The two rings and the two trinkets in the columns that line them up (user, 2026-12-19): the
// same item in the same column down the grid. Each item has a home column (pairHomes): the most
// wanted first, each one in the column its partners in the rows sharing it leave free, the
// most shared partner counting most. A row's pair is swapped where that puts more of its items
// at home. Only raid items count (crafts and the like have no home), from any of the guild's raids
// and not only the menu's pick, so nothing changes column with the raid looked at (user,
// 2027-01-02); the cells keep their slots
const PAIRS = [[10, 11], [12, 13]];
let homesCache = null;
function pairHomes() {
  if (homesCache?.table === table) return homesCache.homes;
  const homes = new Map();
  const raids = allRaids();
  const homeItem = (c) => (c.item && !isOwn(item(c.item), raids, raidToken(loot.source.repo, c.item)) ? c.item : null);
  for (const [a, b] of PAIRS) {
    const count = new Map();
    const together = new Map();
    for (const r of table.rows) {
      const x = homeItem(r.cells[a]);
      const y = homeItem(r.cells[b]);
      for (const i of [x, y]) if (i) count.set(i, (count.get(i) || 0) + 1);
      if (x && y && x !== y) {
        for (const [i, j] of [[x, y], [y, x]]) {
          if (!together.has(i)) together.set(i, new Map());
          together.get(i).set(j, (together.get(i).get(j) || 0) + 1);
        }
      }
    }
    const placed = [0, 0];
    for (const i of [...count.keys()].sort((p, q) => count.get(q) - count.get(p) || p - q)) {
      // Against each column: how often its partners already sit there
      const against = [a, b].map((col) => [...(together.get(i) || [])].reduce((sum, [j, n]) => sum + (homes.get(j) === col ? n : 0), 0));
      const col = against[0] !== against[1] ? (against[0] < against[1] ? a : b) : placed[0] <= placed[1] ? a : b;
      homes.set(i, col);
      placed[col === a ? 0 : 1]++;
    }
  }
  homesCache = { table, homes };
  return homes;
}
function lined(r) {
  const homes = pairHomes();
  const cells = [...r.cells];
  for (const [a, b] of PAIRS) {
    const atHome = (c, col) => Number(homes.get(c.item) === col);
    const now = atHome(cells[a], a) + atHome(cells[b], b);
    const swapped = atHome(cells[b], a) + atHome(cells[a], b);
    if (swapped > now) [cells[a], cells[b]] = [cells[b], cells[a]];
  }
  return cells;
}

// One raider's row: name, a cell per slot, BiS count. hits: the cells an item search lights
const gridRow = (r, hits) => `
      <tr data-char="${r.key}">
        <th class="g-name" scope="row"${r.set ? '' : ' title="Ingen BiS fra WoWSims for denne specen"'}>
          <span class="g-who"><span class="g-who__name"${nameStyle(r.member)}>${esc(r.member.name)}</span></span>
        </th>
        ${waiting(r) ? `<td class="g-wait" colspan="${SLOT_SHORT.length}">Venter på BiS-liste fra ${r.set?.source === 'wowhead' ? r.set.site || 'Wowhead' : 'WoWSims'}</td>` : lined(r).map((c) => renderCell(r, c, hits?.has(c))).join('')}
        <td class="g-num">${bisCell(r)}</td>
      </tr>`;
// While raiding, a list with no raid items is a pre-raid one WoWSims hasn't followed up yet: one
// line across the slots says so, in place of gear that isn't what the council hands out (user,
// 2026-12-19). It fills in by itself once WoWSims has a raid list for the spec
// Raid items from any of the guild's raids, not only the menu's pick: a list with none of the
// picked raid's items isn't waiting for one (it shows as empty squares there)
const allRaids = () => raidZones(loot, { ...config, raidZones: (config.raidZones || []).map((z) => (typeof z === 'object' ? { ...z, loot: true } : z)) });
const waiting = (r) => raiding() && !r.raidBis.of
  && !r.cells.some((c) => c.item && !isOwn(item(c.item), allRaids(), raidToken(loot.source.repo, c.item)));

// No BiS from WoWSims for anyone (a game it doesn't cover yet, or a repo loot-specs.mjs has no
// table for): say so over the grid, and that targets can be picked by hand
function renderNote() {
  const none = table.rows.length > 0 && !table.rows.some((r) => r.set);
  const note = $('#loot-note');
  note.hidden = !none;
  if (none) note.textContent = `WoWSims har ingen BiS-lister for denne guilden ennå.${table.rows.some(canEdit) ? ' Trykk på en rute for å velge BiS selv.' : ''}`;
}

// The grid's edge fade (dragScroll's), for after it's drawn: a search can change its width
let gridFade = () => {};

// Under the grid, as the front page's line under its list: who isn't in it. Healers are left out
// on purpose (user, 2026-12-18); anyone else only for want of a BiS list
// The tokens' tints by class group (loot-specs.mjs TIER_TOKENS classes, in order) and the classes
const TOKEN_TINTS = [['Rosa', 'Warrior, Shaman, Warlock'], ['Turkis', 'Paladin, Rogue, Priest'], ['Grønn', 'Hunter, Mage, Druid']];
// The raids whose loot the council hands out, by config.json's names ("Hyjal Summit eller
// Onyxia's Lair"): raidZones without "loot": false, and lootZones
const councilRaids = () => {
  const { raidZones = [], lootZones = [] } = raidConfig();
  const names = [...raidZones.filter((z) => z?.loot !== false).map((z) => z?.name ?? z), ...lootZones];
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} eller ${names.at(-1)}` : names[0] || 'raidene';
};
// While raiding it says first what the empty squares are, where there are any (user, 2026-12-19:
// the raids by name once Barrow Deeps' loot was left out)
function renderGridNote() {
  const note = $('#loot-meta');
  const out = table.rows.filter((r) => !inGrid(r));
  const empties = raiding() && table.rows.some((r) => inGrid(r) && !waiting(r) && r.cells.some((c) => c.own || c.status === 'obtained'));
  const missing = out.length ? 'Specs uten BiS-lister mangler' : '';
  // The tokens' tints, where the grid has a token (user, 2026-12-19): each group's colour by its classes
  const tokens = raiding() && table.rows.some((r) => inGrid(r) && !waiting(r) && r.cells.some((c) => !c.own && tierToken(loot.source.repo, item(c.item))));
  note.hidden = !empties && !missing && !tokens;
  // The legend on a line of its own (user, 2026-12-19): "Rosa: Warrior, Shaman, Warlock · Turkis: …"
  const legend = tokens ? `<span class="token-legend">${TOKEN_TINTS.map(([word, classes], i) => `<span class="token-key token-key--${i}">${word}:</span> ${classes}`).join(' · ')}</span>` : '';
  note.innerHTML = [[empties && esc(`Tomme ruter er BiS de har, eller som ikke dropper i ${councilRaids()}.`), missing && esc(`${missing}.`)].filter(Boolean).join(' '), legend].filter(Boolean).join('');
}

function renderGrid() {
  requestAnimationFrame(() => gridFade());
  renderGridNote();
  const grid = $('#loot-grid');
  if (!table.rows.length) {
    grid.innerHTML = `<tbody><tr><td class="loot-empty">Ingen raidere på level ${config.maxLevel || 60} ennå.</td></tr></tbody>`;
    return;
  }
  const rows = shownRows();
  // Words in some target's name light those up in every row, and dim the rest
  const search = itemSearchNow();
  const hitsOf = (r) => itemHits(search, r.cells.filter((c) => item(c.item)).flatMap((c) => cellNames(c).map((n) => [c, n])));
  grid.classList.toggle('is-searching', search.words.length > 0);
  if (state.status) grid.dataset.status = state.status;
  else delete grid.dataset.status;
  grid.innerHTML = `
    <colgroup><col class="col-name"><col class="col-slot" span="${SLOT_SHORT.length}"><col class="col-bis"></colgroup>
    <thead><tr>
      <th class="g-name" scope="col">Raider</th>
      ${SLOT_SHORT.map((s, i) => `<th class="g-slot" scope="col" title="${SLOT_NAMES[i]}">${s}</th>`).join('')}
      <th class="g-num" scope="col" aria-sort="${state.byBis ? (raiding() ? 'ascending' : 'descending') : 'none'}"><span class="g-num__head"><button class="g-sort${state.byBis ? ' is-on' : ''}" type="button" data-sort-bis aria-pressed="${state.byBis}" title="${state.byBis ? 'Tilbake til klasse' : raiding() ? 'Færrest først' : 'Høyest score først'}">${state.byBis ? tabler(raiding() ? 'sortAscending' : 'sortDescending', 'g-sort__icon') : ''}${raiding() ? 'BiS' : 'Score'}</button><button class="info-btn info-btn--small" type="button" aria-label="Om dataene" popovertarget="bis-info">${tabler('info', 'info-btn__icon')}</button></span></th>
    </tr></thead>
    ${rows.length ? '' : `<tbody><tr><td class="loot-empty" colspan="${SLOT_SHORT.length + 2}">${search.words.length || !state.status ? 'Ingen har et item med det navnet som BiS.' : STATUS_EMPTY[state.status]}</td></tr></tbody>`}
    <tbody>${rows.map((r) => gridRow(r, hitsOf(r))).join('')}</tbody>`;
}

// ── The sheet: a target, or an item and who should get it ──────────────────
// Clicking a cell opens it for that raider's target (its facts, changing it); picking an item in
// the search opens it for the item: everyone who needs it
let sheetAt = null; // { key, slot } for a cell, { item } for an item, { raider } for a lockout pill, { behind } for a Henger etter pill,
// { log, raid } for the loot log (raid: its chip, '' for all)

// The newest raid BiS each raider got, by row key: { item, at }. From the same raids as the BiS count
// beside it; only those with a known day
const lastGot = () => {
  const out = new Map();
  for (const { row, item: id, at } of lootLog(table, loot)) if (at && !out.has(row.key)) out.set(row.key, { item: id, at });
  return out;
};
const shortDay = (ms) => new Date(ms).toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' });
// "72 %", rounded down as the Score's
const share = (v) => `${Math.floor(v * 100)}\u202f%`;
const upgradeHtml = (v) => (v == null ? '' : `<span class="${upClass(v).trim()}">${percent(v)}</span>`);

const ARMOR_NAMES = { 1: 'Cloth', 2: 'Leather', 3: 'Mail', 4: 'Plate' };
// Not in the last raid: also why their few raid BiS don't put them first (lineBis)
const missed = (row) => (row.raids?.missedLast ? 'Ikke med sist' : '');

// Why a raider should be next, in a few words with the reason itself first (user, 2027-01-02: "skrevet den
// litt mindre, og hva er grunnen"): what the item gives them (cell), few raid BiS, low gear; then the
// rest. armor: their own type, where others after it can wear heavier
function reasons(row, team, cell = null, armor = '') {
  const { have, of } = row.raidBis;
  const gear = gearWorth(row);
  const few = have < team.have;
  const away = row.raids?.missedLast;
  const there = !row.raids ? '' : away ? `ikke med ${shortDay(away)}` : `med på ${row.raids.there === row.raids.of ? 'alle' : `${row.raids.there} av`} ${row.raids.of} raid`;
  const rest = [!few && `${have}/${of} BiS`, there].filter(Boolean).join(', ');
  return [
    cell?.upgrade > 0 && `Gir ${percent(cell.upgrade)}.`,
    few && `${have ? 'Få BiS' : 'Ingen BiS ennå'}: ${have}/${of}, vanlig er ${team.have}.`,
    gear != null && gear <= team.low && gear < team.gear && `Lavt gear: ${share(gear)}, vanlig er ${share(team.gear)}.`,
    armor && `Kan ikke bruke tyngre enn ${armor.toLowerCase()}.`,
    rest && `${rest[0].toUpperCase()}${rest.slice(1)}${rest.endsWith('.') ? '' : '.'}`,
  ].filter(Boolean).join(' ');
}

// The list's order while the sheet shows an item, so handing it out (which changes the BiS counts)
// doesn't move anyone; opening it again sorts again
let wantOrder = null; // { item, bis (which list), keys }

// Tildel (back on the page, user 2026-12-28: a token shows as had at once, not when its quest is
// done), or Angre once given: one size, so a misclick is taken back where it was made. A tier
// token is saved as the raider's own piece (cell.item), which is what their BiS list has
function awardButton(row, cell, itemId) {
  if (!canEdit(row)) return '';
  const id = `${row.key}:${cell.item || itemId}`;
  return cell.has
    ? `<button class="pill-button award-btn is-undo" type="button" data-unmark="${id}" aria-label="Angre: ta den fra ${esc(row.member.name)}">Angre</button>`
    : `<button class="pill-button award-btn" type="button" data-award="${id}" aria-label="Tildel til ${esc(row.member.name)}">Tildel</button>`;
}

// Everyone who needs the item, the most in need first (byNeed). An item no one needs as BiS
// (no lists yet, or it's no one's): everyone who could use it (takers, the biggest upgrade
// first). None for the raider's own items (isOwn): theirs to get, not ours
// to hand out
function wantedSection(itemId) {
  if (isOwn(item(itemId), table.raid, raidToken(loot.source.repo, itemId))) return '';
  // Those who still need it as BiS; with none, those it's an upgrade for (takers). Whoever was
  // given it this reset stays, last, with Angre
  const wanted = wantedBy(table, loot, itemId).filter(({ cell }) => !cell.has || givenNow(table, cell.marked));
  // Which of the two is kept while the sheet is open: giving it to the last one who needs it
  // doesn't switch the list under the officer's hand
  const kept = wantOrder?.item === itemId ? wantOrder : null;
  const bis = kept ? kept.bis : wanted.length > 0;
  const list = bis ? wanted : takers(table, loot, itemId);
  if (kept) {
    const at = (x) => { const i = kept.keys.indexOf(x.row.key); return i < 0 ? kept.keys.length : i; };
    list.sort((a, b) => at(a) - at(b));
  } else {
    if (bis) list.sort((a, b) => a.cell.has - b.cell.has || byNeed(a, b));
    wantOrder = { item: itemId, bis, keys: list.map((x) => x.row.key) };
  }
  const actions = list.some(({ row }) => canEdit(row));
  // Headed by what the number is (user, 2026-12-19): "BiS for" (the game's word, as the grid's) and
  // "God for" (Norwegian; the user's pick over "Upgrade for" and "Bedre for", 2026-12-20)
  const head = `<h3 class="sheet-sub">${bis ? 'BiS for' : 'God for'}</h3>`;
  if (!list.length) return `${head}<p class="sheet-note">Ingen trenger den.</p>`;
  // No one's BiS: one number a row, the upgrade % the list goes by (user, 2026-12-19). Someone's BiS:
  // what the council weighs (user, 2027-01-02): the raid BiS they have, how close their gear is to
  // BiS and what it gives them now; under the name whether they're being left behind, and the last
  // raid BiS they got. Healers have neither %, so a list of only them keeps the one number; a
  // trinket has no upgrade column
  const gear = bis && list.some(({ row }) => gearWorth(row) != null);
  const ups = !bis || list.some(({ cell }) => cell.upgrade != null);
  const last = bis ? lastGot() : new Map();
  const team = standing(table);
  const columns = [bis && 'BiS', gear && 'Gear', ups && 'Upgrade'].filter(Boolean);
  // Their own armour type, said in the suggestion where others after it can wear heavier
  const mixed = bis && list.some(({ cell }) => cell.ownArmor) && list.some(({ cell }) => cell.ownArmor === false);
  const armor = (cell) => (mixed && cell.ownArmor ? ARMOR_NAMES[item(cell.item)?.armor] : '');
  const under = (row, cell) => {
    const got = last.get(row.key);
    const parts = [
      bis && councilsOwn() && team.behind.has(row) && '<span class="is-behind">Henger etter</span>',
      bis && missed(row),
      got && esc(`Sist ${shortDay(got.at)} ${item(got.item)?.name || ''}`.trim()),
    ].filter(Boolean);
    // A heavier piece nearly as good (nearOption), on a line of its own
    const option = bis && nearOption(cell);
    const optionText = option && `${ARMOR_NAMES[item(option.item).armor]} ${Math.round(option.gap * 1000) ? `${percent(option.gap).slice(1)} ${option.gap > 0 ? 'svakere' : 'bedre'}` : 'like bra'}: ${item(option.item).name}`;
    return [parts.length && `<span class="want-row__under">${parts.join(' · ')}</span>`,
      optionText && `<span class="want-row__under" title="${esc(`${optionText} (${sourceText(item(option.item), false) || ''})`)}">${esc(optionText)}</span>`].filter(Boolean).join('');
  };
  // The first in line and why, where there's more than one to choose between and numbers to say it
  // with (not healers')
  const first = gear && list.length > 1 && list.find(({ cell }) => !cell.has);
  const suggestion = first && gearWorth(first.row) != null && !isLoss(first.cell)
    ? `<div class="suggestion"><p class="suggestion__who">Forslag: <span${nameStyle(first.row.member)}>${esc(first.row.member.name)}</span></p><p class="suggestion__why">${esc(reasons(first.row, team, first.cell, armor(first.cell)))}</p></div>` : '';
  return `${suggestion}${head}
    <div class="want-table" style="--numbers:${columns.length + Number(actions)}" role="table" aria-label="Hvem som vil ha det">
      ${gear ? `<div class="want-row want-row--head" role="row"><span role="columnheader"><span class="sr-only">Raider</span></span>${columns.map((c) => `<span role="columnheader">${c}</span>`).join('')}${actions ? '<span role="columnheader"><span class="sr-only">Tildel</span></span>' : ''}</div>` : ''}
      ${list.map(({ row, cell }) => `
      <div class="want-row" role="row">
        <span class="want-row__who" role="cell"><span class="want-row__name"${nameStyle(row.member)}>${esc(row.member.name)}</span>${under(row, cell)}</span>
        ${bis ? `<span role="cell">${bisCell(row)}</span>` : ''}
        ${gear ? `<span role="cell">${gearWorth(row) == null ? '' : share(gearWorth(row))}</span>` : ''}
        ${ups ? `<span role="cell">${upgradeHtml(cell.upgrade)}</span>` : ''}
        ${actions ? `<span role="cell">${awardButton(row, cell, itemId)}</span>` : ''}
      </div>`).join('')}
    </div>`;
}

// ── Changing a target ──
// The sheet's list of items for the slot: best for their spec first (the weights), narrowed by
// the search. Picking one saves it at once; WoWSims' pick is always there (badged), and
// picking it takes the change back
let editing = null; // { key (the row's), slot, query }
const PICKS = 8;
const PICKS_SEARCH = 30;

// The slot worn as a pair with another (rings, trinkets, main and off hand): one item can't be
// in both
const PAIRED = { 10: 11, 11: 10, 12: 13, 13: 12, 14: 15, 15: 14 };
const MAIN_HAND = 14;
const OFF_HAND = 15;
function pickList() {
  const row = rowById(editing.key);
  const c = row.cells[editing.slot];
  // The off hand beside a two-hander (what they wear, or for an officer the main-hand target):
  // nothing goes there
  const mainHand = item(editing.readOnly ? row.worn[MAIN_HAND] : row.cells[MAIN_HAND].item);
  if (editing.slot === OFF_HAND && isTwoHand(mainHand)) {
    return `<li class="pick-empty">Tom med en tohånder (${esc(mainHand.name)}).</li>`;
  }
  // The other slot of a pair: its WoWSims pick is WoWSims' for this slot too, so a pair shows
  // both of WoWSims' picks; what's in it is left out here (no one wears two of an item)
  const pair = row.cells[PAIRED[editing.slot]];
  // The marked item: the target, or Pre-BiS (editing.readOnly) the item they wear in the slot,
  // which stays in the list where it ranks
  const mark = editing.readOnly ? row.member.gear?.find((g) => g.slot === GEAR_SLOTS[editing.slot])?.id || 0 : c.item;
  // What's in the other slot can't be here too: Pre-BiS what they wear there (which slot a ring
  // or trinket goes in is theirs to choose, so both of WoWSims' picks show in both until one is
  // worn), for an officer that slot's target
  const pairWorn = editing.readOnly && PAIRED[editing.slot] != null ? row.worn[PAIRED[editing.slot]] || 0 : 0;
  const other = editing.readOnly ? pairWorn : pair?.item;
  const taken = other && other !== mark ? other : 0;
  const fromSims = [c.wowsims, pair?.wowsims].filter((id) => id && id !== taken);
  // WoWSims' picks first (when the search leaves them), then the rest by how good they are for
  // the spec; the current target stays in the list wherever it ranks. While searching, the
  // current target leads when it matches (only then: a result that doesn't match would read as
  // a wrong one; the sheet's title shows it anyway)
  // The main hand's 1H and 2H chips (handChips): the kinds left on
  const handsOn = (it) => !editing.hands || (isTwoHand(it) ? editing.hands.two : editing.hands.one);
  const all = slotCandidates(loot, row, editing.slot, editing.query, rulesConfig()).filter((x) => x.id !== taken && handsOn(x.item));
  const current = editing.query ? all.find((x) => x.id === mark) : null;
  const sims = [...new Set(fromSims)].map((id) => all.find((x) => x.id === id && x !== current)
    || (!editing.query && item(id) && handsOn(item(id)) ? { id, item: item(id) } : null)).filter(Boolean);
  const first = [current, ...sims].filter(Boolean);
  const rest = all.filter((x) => !first.includes(x) && !fromSims.includes(x.id));
  const shown = [...first, ...rest.slice(0, Math.max(0, (editing.query ? PICKS_SEARCH : PICKS) - first.length))];
  if (!editing.query && mark && item(mark) && handsOn(item(mark)) && !shown.some((x) => x.id === mark)) shown.push({ id: mark, item: item(mark) });
  if (!shown.length) return '<li class="pick-empty">Ingen items passer.</li>';
  // Pre-BiS (editing.readOnly): rows to look at, not buttons
  const [open, close] = editing.readOnly ? ['div class="pick is-static', 'div'] : ['button class="pick', 'button'];
  return shown.map(({ id, item: it }) => `
    <li><${open}${id === mark ? ' is-selected' : ''}"${editing.readOnly ? '' : ` type="button" data-pick="${id}" role="option" aria-selected="${id === mark}"`}>
      ${editing.readOnly
    // A row to look at: its icon opens the item on Wowhead, in a new tab (as the front page's)
    ? `<a class="icon q-${quality(it)}" href="${esc(itemUrl(id, config.wowhead))}" target="_blank" rel="noopener" data-item="${id}"${iconStyle(it.icon)} aria-label="${esc(it.name)} på Wowhead"></a>`
    : `<span class="icon q-${quality(it)}" data-item="${id}"${iconStyle(it.icon)}></span>`}
      <span class="pick__text">
        <span class="pick__title"><span class="pick__name t-${quality(it)}">${esc(it.name)}</span>${fromSims.includes(id) ? '<span class="pick__tag">WoWSims</span>' : ''}</span>
        <span class="pick__meta">${esc(itemMeta(it))}</span>
      </span>
      ${tabler('check', 'pick__check')}
    </${close}></li>`).join('');
}

// The main hand's weapon kinds, as WoWSims' checkboxes: 1H and 2H chips over the list, both on
// shows all, one off leaves those out. They start as what the raider wears (two one-handers: 1H
// only; a two-hander: 2H only; nothing: both), each time the sheet opens. Only where the list
// has both kinds
function handChips(row, c) {
  editing.hands = null;
  if (c.slot !== MAIN_HAND) return '';
  const all = slotCandidates(loot, row, MAIN_HAND, '', rulesConfig());
  if (!all.some((x) => isTwoHand(x.item)) || all.every((x) => isTwoHand(x.item))) return '';
  const worn = item(row.worn[MAIN_HAND]);
  editing.hands = worn ? { one: !isTwoHand(worn), two: isTwoHand(worn) } : { one: true, two: true };
  return `<div class="hand-chips" role="group" aria-label="Våpen" data-hand-chips>${handChipsHtml()}</div>`;
}
const handChipsHtml = () => [['one', '1H'], ['two', '2H']]
  .map(([key, label]) => `<button class="chip" type="button" data-hand="${key}" aria-pressed="${editing.hands[key]}">${label}</button>`).join('');

// head: the section's "Endre BiS" heading; none in the edit step, whose title says it
function editorHtml(row, c, head = true) {
  // Pre-BiS: the same list to look at, the slot's items best first (WoWSims' own picks, then by
  // the spec's weights), with nothing to pick
  if (!canEdit(row) && !raiding()) {
    editing = { key: row.key, slot: c.slot, query: '', readOnly: true };
    return `
    <section class="target-edit" aria-labelledby="edit-title">
      <h3 class="sheet-sub" id="edit-title"><span class="sheet-sub__head">Beste for ${esc(slotKind(c.slot))}<button class="info-btn info-btn--small" type="button" aria-label="Om listen" popovertarget="rank-info">${tabler('info', 'info-btn__icon')}</button></span></h3>
      <div class="edit-search">
        <input type="search" data-edit-search placeholder="Søk etter ${esc(slotKind(c.slot))}" aria-label="Søk etter item" autocomplete="off" spellcheck="false">
      </div>
      ${handChips(row, c)}
      <ul class="pick-list" role="list" aria-label="Items" data-pick-list>${pickList()}</ul>
    </section>`;
  }
  if (!canEdit(row)) return '';
  editing = { key: row.key, slot: c.slot, query: '' };
  return `
    <section class="target-edit"${head ? ' aria-labelledby="edit-title"' : ' aria-label="Endre BiS"'}>
      ${head ? '<h3 class="sheet-sub" id="edit-title">Endre BiS</h3>' : ''}
      <div class="edit-search">
        <input type="search" data-edit-search placeholder="Søk etter ${esc(slotKind(c.slot))}" aria-label="Søk etter item" autocomplete="off" spellcheck="false">
      </div>
      ${handChips(row, c)}
      <ul class="pick-list" role="listbox" aria-label="Items" data-pick-list>${pickList()}</ul>
    </section>`;
}

// Picking an item: it's the target from now on, or WoWSims' again (no change kept)
function pickTarget(id) {
  const row = rowById(editing.key);
  const c = row.cells[editing.slot];
  if (id === c.item) return;
  save(editField.target(state.phase, row.id, editing.slot), id === c.wowsims ? null : { item: id });
}

// A token item's tint class, as its pieces' in the grid (by the classes sharing it), so the
// sheet's and the search list's icon is the one clicked (user, 2026-12-19)
const tintClass = (it) => {
  const at = it?.token ? TOKEN_TINTS.findIndex(([, classes]) => classes === it.tokenClasses) : -1;
  return at < 0 ? '' : ` token-tint-${at}`;
};
const itemTitle = (id) => {
  const it = item(id);
  return `<span class="icon q-${quality(it)}${tintClass(it)}" data-item="${id}"${iconStyle(it?.icon)}></span><span class="t-${quality(it)}">${esc(it?.name || `Item ${id}`)}</span>`;
};
const fact = (label, value) => (value ? `<div class="fact"><dt>${label}</dt><dd>${value}</dd></div>` : '');
// Who it is, labelled by their guild rank (0 the guild master, 1 an officer, 2 a raider), the
// name in their class colour
const RANK_LABELS = { 0: 'GM', 1: 'Offiser', 2: 'Raider' };
const whoFact = (m) => fact(RANK_LABELS[m.rank] || 'Raider', `<span${nameStyle(m)}>${esc(m.name)}</span>`);
// When a changed BiS shows in the front page's BiS list (user, 2026-12-23): with the next hourly
// fetch, at 17 past (cron/hourly-fetch.js), and a minute or so for the site to update
const FETCH_MINUTE = 17;
function frontPageFact() {
  const next = new Date();
  if (next.getMinutes() >= FETCH_MINUTE) next.setHours(next.getHours() + 1);
  next.setMinutes(FETCH_MINUTE);
  return fact('Forsiden', `Oppdateres ca. kl. ${next.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' })}`);
}

// Fjern asks first (#confirm-remove, a popover at the button): it takes back an item handed out,
// maybe days ago, not a misclick just made. Every Fjern is the popover's invoker
// (popovertarget), so a click on the open one's button closes it, another's moves it there
let removing = null; // [row key, item ID]
let removeFrom = null; // the Fjern button it opened from
function confirmRemove(e, key, itemId) {
  removing = [key, itemId];
  removeFrom = e.target.closest('[data-remove]');
  $('#confirm-remove [data-confirm-text]').textContent = `${item(itemId)?.name || 'Itemet'} fjernes fra ${rowById(key).member.name}.`;
}

// Under the button, its right edge level with the button's when there's no room to the right;
// above it when there's no room below
function placeConfirm(pop) {
  const b = removeFrom.getBoundingClientRect();
  const p = pop.getBoundingClientRect();
  const { clientWidth: vw, clientHeight: vh } = document.documentElement;
  const left = b.left + p.width + 8 > vw ? b.right - p.width : b.left;
  const top = b.bottom + 4 + p.height + 8 > vh ? b.top - 4 - p.height : b.bottom + 4;
  pop.style.left = `${Math.round(Math.max(8, left))}px`;
  pop.style.top = `${Math.round(Math.max(8, top))}px`;
}

// A raider's sheet (from a BiS denne reseten pill): the BiS they got this lockout. What an
// officer gave them can be taken back (Fjern); what the fetch saw them wear, or config.json has,
// can't, there's nothing of ours to undo
function renderRaiderSheet(row, title, body) {
  // The last one taken back: their pill is gone from BiS denne reseten, so the sheet goes with it
  if (!row.lockout.length) {
    $('#cell-sheet').close();
    return;
  }
  title.innerHTML = `<span${nameStyle(row.member)}>${esc(row.member.name)}</span>`;
  const list = row.lockout.map((id) => {
    const it = item(id);
    const button = row.marked?.[id] && canEdit(row)
      ? `<button class="info-btn remove-btn" type="button" data-remove="${row.key}:${id}" popovertarget="confirm-remove" aria-label="Fjern ${esc(it?.name || '')}" title="Fjern">${tabler('trash', 'remove-btn__icon')}</button>`
      : '';
    return `
      <div class="got-row" role="row">
        <span class="got-row__item" role="cell">
          <span class="icon q-${quality(it)}" data-item="${id}"${iconStyle(it?.icon)}></span>
          <span class="pick__text"><span class="got-row__name t-${quality(it)}">${esc(it?.name || `Item ${id}`)}</span><span class="pick__meta">${esc(itemMeta(it))}</span></span>
        </span>
        <span role="cell">${button}</span>
      </div>`;
  }).join('');
  body.innerHTML = `
    <h3 class="sheet-sub sheet-sub--top">BiS denne reseten</h3>
    ${list ? `<div class="got-table" role="table" aria-label="BiS denne reseten">${list}</div>` : '<p class="sheet-note">Ingen BiS denne reseten.</p>'}`;
}

// The item as it drops: a tier piece's token, else itself
const dropOf = (id) => {
  const token = tierToken(loot.source.repo, item(id))?.id;
  return token && item(token) ? token : id;
};

// A raider's sheet from a Henger etter pill: why they're on it, then the raid BiS they still need, what
// helps most first, with their place in each one's queue. A row opens the item
function renderBehindSheet(row, title, body) {
  const team = standing(table);
  title.innerHTML = `<span${nameStyle(row.member)}>${esc(row.member.name)}</span>`;
  const needs = stillNeeds(table, loot, row);
  body.innerHTML = `
    <div class="suggestion"><p class="suggestion__who">${team.behind.has(row) ? 'Henger etter' : 'Henger ikke etter lenger'}</p><p class="suggestion__why">${esc(reasons(row, team))}</p></div>
    <h3 class="sheet-sub">Trenger fra raid</h3>
    <ul class="log-list">${needs.map(({ cell, place, of }) => {
    const it = item(cell.item);
    return `
      <li><button class="log-row need-row" type="button" data-open-item="${dropOf(cell.item)}">
        <span class="icon q-${quality(it)}" data-item="${cell.item}"${iconStyle(it?.icon)}></span>
        <span class="pick__text"><span class="got-row__name t-${quality(it)}">${esc(it?.name || `Item ${cell.item}`)}</span><span class="pick__meta">${of > 1 ? `Nr. ${place} av ${of}` : 'Ingen konkurranse'} · ${esc(sourceText(it, false) || '')}</span></span>
        <span class="need-row__up">${upgradeHtml(cell.upgrade)}</span>
      </button></li>`;
  }).join('')}</ul>`;
}

// The loot log (user, 2027-01-02): the raids' BiS given out, newest first under each day, with who
// got it. Only what's on their list, not every drop. Chips for the raid: the raid menu's
// own choice (state.raid), so the log opens on the table's raid and a chip changes both (user,
// 2027-01-02; the log had an Alle of its own until then)
function renderLootLog(title, body) {
  title.textContent = 'Loot-logg';
  const choices = raidChoices();
  const chips = choices.length < 2 ? '' : `<div class="hand-chips log-chips" role="group" aria-label="Raid">${choices
    .map(({ value, label }) => `<button class="chip" type="button" data-log-raid="${esc(value)}" aria-pressed="${state.raid === value}">${esc(label)}</button>`).join('')}</div>`;
  const days = new Map();
  // Each item's raid below its name where the choice has more than one (user, 2027-01-02: Hyjal
  // Summit and Onyxia); a raid alone says it in its chip
  const names = choices.find((c) => c.value === state.raid)?.names || [];
  const raids = (names.length > 1 ? names : []).map((name) => ({ name, zones: raidZones(loot, { raidZones: [name] }) }));
  const raidOf = (id) => raids.find((r) => isRaidLoot(item(id), r.zones, raidToken(loot.source.repo, id)));
  // Every raid's log, then the chip's
  const raid = state.raid && raidZones(loot, rulesConfig());
  const entries = lootLog(buildTable(''), loot).filter((e) => !raid || isRaidLoot(item(e.item), raid, raidToken(loot.source.repo, e.item)));
  for (const entry of entries) {
    const day = entry.at ? new Date(entry.at).toLocaleDateString('nb-NO', { weekday: 'long', day: 'numeric', month: 'long' }) : 'ukjent dato';
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(entry);
  }
  body.innerHTML = chips + (days.size ? [...days].map(([day, list], i) => `
    <section class="log-day">
      <h3 class="sheet-sub${i ? '' : ' sheet-sub--top'}">${esc(day[0].toUpperCase() + day.slice(1))}</h3>
      <ul class="log-list">${list.map(({ row, item: id }) => {
    const it = item(id);
    const from = raidOf(id);
    return `
        <li class="log-row" data-char="${row.key}">
          <span class="icon q-${quality(it)}" data-item="${id}"${iconStyle(it?.icon)}></span>
          <span class="pick__text"><span class="got-row__name t-${quality(it)}">${esc(it?.name || `Item ${id}`)}</span>${from ? `<span class="pick__meta">${esc(shortRaid(from.name))}</span>` : ''}</span>
          <span class="log-row__who"${nameStyle(row.member)}>${esc(row.member.name)}</span>
        </li>`;
  }).join('')}</ul>
    </section>`).join('') : '<p class="sheet-note">Ingen BiS delt ut ennå.</p>');
}

// The sheet's content for what sheetAt points at
function renderSheet() {
  const sheet = $('#cell-sheet');
  const title = sheet.querySelector('.sheet__title');
  const body = sheet.querySelector('.cell-detail');
  editing = null;
  const editBtn = sheet.querySelector('[data-sheet-edit]');
  editBtn.hidden = true;
  if (sheetAt.log) {
    renderLootLog(title, body);
    return;
  }
  if (sheetAt.behind) {
    renderBehindSheet(rowById(sheetAt.behind), title, body);
    return;
  }
  if (sheetAt.raider) {
    renderRaiderSheet(rowById(sheetAt.raider), title, body);
    return;
  }
  if (sheetAt.item) {
    const it = item(sheetAt.item);
    title.innerHTML = itemTitle(sheetAt.item);
    body.innerHTML = `
      <dl class="facts">${fact('Slot', itemSlot(it))}${fact('Fra', esc(sourceText(it) || ''))}</dl>
      ${wantedSection(sheetAt.item)}`;
    return;
  }
  const row = rowById(sheetAt.key);
  const c = row?.cells[sheetAt.slot];
  if (!c) return;
  // Pre-BiS: the cell is what they wear (as the grid shows it), so the sheet is too: that item
  // in the title, its facts, then the slot's ranked list (where BiS has its WoWSims tag)
  if (!raiding()) {
    const worn = row.member.gear?.find((g) => g.slot === GEAR_SLOTS[c.slot]);
    const it = worn && item(worn.id);
    // The icon opens the item on Wowhead in a new tab, as the list's and the front page's do
    title.innerHTML = worn
      ? `<a class="icon q-${worn.quality}" href="${esc(itemUrl(worn.id, config.wowhead))}" target="_blank" rel="noopener" data-item="${worn.id}"${iconStyle(worn.icon)} aria-label="${esc(worn.name)} på Wowhead"></a><span class="t-${worn.quality}">${esc(worn.name)}</span>`
      : esc(`${row.member.name} · ${SLOT_NAMES[c.slot]}`);
    body.innerHTML = `
    <dl class="facts">
      ${whoFact(row.member)}
      ${fact('Slot', worn ? SLOT_NAMES[c.slot] : `${SLOT_NAMES[c.slot]} (tom)`)}
      ${fact('Fra', esc(sourceText(it) || ''))}
      ${fact('Item level', worn?.ilvl ?? it?.ilvl ?? '')}
    </dl>${editorHtml(row, c)}`;
    return;
  }
  if (!c.item) {
    // No target: the facts as for any slot, with WoWSims' pick and why it isn't one (not out
    // yet, or the other faction's), then the list (to pick from, or Pre-BiS to look at)
    title.textContent = `${row.member.name} · ${SLOT_NAMES[c.slot]}`;
    const hidden = c.hidden && item(c.hidden.item);
    const why = c.hidden?.why === 'faction' ? `bare for ${hidden?.faction === 1 ? 'Alliance' : 'Horde'}` : 'ikke ute ennå';
    const facts = `
    <dl class="facts">
      ${whoFact(row.member)}
      ${fact('Slot', SLOT_NAMES[c.slot])}
      ${fact('WoWSims', hidden ? `<span class="t-${quality(hidden)}">${esc(hidden.name)}</span> · ${why}` : 'Ingen BiS')}
      ${canEdit(row) ? frontPageFact() : ''}
    </dl>`;
    body.innerHTML = facts + editorHtml(row, c);
    return;
  }
  // A target (user, 2026-12-19): the item as the search shows it (where it drops, everyone it's
  // BiS for), whose cell it is first in the facts (not lit in the list: the user's pick); changing it is a step of its own, behind the
  // pencil by the close button, for officers. Had or not (user, 2026-12-23): once they have their
  // BiS, officers can set the next one to chase; it goes to the front page's list too (councilBis)
  const canChange = canEdit(row);
  if (sheetAt.edit && canChange) {
    renderEditStep(row, c, title, body);
    return;
  }
  editBtn.hidden = !canChange;
  // A tier piece: its token, as the grid's icon (user, 2026-12-19): the token's name, where it
  // drops and everyone sharing it. The edit step stays the raider's own piece
  const shownId = dropOf(c.item);
  const it = item(shownId);
  title.innerHTML = itemTitle(shownId);
  // An award or mark of ours can be taken back; one from this reset has its Angre in the list
  const remove = c.has && c.marked && !givenNow(table, c.marked) && canEdit(row)
    ? `<div class="cell-actions"><button class="pill-button is-remove" type="button" data-remove="${row.key}:${c.item}" popovertarget="confirm-remove">Fjern</button></div>` : '';
  body.innerHTML = `
    <dl class="facts">${whoFact(row.member)}${fact('Slot', SLOT_NAMES[c.slot])}${fact('Fra', esc(sourceText(it) || ''))}</dl>
    ${remove}${wantedSection(shownId)}`;
}

// Changing a raider's target: back to the item, who and on what list, then the slot's items to
// pick from. A pick goes back to the item view, now for the new target
function renderEditStep(row, c, title, body) {
  title.innerHTML = `<button class="sheet-back" type="button" aria-label="Tilbake" data-sheet-back>${tabler('chevronLeft', 'sheet-back__icon')}</button><span>Endre BiS</span>`;
  // A guide's list: its site (wowtbc.gg's for feral DPS), else Wowhead's guide
  const from = c.override ? 'Offiser' : c.kept ? `Beholdt · ${listSite(row.set)} har nå ${item(c.kept)?.name}` : row.set.manual?.includes(c.slot) ? 'Byttet manuelt' : row.set.source === 'wowhead' ? (row.set.site ? `${row.set.site} · BiS-liste` : 'Wowhead · BiS-guide') : `WoWSims · ${row.set.file.replace(/[_/.-]+/g, ' ')}`;
  body.innerHTML = `
    <dl class="facts">
      ${whoFact(row.member)}
      ${fact('Slot', SLOT_NAMES[c.slot])}
      ${fact('Grunnlag', esc(from))}
      ${frontPageFact()}
    </dl>${editorHtml(row, c, false)}`;
}

function openSheet(at) {
  sheetAt = at;
  wantOrder = null;
  renderSheet();
  const sheet = $('#cell-sheet');
  if (!sheet.open) showSheet(sheet);
}
const openCell = (key, slot) => openSheet({ key, slot });
const openItem = (id) => openSheet({ item: id });
// After an edit or a phase change: the open sheet shows the new state
const refreshSheet = () => $('#cell-sheet').open && sheetAt && renderSheet();

function render() {
  renderLockout();
  renderBehind();
  renderStatusChips();
  renderNote();
  renderGrid();
  refreshSheet();
}

// ── Keeping up ─────────────────────────────────────────────────────────────
// Officers hand out loot together: each one's edits are fetched again every 30 seconds while
// the page is in view and the moment it comes back into view, so two of them don't give the
// same item away. The data files (the roster, WoWSims' lists, the item history) change with
// the hourly fetch: checked again on coming back after five minutes or more. Never redrawn
// under an open sheet or dialog (it would move what's about to be clicked): then once it closes
const POLL_EVERY = 30e3;
const RECHECK_AFTER = 5 * 60e3;
let saves = 0; // bumped by every save, so a fetch of the edits that crossed one is dropped
let redrawLater = false;
let loginKey = null;

function redraw() {
  if (document.querySelector('dialog[open]')) {
    redrawLater = true;
    return;
  }
  redrawLater = false;
  rebuild();
  render();
}

async function pollEdits() {
  if (!unlocked || !editable || document.hidden) return;
  const at = saves;
  const next = await api().then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!next?.edits || at !== saves || !unlocked) return;
  if (JSON.stringify(next.edits) === JSON.stringify(edits)) return;
  edits = next.edits;
  redraw();
}

const getJson = (path) => fetch(path, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${path}: ${r.status}`))));

async function reloadData() {
  const files = await Promise.all([getJson('data/roster.json'), getJson('data/loot.json')]).catch(() => null);
  const history = unlocked && loginKey ? await loadSeen(loginKey).catch(() => seen) : seen;
  if (!files || !unlocked) return;
  const [nextRoster, nextLoot] = files;
  if (JSON.stringify([nextRoster, nextLoot, history]) === JSON.stringify([roster, loot, seen])) return;
  [roster, loot, seen] = [nextRoster, nextLoot, history];
  // A new phase in WoWSims' lists: the menu offers it (the chosen one stays while it's there)
  if (!(raiding() ? raidPhases() : loot.phases).includes(state.phase)) state.phase = actingPhase();
  phaseMenu();
  raidMenu();
  redraw();
}

function keepUp() {
  let checkedAt = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    pollEdits();
    if (Date.now() - checkedAt < RECHECK_AFTER) return;
    checkedAt = Date.now();
    reloadData();
  });
  setInterval(pollEdits, POLL_EVERY);
  const later = () => redrawLater && redraw();
  $('#cell-sheet').addEventListener('close', later);
}

// ── Master Lewt ────────────────────────────────────────────────────────────
// Our addon, by version: a new one is its zip in site/downloads/ (and the old one removed) and
// this line. The version is in the file's name, so an old one is never served from a cache
const LEWT_VERSION = '0.1.16';

async function copyBis() {
  // Without the officers' edits it would be another list than the council's
  if (!editable) {
    toast('Fikk ikke hentet offiserenes endringer. Last siden på nytt.');
    return;
  }
  // Every raid's, whichever is picked
  const { csv, missing } = bisCsv(buildTable(null), specTable({ loot, phase: state.phase, config: rulesConfig(null) }), loot);
  if (missing.length) console.warn('BiS uten item-ID, ikke med:', missing.join(', '));
  try {
    await navigator.clipboard.writeText(csv);
  } catch {
    toast('Fikk ikke kopiert. Prøv igjen.');
    return;
  }
  toast('Kopiert');
}

function lewtInit() {
  $('#lewt-version').textContent = LEWT_VERSION;
  $('#lewt-download').href = `/downloads/MasterLewt-${LEWT_VERSION}.zip`;
  $('#lewt-copy').addEventListener('click', copyBis);
}

// ── Officer login ──────────────────────────────────────────────────────────
// on: logged in; history: the item history (null before the fetch has written one); key:
// the password's key, for the edits' token
async function setUnlocked(on, history = null, key = null) {
  unlocked = on;
  seen = history;
  loginKey = on ? key : null;
  edits = {};
  editable = false;
  if (on) {
    token = await authToken(crypto.subtle, key);
    await loadEdits();
  }
  document.documentElement.classList.toggle('is-unlocked', unlocked);
  $('#officer-btn').setAttribute('aria-label', unlocked ? 'Logg ut av offisersvisning' : 'Offisersvisning');
  $('#loot-locked').hidden = unlocked;
  $('#loot').hidden = !unlocked;
  $('#lewt').hidden = !unlocked;
  if (!unlocked) return;
  rebuild();
  render();
}

function loginInit(login) {
  const check = async (key) => ({ payload: await decryptFile('data/officer.enc.json', key), history: await loadSeen(key) });
  const unlock = passwordDialog($('#officer-dialog'), {
    check,
    done: (key, { payload, history }) => {
      // The roster's officer data too, so its officer mode is unlocked as well
      saveLogin(key, payload);
      $('#officer-btn').blur();
      setUnlocked(true, history, key);
    },
  });
  const logout = logoutDialog($('#officer-logout'), () => setUnlocked(false));
  $('#officer-btn').addEventListener('click', (e) => (unlocked ? logout.open(e) : unlock.open()));
  $('#loot-unlock').addEventListener('click', () => unlock.open());

  if (!login || !(login.until > Date.now())) {
    if (login || document.documentElement.classList.contains('is-unlocked')) forgetLogin();
    setUnlocked(false);
    return;
  }
  // Remembered: the page shows its skeleton (index.html's flag) until the history is open
  $('#loot').hidden = false;
  check(login.key)
    .then(({ payload, history }) => {
      saveLogin(login.key, payload);
      return setUnlocked(true, history, login.key);
    })
    .catch((err) => {
      // The password changed: back to locked. Offline: nothing to show without the history
      if (err?.name === 'OperationError') forgetLogin();
      setUnlocked(false);
    });
}

// ── Start ──────────────────────────────────────────────────────────────────
async function init() {
  themeInit($('#theme-menu'));
  const login = loadLogin();
  const fog = $('.fog');
  const syncFog = () => fog?.classList.toggle('is-paused', document.hidden);
  document.addEventListener('visibilitychange', syncFog);
  syncFog();
  try {
    [roster, config, loot] = await Promise.all([getJson('data/roster.json'), getJson('config.json'), getJson('data/loot.json')]);
  } catch {
    // No data/loot.json: no WoWSims repo set up (config.json's wowsims) for this game yet
    $('#loot-note').hidden = false;
    $('#loot-note').textContent = 'WoWSims har ingen BiS-lister for denne guilden ennå.';
    $('#loot-grid').innerHTML = '';
    $('#loot').hidden = false;
    return;
  }
  document.title = `${$('h1').textContent} · ${roster.guild.name}`;
  state.raid = (config.raidZones?.length && raidChoices()[0]?.value) || '';
  let saved = null;
  // Nothing saved stays null (Number(null) is 0, the pre-raid phase)
  try { saved = localStorage.getItem(PHASE_KEY); } catch { /* storage blocked */ }
  saved = saved == null ? null : Number(saved);
  // Pre-BiS shows the pre-raid lists whatever was picked before (the menu is hidden)
  state.phase = raiding() && raidPhases().includes(saved) ? saved : actingPhase();
  phaseMenu();
  raidMenu();
  gridSearchInit();
  lewtInit();
  // An old link to the item dropped view (?drop): the page has one view now
  if (location.search === '?drop') history.replaceState(null, '', location.pathname);
  infoPopover(() => document.querySelector('[popovertarget="bis-info"]'), $('#bis-info'), bisInfo);
  // The stand-in scores' info buttons share one panel: the one clicked is its button
  // The slot list's ranking, by its heading in the cell sheet (redrawn with the sheet)
  infoPopover(() => document.querySelector('[popovertarget="rank-info"]'), $('#rank-info'), (pop) => {
    pop.textContent = 'WoWSims\' valg øverst, så resten etter hvor mye statsene er verdt for speccen.';
  });
  $('#lockout-list').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-raider]');
    if (pill) openSheet({ raider: pill.dataset.raider });
  });
  $('#behind-list').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-behind]');
    if (pill) openSheet({ behind: pill.dataset.behind });
  });
  $('#log-open').addEventListener('click', () => openSheet({ log: true }));
  $('#cell-sheet').addEventListener('input', (e) => {
    if (!editing || !e.target.matches('[data-edit-search]')) return;
    editing.query = e.target.value;
    $('#cell-sheet [data-pick-list]').innerHTML = pickList();
  });
  $('#cell-sheet [data-sheet-edit]').innerHTML = tabler('pencil', 'sheet__close-icon');
  sheetInit($('#cell-sheet'), (e) => {
    const pickBtn = e.target.closest('[data-pick]');
    if (pickBtn && editing) {
      // From the edit step: back to the item view, for the new target (the save redraws it;
      // the current one picked again saves nothing, so it's drawn here)
      const step = sheetAt?.edit;
      if (step) sheetAt.edit = false;
      const same = Number(pickBtn.dataset.pick) === rowById(editing.key)?.cells[editing.slot]?.item;
      pickTarget(Number(pickBtn.dataset.pick));
      if (step && same) renderSheet();
    }
    // The pencil: the edit step; its back arrow: the item again
    if (e.target.closest('[data-sheet-edit]') && sheetAt) {
      sheetAt.edit = true;
      renderSheet();
    }
    if (e.target.closest('[data-sheet-back]') && sheetAt) {
      sheetAt.edit = false;
      renderSheet();
    }
    // The loot log's raid, and the table's with it: from the top again, the chip still focused
    // (it's drawn anew)
    const logRaid = e.target.closest('[data-log-raid]');
    if (logRaid && sheetAt?.log) {
      state.raid = logRaid.dataset.logRaid;
      raidMenu();
      rebuild();
      render();
      $('#cell-sheet .sheet__scroll').scrollTop = 0;
      $('#cell-sheet .log-chips [aria-pressed="true"]')?.focus({ preventScroll: true });
    }
    // 1H / 2H: one kind on or off; the last one on stays
    const hand = e.target.closest('[data-hand]');
    if (hand && editing?.hands) {
      const key = hand.dataset.hand;
      const next = { ...editing.hands, [key]: !editing.hands[key] };
      if (next.one || next.two) {
        editing.hands = next;
        $('#cell-sheet [data-hand-chips]').innerHTML = handChipsHtml();
        $('#cell-sheet [data-pick-list]').innerHTML = pickList();
      }
    }
    const open = e.target.closest('[data-open-item]');
    if (open) openItem(Number(open.dataset.openItem));
    const give = e.target.closest('[data-award]');
    if (give) award(...give.dataset.award.split(':'));
    const undo = e.target.closest('[data-unmark]');
    if (undo) unmark(...undo.dataset.unmark.split(':'));
    const remove = e.target.closest('[data-remove]');
    if (remove) confirmRemove(e, ...remove.dataset.remove.split(':'));
  });
  const confirm = $('#confirm-remove');
  confirm.addEventListener('toggle', (e) => {
    // A row's trash button stays lit while its question is open, as the info buttons
    removeFrom?.setAttribute('aria-expanded', String(e.newState === 'open'));
    if (e.newState !== 'open') return;
    placeConfirm(confirm);
    // From the keyboard, onto Avbryt (Enter then cancels); a click leaves focus on Fjern
    if (removeFrom.matches(':focus-visible')) confirm.querySelector('button').focus();
  });
  confirm.querySelector('[data-confirm]').addEventListener('click', () => {
    confirm.hidePopover();
    if (removing) unmark(...removing);
    removing = null;
  });
  $('#cell-sheet').addEventListener('close', () => {
    // An item's sheet from the search: back in the field with its text selected, so the next
    // drop is typed straight over it (and left alone, the search stays). Not on phones, where
    // focusing pops the keyboard up
    const fromSearch = sheetAt?.item != null && !phoneLayout.matches;
    sheetAt = null;
    editing = null;
    if (fromSearch) setTimeout(() => {
      const input = $('#grid-search');
      quietFocus = true;
      input.focus();
      input.select();
    });
  });
  // The line after the pinned names, while the grid is scrolled sideways; the right edge's fade
  // and mouse dragging as the chips have (re-measured whenever the grid is drawn)
  const scroller = $('#loot-scroll');
  scroller.addEventListener('scroll', () => scroller.classList.toggle('is-scrolled', scroller.scrollLeft > 0), { passive: true });
  // A shorter fade than the chips': over rows of icons 32 looked deep
  gridFade = dragScroll(scroller, { size: 16 });
  $('#loot-grid').addEventListener('click', (e) => {
    // The BiS heading: most BiS first, or back to class order
    if (e.target.closest('[data-sort-bis]')) {
      state.byBis = !state.byBis;
      renderGrid();
      return;
    }
    const cell = e.target.closest('button.cell[data-slot]');
    if (cell) openCell(cell.closest('tr').dataset.char, Number(cell.dataset.slot));
  });
  // An item's tooltip: the set pieces marked by what the raider wears (a grid row's, or the
  // sheet's raider)
  const tipContent = (el) => {
    const id = el.dataset.item;
    const it = item(id);
    const key = el.closest('[data-char]')?.dataset.char ?? (el.closest('#cell-sheet') && sheetAt?.key);
    const worn = new Set(Object.values(rowById(key)?.worn || {}).map(String));
    return itemTooltip(id, '', config.wowhead).then(
      (t) => ({ quality: quality(it), name: it?.name || '', ...tooltipBody(t.tooltip, worn) }),
      () => ({ quality: quality(it), name: it?.name || '', html: '<p class="item-tip__error">Fikk ikke hentet detaljene.</p>' }),
    );
  };
  // Not on the grid's cells: in that many icons it would pop up all the time, and a click shows
  // the item in the sheet (its title's icon has the tooltip)
  itemTips({
    root: $('#loot'),
    pop: $('#item-pop'),
    target: (e) => (e.target.closest?.('#grid-suggest') ? null : e.target.closest?.('[data-item]:not(.cell)')),
    content: tipContent,
    side: () => 'below',
    describes: () => false,
  });
  // The search list's icons (user, 2026-12-20), as everywhere: beside the list (right, else
  // left), so the panel covers none of the other results. The row itself only marks the row
  itemTips({
    root: $('#grid-suggest'),
    pop: $('#item-pop'),
    target: (e) => e.target.closest?.('.icon[data-item]'),
    content: tipContent,
    side: () => 'right',
    describes: () => false,
    rect: (icon) => {
      const list = $('#grid-suggest').getBoundingClientRect();
      const i = icon.getBoundingClientRect();
      return { left: list.left, right: list.right, top: i.top, bottom: i.bottom, width: list.width };
    },
  });
  // In the sheet too (the target list and the title's icon): to its left, over the page
  itemTips({
    root: $('#cell-sheet'),
    pop: $('#item-pop'),
    target: (e) => e.target.closest?.('[data-item]'),
    content: tipContent,
    side: () => 'left',
    describes: () => false,
  });
  $('#lockout-more').addEventListener('click', () => {
    state.lockoutOpen = !state.lockoutOpen;
    renderLockout();
  });
  phoneLayout.addEventListener('change', () => table && renderLockout());
  loginInit(await login);
  keepUp();
}

init();
