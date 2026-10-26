// The loot council page (loot.html, at /loot): each raider's target per slot, who competes
// for what, and who should get an item that dropped. Officers only: it opens with the officer
// password, like the roster's officer mode, and reads the encrypted item history with it.
//
// The rules (targets, what someone has, competition, upgrade %) are loot-rules.mjs's; this
// draws them. Data: data/roster.json, data/loot.json (WoWSims, scripts/wowsims.mjs) and
// data/seen.enc.json (when each character first wore each item, scripts/officer.mjs).

import { $, esc, ICON_URL, tabler, menu, sheetInit, showSheet, infoPopover, dragScroll, phoneLayout } from './ui.mjs';
import { itemTooltip, tooltipBody, itemTips } from './item-tips.mjs';
import { decryptFile, loadLogin, saveLogin, forgetLogin, passwordDialog, logoutDialog } from './officer-login.mjs';
import { lootTable, wantedBy, targetItems, takers, isCraft, isInstanceLoot, parseEdits, editField, slotCandidates } from './loot-rules.mjs';
import { authToken } from './officer-auth.mjs';
import { raidToken } from './loot-specs.mjs';
import { searchTerms, itemSearch, rowMatches, itemHits, hasWord } from './search.mjs';
import { CLASSES } from './classes.mjs';
import { themeInit } from './themes.mjs';

// WoWSims' item qualities by number, as the roster's names (the q-/t- colour classes)
const QUALITY = ['POOR', 'COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY', 'LEGENDARY', 'LEGENDARY'];
// The grid's columns (WoWSims' slot order) and their names in the sheet
const SLOT_SHORT = ['Head', 'Neck', 'Shoulder', 'Back', 'Chest', 'Wrist', 'Hands', 'Waist', 'Legs', 'Feet', 'Ring', 'Ring', 'Trinket', 'Trinket', 'Main', 'Off', 'Ranged'];
const SLOT_NAMES = ['Head', 'Neck', 'Shoulder', 'Back', 'Chest', 'Wrist', 'Hands', 'Waist', 'Legs', 'Feet', 'Ring 1', 'Ring 2', 'Trinket 1', 'Trinket 2', 'Main hand', 'Off hand', 'Ranged'];
// An item's slot by its WoWSims type (and for weapons how it's held), for the item's sheet
const TYPE_SLOT = { 1: 'Head', 2: 'Neck', 3: 'Shoulder', 4: 'Back', 5: 'Chest', 6: 'Wrist', 7: 'Hands', 8: 'Waist', 9: 'Legs', 10: 'Feet', 11: 'Ring', 12: 'Trinket', 14: 'Ranged' };
const HAND_SLOT = { 1: 'Main hand', 2: 'One-hand', 3: 'Off hand', 4: 'Two-hand' };
const RELICS = new Set([4, 5, 7]); // idol, libram, totem
const itemSlot = (it) => (!it ? '' : it.type === 13 ? HAND_SLOT[it.hand] || 'Weapon' : it.type === 14 && RELICS.has(it.ranged) ? 'Relic' : TYPE_SLOT[it.type] || '');
const STATUS = { obtained: 'Tildelt', competition: 'Konkurranse', open: 'Ingen konkurranse', craft: 'Craft/Quest', none: 'Ingen BiS' };
const PHASE_KEY = 'loot-phase';

const state = { phase: null, search: '', armor: '', status: '', byBis: false, lockoutOpen: false };
// The armour each class wears at max level: the grid's groups and filter (what raiders compete
// over), heaviest first
const ARMOR = { 1: 'Plate', 2: 'Plate', 3: 'Mail', 7: 'Mail', 4: 'Leather', 11: 'Leather', 5: 'Cloth', 8: 'Cloth', 9: 'Cloth' };
const ARMORS = ['Plate', 'Mail', 'Leather', 'Cloth'];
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
// A raider's name in their class colour (as the roster's), in place of a spec icon: the grid
// is icons enough
const nameStyle = (m) => ` style="color:${CLASSES[m.classId]?.color || 'inherit'}"`;
const iconStyle = (icon) => (icon ? ` style="background-image:url('${ICON_URL(esc(icon))}')"` : '');
// A row by its key (data-char): the character ID, or the slug in a roster from before IDs
const rowById = (key) => table.rows.find((r) => r.key === key);
// The latest phase is the one to act in; older ones are history, to look at only
const currentPhase = () => state.phase === loot.phases.at(-1);
// Edits are kept by character ID: none for a row without one (until the next fetch has them),
// and none in an older phase
const canEdit = (row) => editable && row.member.id != null && currentPhase();
// "+1,4 %", "−0,3 %" (the Tildel list leaves it empty where there's no number: trinkets, set
// pieces, unknown items)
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
const itemMeta = (it) => [sourceText(it), it?.ilvl && `ilvl ${it.ilvl}`].filter(Boolean).join(' · ');
function sourceText(it) {
  const s = it?.sources?.[0];
  if (!s) return null;
  if (s.kind === 'drop') return [loot.bosses[s.boss], loot.zones[s.zone]].filter(Boolean).join(' · ') || 'Drop';
  if (s.kind === 'vendor') return s.zone ? ['Token', loot.zones[s.zone]].filter(Boolean).join(' · ') : `Vendor${s.npc ? ` · ${s.npc}` : ''}`;
  return { crafted: 'Crafted', quest: 'Quest', rep: 'Reputation' }[s.kind];
}

// ── Data ───────────────────────────────────────────────────────────────────
const rulesConfig = () => ({ ...config, gearMinLevel: roster.gearMinLevel });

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

function rebuild() {
  table = lootTable({ loot, members: roster.members, seen, overrides: parseEdits(edits), phase: state.phase, config: rulesConfig() });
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

// Where the page's data comes from, in the info button's popover
function syncInfo(pop) {
  const day = (ms, time = true) => new Date(ms).toLocaleString('nb-NO', { weekday: time ? 'long' : undefined, day: 'numeric', month: 'short', ...(time && { hour: '2-digit', minute: '2-digit' }) });
  const repo = loot.source.repo;
  pop.innerHTML = `
    <dl class="info-list">
      <dt>Gear</dt>
      <dd>Oppdatert ${esc(since(Date.parse(roster.updatedAt)))}. Hentet hver time, og oppdateres når spilleren logger ut.</dd>
      <dt>BiS</dt>
      <dd>Fra <a href="https://github.com/${esc(repo)}" target="_blank" rel="noopener">WoWSims</a> (${esc(repo)})${loot.source.date ? `, oppdatert ${esc(day(Date.parse(loot.source.date), false))}` : ''}. Oppdateres av seg selv når WoWSims endrer noe. Endrer en offiser noe, blir det stående.</dd>
    </dl>`;
}

function phaseMenu() {
  const options = loot.phases.map((p) => ({ value: String(p), label: `Phase ${p}` })).reverse();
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

// ── Lockout ────────────────────────────────────────────────────────────────
function renderLockout() {
  const rows = table.rows.filter((r) => r.lockout.length).sort(byClass);
  // Only once someone has got something this lockout (and the item history is there)
  $('#loot-lockout').hidden = !rows.length;
  if (!rows.length) return;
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

// The lockout's info: since when it counts
function lockoutInfo(pop) {
  const at = new Date(table.reset).toLocaleDateString('nb-NO', { weekday: 'long', day: 'numeric', month: 'short' });
  // The date ends in a full stop already ("7. okt.")
  pop.textContent = `Nye raid-items siden reset ${at}`;
}

// ── Grid ───────────────────────────────────────────────────────────────────
function renderCell(row, c, hit = false) {
  if (!c.item) {
    // Officers can pick a target where WoWSims has none
    return canEdit(row)
      ? `<td class="g-cell"><button class="cell cell--none" type="button" data-slot="${c.slot}" aria-label="${esc(`${SLOT_NAMES[c.slot]}: ingen BiS, velg en`)}"></button></td>`
      : '<td class="g-cell"><span class="cell cell--none" aria-label="Ingen BiS"></span></td>';
  }
  const it = item(c.item);
  const name = it?.name || `Item ${c.item}`;
  return `<td class="g-cell"><button class="cell cell--${c.status}${c.override ? ' is-override' : ''}${hit ? ' is-hit' : ''}" type="button" data-item="${c.item}" data-slot="${c.slot}" aria-label="${esc(`${SLOT_NAMES[c.slot]}: ${name}, ${STATUS[c.status].toLowerCase()}`)}"><span class="icon"${iconStyle(it?.icon)}></span></button></td>`;
}

// ── Item search and armour filter ──────────────────────────────────────────
// The search is for items (search.mjs's item rules): as you type, the matching targets light
// up and the rest dims, and a list of items drops down, the most needed first. Picking one
// opens its sheet: who should get it. Raiders without it as a target leave the grid meanwhile
const targetNames = (r) => r.cells.map((c) => item(c.item)?.name).filter(Boolean);
let itemSearchCache = null;
const itemSearchNow = () => {
  if (itemSearchCache?.query !== state.search || itemSearchCache.table !== table) {
    itemSearchCache = { query: state.search, table, search: itemSearch(searchTerms(state.search), table.rows.flatMap(targetNames)) };
  }
  return itemSearchCache.search;
};
const searchMatch = (r) => rowMatches(searchTerms(state.search), itemSearchNow(), '', targetNames(r));
// What the grid says when no one has the picked colour
const STATUS_EMPTY = {
  obtained: 'Ingenting er tildelt ennå.',
  competition: 'Ingen konkurrerer om noe.',
  craft: 'Ingen har craft- eller quest-items som BiS.',
  override: 'Ingen BiS er endret ennå.',
};
// A cell in the status bar's colour (Endret is the officer's mark, the others a cell's status)
const inStatus = (c) => (state.status === 'override' ? Boolean(c.override) : c.status === state.status);
// With a colour picked, only the raiders who have one of it
const shownRows = () => table.rows.filter((r) => searchMatch(r) && (!state.armor || ARMOR[r.member.classId] === state.armor)
  && (!state.status || r.cells.some(inStatus))).sort(gridOrder);
// Class order, or (the BiS heading clicked) most BiS first. Raiders with no BiS lists (WoWSims
// has none for SoD's healers) last either way
const gridOrder = (a, b) => !a.bis.of - !b.bis.of || (state.byBis && b.bis.have - a.bis.have) || byClass(a, b);

// The chips: all, then each armour type the search leaves someone in (a type with none drops
// out, unless it's the one selected)
function renderArmorChips() {
  const hits = table.rows.filter(searchMatch);
  const root = $('#armor-chips');
  root.hidden = !hits.length;
  root.innerHTML = [['', 'Alle'], ...ARMORS.map((a) => [a, a])].map(([value, label]) => {
    const n = value ? hits.filter((r) => ARMOR[r.member.classId] === value).length : hits.length;
    if (value && !n && value !== state.armor) return '';
    return `<button class="chip" type="button" data-armor="${value}" aria-pressed="${state.armor === value}">${label}</button>`;
  }).join('');
}

function setSearch(value) {
  state.search = value;
  // An armour filter with nothing left for this search would leave an empty grid: back to all
  if (state.armor && !table.rows.some((r) => searchMatch(r) && ARMOR[r.member.classId] === state.armor)) state.armor = '';
  renderArmorChips();
  renderGrid();
}

// The items the list offers for the search (every word in the name): raid loot someone still
// needs as BiS, the most needed first, then any other epic from an instance (no one's BiS,
// everyone has it, or no lists yet), the highest item level first. Crafted, quest, PvP and world
// vendor items (nothing for officers to hand out): not offered
const SUGGESTIONS = 8;
const SUGGEST_FROM = 2;
let raidLootCache = null;
// Every drop from an instance in the item data, by ID (once per loot.json)
const raidLoot = () => {
  if (raidLootCache?.loot !== loot) {
    raidLootCache = { loot, ids: Object.keys(loot.items).map(Number).filter((id) => isInstanceLoot(item(id), loot.zones, raidToken(loot.source.repo, id))) };
  }
  return raidLootCache.ids;
};
function suggestions(query) {
  const words = searchTerms(query);
  const named = (id) => item(id) && words.every((w) => hasWord(item(id).name.toLowerCase(), w));
  const handOut = (id) => !isCraft(item(id), raidToken(loot.source.repo, id));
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
      <span class="icon q-${quality(it)}"${iconStyle(it.icon)}></span>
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
  const chips = $('#armor-chips');
  chips.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-armor]');
    if (!chip) return;
    state.armor = chip.dataset.armor;
    renderArmorChips();
    renderGrid();
  });
  dragScroll(chips);
}

// One raider's row: name, a cell per slot, BiS count. hits: the cells an item search lights
const gridRow = (r, hits) => `
      <tr data-char="${r.key}">
        <th class="g-name" scope="row"${r.set ? '' : ' title="Ingen BiS fra WoWSims for denne specen"'}>
          <span class="g-who"><span class="g-who__name"${nameStyle(r.member)}>${esc(r.member.name)}</span></span>
        </th>
        ${r.cells.map((c) => renderCell(r, c, hits?.has(c))).join('')}
        <td class="g-num">${r.bis.of ? `<b class="g-have">${r.bis.have}</b><span class="g-of">/${r.bis.of}</span>` : '<span class="g-dash" aria-label="Ingen BiS"></span>'}</td>
      </tr>`;

// No BiS from WoWSims for anyone (a game it doesn't cover yet, or a repo loot-specs.mjs has no
// table for): say so over the grid, and that targets can be picked by hand
function renderNote() {
  const none = table.rows.length > 0 && !table.rows.some((r) => r.set);
  const note = $('#loot-note');
  note.hidden = !none;
  if (none) note.textContent = `WoWSims har ingen BiS-lister for denne guilden ennå.${table.rows.some(canEdit) ? ' Trykk på en rute for å velge BiS selv.' : ''}`;
}

// The status bar: one colour at a time lights its cells and dims the rest (as the search does,
// and together with it), and leaves out the raiders without any; the same one again, or Esc,
// shows all
function statusBarInit() {
  const bar = $('.status-bar');
  const pick = (status) => {
    state.status = status;
    bar.querySelectorAll('[data-status]').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.status === status)));
    renderGrid();
  };
  bar.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-status]');
    if (chip) pick(state.status === chip.dataset.status ? '' : chip.dataset.status);
  });
  // Esc shows all again, unless it's closing something (a sheet, a menu, a popover) or the
  // search field (which clears itself)
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !state.status || document.querySelector('dialog[open], :popover-open')) return;
    if (e.target.closest?.('input, textarea, select')) return;
    pick('');
  });
}

// The grid's edge fade (dragScroll's), for after it's drawn: a search can change its width
let gridFade = () => {};

function renderGrid() {
  requestAnimationFrame(() => gridFade());
  const grid = $('#loot-grid');
  if (!table.rows.length) {
    grid.innerHTML = `<tbody><tr><td class="loot-empty">Ingen raidere på level ${config.maxLevel || 60} ennå.</td></tr></tbody>`;
    return;
  }
  const rows = shownRows();
  // Words in some target's name light those up in every row, and dim the rest
  const search = itemSearchNow();
  const hitsOf = (r) => itemHits(search, r.cells.filter((c) => item(c.item)).map((c) => [c, item(c.item).name]));
  grid.classList.toggle('is-searching', search.words.length > 0);
  if (state.status) grid.dataset.status = state.status;
  else delete grid.dataset.status;
  grid.innerHTML = `
    <colgroup><col class="col-name"><col class="col-slot" span="${SLOT_SHORT.length}"><col class="col-bis"></colgroup>
    <thead><tr>
      <th class="g-name" scope="col">Raider</th>
      ${SLOT_SHORT.map((s, i) => `<th class="g-slot" scope="col" title="${SLOT_NAMES[i]}">${s}</th>`).join('')}
      <th class="g-num" scope="col" aria-sort="${state.byBis ? 'descending' : 'none'}"><span class="g-num__head"><button class="g-sort${state.byBis ? ' is-on' : ''}" type="button" data-sort-bis aria-pressed="${state.byBis}" title="${state.byBis ? 'Tilbake til klasse' : 'Flest BiS først'}">${state.byBis ? tabler('sortDescending', 'g-sort__icon') : ''}BiS</button><button class="info-btn info-btn--small" type="button" aria-label="Om BiS-tallet" popovertarget="bis-info">${tabler('info', 'info-btn__icon')}</button></span></th>
    </tr></thead>
    ${rows.length ? '' : `<tbody><tr><td class="loot-empty" colspan="${SLOT_SHORT.length + 2}">${search.words.length ? 'Ingen har et item med det navnet som BiS.' : STATUS_EMPTY[state.status]}</td></tr></tbody>`}
    <tbody>${rows.map((r) => gridRow(r, hitsOf(r))).join('')}</tbody>`;
}

// ── The sheet: a target, or an item and who should get it ──────────────────
// Clicking a cell opens it for that raider's target (its facts, marking it as handed out,
// changing it); picking an item in the search opens it for the item: everyone who needs it,
// with the award button, where the decision is made
let sheetAt = null; // { key, slot } for a cell, { item } for an item, { raider } for a lockout pill

// Who goes first: fewest BiS pieces, then the biggest upgrade, then by name
const byNeed = (a, b) => a.row.bis.have - b.row.bis.have
  || (b.cell.upgrade ?? -Infinity) - (a.cell.upgrade ?? -Infinity)
  || a.row.member.name.localeCompare(b.row.member.name, 'nb');

// Needs it: the award button, Tildel (or just "Trenger" without a store). Just awarded: the same
// button as Angre (the logout dialog's red-text look), the same size so nothing moves
function wantState(row, cell, itemId) {
  if (cell.marked?.award) return canEdit(row) ? `<button class="pill-button award-btn is-undo" type="button" data-unmark="${row.key}:${itemId}" aria-label="Angre: ta den fra ${esc(row.member.name)}">Angre</button>` : '<span class="awarded">Tildelt</span>';
  return canEdit(row) ? `<button class="pill-button award-btn" type="button" data-award="${row.key}:${itemId}" aria-label="Tildel til ${esc(row.member.name)}">Tildel</button>` : 'Trenger';
}

// The list's order while the sheet shows an item, so awarding (which changes BiS counts and
// upgrades) doesn't move anyone; opening it again sorts again
let wantOrder = null; // { item, bis (which list), keys }

// Everyone who needs the item, the most in need first (byNeed). An item no one needs as BiS
// (no lists yet, or it's no one's): everyone who could use it (takers, the one who got the
// least this lockout first). None for a crafted or quest item: it's theirs to get, not ours to
// hand out
function wantedSection(itemId) {
  if (isCraft(item(itemId), raidToken(loot.source.repo, itemId))) return '';
  // Those who still need it; someone who has it is no candidate, unless it was just awarded
  // to them (they stay, with undo, so a misclick can be taken back)
  let list = wantedBy(table, loot, itemId).filter(({ cell }) => !cell.has || cell.marked?.award);
  // Which of the two lists is kept while the sheet is open: awarding the last BiS need doesn't
  // switch it to takers under the officer's hand
  const bis = wantOrder?.item === itemId ? wantOrder.bis : list.some(({ cell }) => !cell.has);
  if (!bis) list = takers(table, loot, itemId);
  if (wantOrder?.item === itemId) {
    const at = (x) => { const i = wantOrder.keys.indexOf(x.row.key); return i < 0 ? Infinity : i; };
    list.sort((a, b) => at(a) - at(b));
  } else {
    if (bis) list.sort(byNeed);
    wantOrder = { item: itemId, bis, keys: list.map((x) => x.row.key) };
  }
  const head = '<h3 class="cell-sub">Tildel item</h3>';
  if (!list.length) return `${head}<p class="sheet-note">Ingen trenger den.</p>`;
  return `${head}
    <div class="want-table" role="table" aria-label="Hvem som vil ha det">
      ${list.map(({ row, cell }) => `
      <div class="want-row" role="row">
        <span class="want-row__who" role="cell"${nameStyle(row.member)}>${esc(row.member.name)}</span>
        <span role="cell">${row.bis.of ? `<b class="g-have">${row.bis.have}</b><span class="g-of">/${row.bis.of}</span>` : '<span class="g-dash" aria-label="Ingen BiS"></span>'}</span>
        <span class="${upClass(cell.has ? 0 : cell.upgrade).trim()}" role="cell">${cell.has ? percent(0) : cell.upgrade == null ? '' : percent(cell.upgrade)}</span>
        <span class="want-row__state" role="cell">${wantState(row, cell, itemId)}</span>
      </div>`).join('')}
    </div>`;
}

// What an officer can do with a raid-loot target they still need: mark it as handed out. Once
// they have it, the sheet offers Fjern for an award or mark instead
function cellActions(row, c) {
  // Crafted and quest items aren't ours to hand out: nothing to mark
  if (!canEdit(row) || c.has || c.craft) return '';
  return `<button class="pill-button" type="button" data-mark="${row.key}:${c.item}">Marker som tildelt</button>`;
}

// ── Changing a target ──
// The sheet's list of items for the slot: best for their spec first (the weights), narrowed by
// the search. Picking one saves it at once; WoWSims' pick is always there (badged), and
// picking it takes the change back
let editing = null; // { key (the row's), slot, query }
const PICKS = 8;
const PICKS_SEARCH = 30;

function pickList() {
  const row = rowById(editing.key);
  const c = row.cells[editing.slot];
  // WoWSims' pick first (when the search leaves it), then the rest by how good they are for
  // the spec; the current target stays in the list wherever it ranks. While searching, the
  // current target leads when it matches (only then: a result that doesn't match would read as
  // a wrong one; the sheet's title shows it anyway)
  const all = slotCandidates(loot, row, editing.slot, editing.query);
  const current = editing.query ? all.find((x) => x.id === c.item) : null;
  const wowsims = all.find((x) => x.id === c.wowsims && x !== current) || (!editing.query && c.wowsims && item(c.wowsims) ? { id: c.wowsims, item: item(c.wowsims) } : null);
  const first = [current, wowsims].filter(Boolean);
  const rest = all.filter((x) => !first.includes(x) && x.id !== c.wowsims);
  const shown = [...first, ...rest.slice(0, Math.max(0, (editing.query ? PICKS_SEARCH : PICKS) - first.length))];
  if (!editing.query && c.item && item(c.item) && !shown.some((x) => x.id === c.item)) shown.push({ id: c.item, item: item(c.item) });
  if (!shown.length) return '<li class="pick-empty">Ingen items passer.</li>';
  return shown.map(({ id, item: it }) => `
    <li><button class="pick${id === c.item ? ' is-selected' : ''}" type="button" data-pick="${id}" role="option" aria-selected="${id === c.item}">
      <span class="icon q-${quality(it)}" data-item="${id}"${iconStyle(it.icon)}></span>
      <span class="pick__text">
        <span class="pick__title"><span class="pick__name t-${quality(it)}">${esc(it.name)}</span>${id === c.wowsims ? '<span class="pick__tag">WoWSims</span>' : ''}</span>
        <span class="pick__meta">${esc(itemMeta(it))}</span>
      </span>
      ${tabler('check', 'pick__check')}
    </button></li>`).join('');
}

function editorHtml(row, c) {
  if (!canEdit(row)) return '';
  editing = { key: row.key, slot: c.slot, query: '' };
  return `
    <section class="target-edit" aria-labelledby="edit-title">
      <h3 class="cell-sub" id="edit-title">Endre BiS</h3>
      <div class="edit-search">
        <input type="search" data-edit-search placeholder="Søk etter ${esc(SLOT_NAMES[c.slot].toLowerCase())}" aria-label="Søk etter item" autocomplete="off" spellcheck="false">
      </div>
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

const itemTitle = (id) => {
  const it = item(id);
  return `<span class="icon q-${quality(it)}" data-item="${id}"${iconStyle(it?.icon)}></span><span class="t-${quality(it)}">${esc(it?.name || `Item ${id}`)}</span>`;
};
const fact = (label, value) => (value ? `<div class="fact"><dt>${label}</dt><dd>${value}</dd></div>` : '');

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

// A raider's sheet (from a Denne IDen pill): what they got this lockout. An award or mark can be
// taken back (Fjern); what the fetch saw them wear can't, there's nothing of ours to undo
function renderRaiderSheet(row, title, body) {
  // The last one taken back: their pill is gone from Denne IDen, so the sheet goes with it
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
    <h3 class="cell-sub cell-sub--top">Tildelt denne IDen</h3>
    ${list ? `<div class="got-table" role="table" aria-label="Tildelt denne IDen">${list}</div>` : '<p class="sheet-note">Ingenting tildelt denne IDen.</p>'}`;
}

// The sheet's content for what sheetAt points at
function renderSheet() {
  const sheet = $('#cell-sheet');
  const title = sheet.querySelector('.sheet__title');
  const body = sheet.querySelector('.cell-detail');
  editing = null;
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
  if (!c.item) {
    // No target (a spec WoWSims has no BiS for): only the editor, to pick one
    title.textContent = `${row.member.name} · ${SLOT_NAMES[c.slot]}`;
    body.innerHTML = canEdit(row) ? editorHtml(row, c) : '<p class="sheet-note">Ingen BiS.</p>';
    return;
  }
  const it = item(c.item);
  title.innerHTML = itemTitle(c.item);
  const from = c.override ? 'Offiser' : `WoWSims · ${row.set.file.replace(/[_/.-]+/g, ' ')}`;
  // When it became theirs: first worn, or awarded or marked (none for what they had before)
  const facts = `
    <dl class="facts">
      ${fact('Raider', `<span${nameStyle(row.member)}>${esc(row.member.name)}</span>`)}
      ${fact('Slot', SLOT_NAMES[c.slot])}
      ${fact('Status', `<span class="status status--${c.status}">${STATUS[c.status]}</span>`)}
      ${fact('Fra', esc(sourceText(it) || ''))}
      ${fact('Grunnlag', esc(from))}
    </dl>`;
  // They have it: the facts, nothing to decide (nobody else gets it from here, and the target is
  // reached); an award or mark of ours can be taken back. A target an officer chose keeps its
  // Endre mål even so: it's only what they should chase, and may be changed back. An older
  // phase: the facts only
  if (c.has || !currentPhase()) {
    const remove = c.has && c.marked && canEdit(row)
      ? `<div class="cell-actions"><button class="pill-button is-remove" type="button" data-remove="${row.key}:${c.item}" popovertarget="confirm-remove">Fjern</button></div>` : '';
    body.innerHTML = facts + remove + (c.override ? editorHtml(row, c) : '');
    return;
  }
  const actions = cellActions(row, c);
  // A cell is about that raider: Marker som tildelt hands it to them. Choosing between raiders
  // (Tildel item) is the search's: pick the item that dropped, then who gets it
  body.innerHTML = `${facts}
    ${actions ? `<div class="cell-actions">${actions}</div>` : ''}
    ${editorHtml(row, c)}`;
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
  renderArmorChips();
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
  if (!loot.phases.includes(state.phase)) state.phase = loot.phases.at(-1);
  phaseMenu();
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
  document.title = `Loot Council · ${roster.guild.name}`;
  let saved = null;
  try { saved = Number(localStorage.getItem(PHASE_KEY)); } catch { /* storage blocked */ }
  state.phase = loot.phases.includes(saved) ? saved : loot.phases.at(-1);
  phaseMenu();
  gridSearchInit();
  // An old link to the item dropped view (?drop): the page has one view now
  if (location.search === '?drop') history.replaceState(null, '', location.pathname);
  const info = document.querySelector('[data-sync-info]');
  info.innerHTML = tabler('info', 'info-btn__icon');
  infoPopover(info, $('#sync-info'), syncInfo);
  infoPopover(() => document.querySelector('[popovertarget="bis-info"]'), $('#bis-info'), (pop) => {
    pop.textContent = 'Teller bare raid-loot, det dere deler ut. Craft- og quest-items er ikke med.';
  });
  const lockInfo = document.querySelector('[data-lockout-info]');
  lockInfo.innerHTML = tabler('info', 'info-btn__icon');
  infoPopover(lockInfo, $('#lockout-info'), lockoutInfo);
  $('#lockout-list').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-raider]');
    if (pill) openSheet({ raider: pill.dataset.raider });
  });
  $('#cell-sheet').addEventListener('input', (e) => {
    if (!editing || !e.target.matches('[data-edit-search]')) return;
    editing.query = e.target.value;
    $('#cell-sheet [data-pick-list]').innerHTML = pickList();
  });
  sheetInit($('#cell-sheet'), (e) => {
    const pickBtn = e.target.closest('[data-pick]');
    if (pickBtn && editing) pickTarget(Number(pickBtn.dataset.pick));
    // Marker som tildelt: an award, as Tildel from the search
    const mark = e.target.closest('[data-mark]');
    if (mark) award(...mark.dataset.mark.split(':'));
    const undo = e.target.closest('[data-unmark]');
    if (undo) unmark(...undo.dataset.unmark.split(':'));
    const remove = e.target.closest('[data-remove]');
    if (remove) confirmRemove(e, ...remove.dataset.remove.split(':'));
    const give = e.target.closest('[data-award]');
    if (give) award(...give.dataset.award.split(':'));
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
    return itemTooltip(id, '').then(
      (t) => ({ quality: quality(it), name: it?.name || '', ...tooltipBody(t.tooltip, worn) }),
      () => ({ quality: quality(it), name: it?.name || '', html: '<p class="item-tip__error">Fikk ikke hentet detaljene.</p>' }),
    );
  };
  // Not on the grid's cells: in that many icons it would pop up all the time, and a click shows
  // the item in the sheet (its title's icon has the tooltip)
  itemTips({
    root: $('#loot'),
    pop: $('#item-pop'),
    target: (e) => e.target.closest?.('[data-item]:not(.cell)'),
    content: tipContent,
    side: () => 'below',
    describes: () => false,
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
  statusBarInit();
  $('#lockout-more').addEventListener('click', () => {
    state.lockoutOpen = !state.lockoutOpen;
    renderLockout();
  });
  phoneLayout.addEventListener('change', () => table && renderLockout());
  loginInit(await login);
  keepUp();
}

init();
