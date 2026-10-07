// The loot council page (loot.html, at /loot): each raider's target per slot, who competes
// for what, and who should get an item that dropped. Officers only: it opens with the officer
// password, like the roster's officer mode, and reads the encrypted item history with it.
//
// The rules (targets, what someone has, competition, upgrade %) are loot-rules.mjs's; this
// draws them. Data: data/roster.json, data/loot.json (WoWSims, scripts/wowsims.mjs) and
// data/seen.enc.json (when each character first wore each item, scripts/officer.mjs).

import { $, esc, ICON_URL, SPINNER, tabler, menu, sheetInit, showSheet, infoPopover, dragScroll, phoneLayout } from './ui.mjs';
import { itemTooltip, tooltipBody, itemTips } from './item-tips.mjs';
import { decryptFile, loadLogin, saveLogin, forgetLogin, passwordDialog, logoutDialog } from './officer-login.mjs';
import { lootTable, wantedBy, targetItems, LOOT_DAYS, parseEdits, editField, slotCandidates } from './loot-rules.mjs';
import { authToken } from './officer-auth.mjs';
import { searchTerms, itemWordsIn, itemHits } from './search.mjs';
import { CLASSES } from './classes.mjs';

// WoWSims' item qualities by number, as the roster's names (the q-/t- colour classes)
const QUALITY = ['POOR', 'COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY', 'LEGENDARY', 'LEGENDARY'];
// The grid's columns (WoWSims' slot order) and their names in the sheet
const SLOT_SHORT = ['Head', 'Neck', 'Shoulder', 'Back', 'Chest', 'Wrist', 'Hands', 'Waist', 'Legs', 'Feet', 'Ring', 'Ring', 'Trinket', 'Trinket', 'Main', 'Off', 'Ranged'];
const SLOT_NAMES = ['Head', 'Neck', 'Shoulder', 'Back', 'Chest', 'Wrist', 'Hands', 'Waist', 'Legs', 'Feet', 'Ring 1', 'Ring 2', 'Trinket 1', 'Trinket 2', 'Main hand', 'Off hand', 'Ranged'];
const STATUS = { obtained: 'Har', competition: 'Konkurranse', open: 'Ingen konkurranse', craft: 'Craft/Quest', none: 'Ingen mål' };
const PHASE_KEY = 'loot-phase';

const state = { view: 'grid', phase: null, drop: null, sort: 'bis', search: '', armor: '' };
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
// Edits are kept by character ID: none for a row without one (until the next fetch has them)
const canEdit = (row) => editable && row.member.id != null;
// "+1,4 %", "−0,3 %", or a dash when there's no number (trinkets, set pieces, unknown items)
const percent = (v) => {
  if (v == null) return '—';
  const n = Math.round(v * 1000) / 10;
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('nb-NO', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
};
// Green for an upgrade, red for a downgrade, muted for none or no number (rounded as shown)
const upClass = (v) => {
  const n = v == null ? 0 : Math.round(v * 1000);
  return n > 0 ? ' is-up' : n < 0 ? ' is-down' : ' is-quiet';
};

// Where an item comes from, in a few words: the boss and raid, a token's raid, or the craft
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
  const before = edits[field];
  const apply = (v) => {
    if (v == null) delete edits[field];
    else edits[field] = v;
    rebuild();
    render();
    if ($('#cell-sheet').open && openCellAt) openCell(...openCellAt);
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
  const at = new Date(table.reset).toLocaleString('nb-NO', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  $('#lockout-note').textContent = `Nye BiS-items siden reset ${at}`;
  $('#lockout-list').innerHTML = rows.map((r) => `
    <li class="lockout" data-char="${r.key}">
      <span class="lockout__name"${nameStyle(r.member)}>${esc(r.member.name)}</span>
      <span class="lockout__items">${r.lockout.map((id) => `<span class="icon q-${quality(item(id))}" data-item="${id}"${iconStyle(item(id)?.icon)}></span>`).join('')}</span>
    </li>`).join('');
}

// ── Grid ───────────────────────────────────────────────────────────────────
function renderCell(row, c, hit = false) {
  if (!c.item) {
    // Officers can pick a target where WoWSims has none
    return canEdit(row)
      ? `<td class="g-cell"><button class="cell cell--none" type="button" data-slot="${c.slot}" aria-label="${esc(`${SLOT_NAMES[c.slot]}: ingen mål, velg et`)}"></button></td>`
      : '<td class="g-cell"><span class="cell cell--none" aria-label="Ingen mål"></span></td>';
  }
  const it = item(c.item);
  const name = it?.name || `Item ${c.item}`;
  return `<td class="g-cell"><button class="cell cell--${c.status}${c.override ? ' is-override' : ''}${hit ? ' is-hit' : ''}" type="button" data-item="${c.item}" data-slot="${c.slot}" aria-label="${esc(`${SLOT_NAMES[c.slot]}: ${name}, ${STATUS[c.status].toLowerCase()}`)}"><span class="icon q-${quality(it)}"${iconStyle(it?.icon)}></span></button></td>`;
}

// ── Search and armour filter (the roster's rules, search.mjs) ──
// Every word must be in the raider's name, class, spec or a target's name
const haystack = (r) => (r._haystack ??= [r.member.name, CLASSES[r.member.classId]?.name, r.member.spec?.name,
  ...r.cells.map((c) => item(c.item)?.name)].filter(Boolean).join(' ').toLowerCase());
const searchMatch = (r) => searchTerms(state.search).every((t) => haystack(r).includes(t));
const shownRows = () => table.rows.filter((r) => searchMatch(r) && (!state.armor || ARMOR[r.member.classId] === state.armor)).sort(byClass);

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

function gridSearchInit() {
  const input = $('#grid-search');
  const full = input.getAttribute('aria-label');
  const setPlaceholder = () => { input.placeholder = phoneLayout.matches ? 'Søk' : full; };
  phoneLayout.addEventListener('change', setPlaceholder);
  setPlaceholder();
  input.addEventListener('input', () => setSearch(input.value));
  // It filters as you type: Søk (and Enter) only closes a phone's keyboard
  const controls = input.closest('.controls');
  controls.querySelector('[data-search-submit]').addEventListener('click', () => input.blur());
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  controls.querySelector('[data-search-clear]').addEventListener('click', () => { input.value = ''; setSearch(''); input.focus(); });
  // Into the search from anywhere, as on the roster: Cmd/Ctrl+K, or / when not typing
  addEventListener('keydown', (e) => {
    if (state.view !== 'grid' || !unlocked || document.querySelector('dialog[open]')) return;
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
        <td class="g-num">${r.bis.of ? `${r.bis.have}<span class="g-of">/${r.bis.of}</span>` : '—'}</td>
      </tr>`;

function renderGrid() {
  const grid = $('#loot-grid');
  if (!table.rows.length) {
    grid.innerHTML = `<tbody><tr><td class="loot-empty">Ingen raidere på level ${config.maxLevel || 60} ennå.</td></tr></tbody>`;
    return;
  }
  const rows = shownRows();
  // Words in some target's name light those up in every row, and dim the rest
  const words = itemWordsIn(searchTerms(state.search), table.rows.flatMap((r) => r.cells.map((c) => item(c.item)?.name).filter(Boolean)));
  const hitsOf = (r) => itemHits(words, r.cells.filter((c) => item(c.item)).map((c) => [c, item(c.item).name]));
  grid.classList.toggle('is-searching', words.length > 0);
  grid.innerHTML = `
    <colgroup><col class="col-name"><col class="col-slot" span="${SLOT_SHORT.length}"><col class="col-bis"></colgroup>
    <thead><tr>
      <th class="g-name" scope="col">Raider</th>
      ${SLOT_SHORT.map((s, i) => `<th class="g-slot" scope="col" title="${SLOT_NAMES[i]}">${s}</th>`).join('')}
      <th class="g-num" scope="col">BiS</th>
    </tr></thead>
    ${rows.length ? '' : `<tbody><tr><td class="loot-empty" colspan="${SLOT_SHORT.length + 2}">Ingen treff.</td></tr></tbody>`}
    <tbody>${rows.map((r) => gridRow(r, hitsOf(r))).join('')}</tbody>`;
}

// ── A target's sheet ───────────────────────────────────────────────────────
function wantRows(itemId) {
  return wantedBy(table, loot, itemId).map(({ row, cell }) => `
    <li class="want${cell.has ? ' is-has' : ''}">
      <span class="want__name"${nameStyle(row.member)}>${esc(row.member.name)}</span>
      <span class="want__bis">${row.bis.have}/${row.bis.of}</span>
      <span class="want__up${upClass(cell.upgrade)}">${cell.has ? '' : percent(cell.upgrade)}</span>
      <span class="want__state">${cell.has ? 'Har' : 'Trenger'}</span>
    </li>`).join('');
}

// The cell the sheet shows ([row key, slot]), so it can redraw after an edit
let openCellAt = null;

// What an officer can do with a target: mark it as theirs (in their bags, or another set),
// or take an award or mark back. Nothing when the fetch has seen them wear it
function cellActions(row, c) {
  if (!canEdit(row)) return '';
  if (c.marked) return `<button class="pill-button" type="button" data-unmark="${row.key}:${c.item}">${c.marked.award ? 'Angre tildeling' : 'Fjern markering'}</button>`;
  if (c.has) return '';
  return `<button class="pill-button" type="button" data-mark="${row.key}:${c.item}">Marker som har</button>`;
}

// ── Changing a target ──
// The sheet's editor: what's picked and the note, until saved. The list starts with the
// items best for their spec (the weights), and the search narrows it
let editing = null; // { key (the row's), slot, item, note, query }
const PICKS = 8;
const PICKS_SEARCH = 30;

function pickList() {
  const row = rowById(editing.key);
  const c = row.cells[editing.slot];
  const all = slotCandidates(loot, row, editing.slot, editing.query);
  const shown = all.slice(0, editing.query ? PICKS_SEARCH : PICKS);
  // The picked item and the current target stay in the list, wherever they'd rank
  for (const id of [editing.item, c.item]) {
    if (id && !shown.some((x) => x.id === id) && item(id) && !editing.query) shown.push({ id, item: item(id) });
  }
  if (!shown.length) return '<li class="pick-empty">Ingen items passer.</li>';
  return shown.map(({ id, item: it }) => `
    <li><button class="pick${id === editing.item ? ' is-selected' : ''}" type="button" data-pick="${id}" role="option" aria-selected="${id === editing.item}">
      <span class="icon q-${quality(it)}"${iconStyle(it.icon)}></span>
      <span class="pick__text"><span class="pick__name t-${quality(it)}">${esc(it.name)}</span><span class="pick__meta">${esc([sourceText(it), `ilvl ${it.ilvl}`].filter(Boolean).join(' · '))}</span></span>
      ${id === c.wowsims ? '<span class="pick__tag">WoWSims</span>' : ''}
      ${tabler('check', 'pick__check')}
    </button></li>`).join('');
}

// Whether the editor holds something other than what's saved
function editChanged() {
  const c = rowById(editing.key).cells[editing.slot];
  return editing.item !== c.item || editing.note.trim() !== c.note;
}

function editorHtml(row, c) {
  if (!canEdit(row)) return '';
  editing = { key: row.key, slot: c.slot, item: c.item, note: c.note, query: '' };
  return `
    <section class="target-edit" aria-labelledby="edit-title">
      <h3 class="cell-sub" id="edit-title">Endre mål<span class="cell-sub__note">gjelder Phase ${state.phase}</span></h3>
      <div class="edit-search">
        <input type="search" data-edit-search placeholder="Søk etter ${esc(SLOT_NAMES[c.slot].toLowerCase())}" aria-label="Søk etter item" autocomplete="off" spellcheck="false">
      </div>
      <ul class="pick-list" role="listbox" aria-label="Items" data-pick-list>${pickList()}</ul>
      <label class="note-field">
        <span>Notat</span>
        <textarea data-edit-note rows="2" maxlength="200" placeholder="Valgfritt, f.eks. hvorfor">${esc(c.note)}</textarea>
      </label>
      <div class="cell-actions">
        <button class="pill-button is-primary" type="button" data-edit-save disabled>Lagre</button>
        ${c.override ? '<button class="pill-button" type="button" data-edit-reset>Tilbake til WoWSims</button>' : ''}
      </div>
    </section>`;
}

const syncSave = () => {
  const btn = $('#cell-sheet [data-edit-save]');
  if (btn) btn.disabled = !editChanged();
};

// Saves the editor: an override, or none when it's WoWSims' item again without a note
function saveEdit() {
  const row = rowById(editing.key);
  const c = row.cells[editing.slot];
  const field = editField.target(state.phase, row.id, editing.slot);
  const note = editing.note.trim();
  save(field, editing.item === c.wowsims && !note ? null : { item: editing.item, ...(note && { note }) });
}

function openCell(key, slot) {
  openCellAt = [key, slot];
  const row = rowById(key);
  const c = row?.cells[slot];
  if (!row) return;
  const it = item(c.item);
  const sheet = $('#cell-sheet');
  if (!c.item) {
    // No target (a spec WoWSims has no BiS for): only the editor, to pick one
    sheet.querySelector('.sheet__title').textContent = `${row.member.name} · ${SLOT_NAMES[slot]}`;
    sheet.querySelector('.cell-detail').innerHTML = canEdit(row) ? editorHtml(row, c) : '<p class="drop-hint">Ingen mål.</p>';
    if (!sheet.open) showSheet(sheet);
    return;
  }
  sheet.querySelector('.sheet__title').innerHTML = `<span class="icon q-${quality(it)}"${iconStyle(it?.icon)}></span><span class="t-${quality(it)}">${esc(it?.name || `Item ${c.item}`)}</span>`;
  const from = c.override ? 'Offiser' : `WoWSims · ${row.set.file.replace(/[_/.-]+/g, ' ')}`;
  const fact = (label, value) => (value ? `<div class="fact"><dt>${label}</dt><dd>${value}</dd></div>` : '');
  const wanted = wantedBy(table, loot, c.item).length;
  sheet.querySelector('.cell-detail').innerHTML = `
    <dl class="facts">
      ${fact('Raider', `<span${nameStyle(row.member)}>${esc(row.member.name)}</span>`)}
      ${fact('Slot', SLOT_NAMES[slot])}
      ${fact('Status', `<i class="dot dot--${c.status}"></i>${STATUS[c.status]}`)}
      ${fact('Fra', esc(sourceText(it) || ''))}
      ${fact('Mål fra', esc(from))}
      ${c.note ? fact('Notat', esc(c.note)) : ''}
      ${c.has ? '' : fact('Oppgradering', `<span class="${upClass(c.upgrade).trim()}">${percent(c.upgrade)}</span>`)}
      ${c.marked ? fact(c.marked.award ? 'Tildelt' : 'Markert', esc(new Date(c.marked.at).toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' }))) : ''}
    </dl>
    ${cellActions(row, c) ? `<div class="cell-actions">${cellActions(row, c)}</div>` : ''}
    <h3 class="cell-sub">Ønskes av<span class="sheet__count">${wanted}</span></h3>
    <ul class="want-list">${wantRows(c.item)}</ul>
    ${editorHtml(row, c)}`;
  if (!sheet.open) showSheet(sheet);
}

// ── Item dropped ───────────────────────────────────────────────────────────
const SORTS = [
  { value: 'bis', label: 'Færrest BiS', by: (a, b) => a.row.bis.have - b.row.bis.have },
  { value: 'upgrade', label: 'Størst oppgradering', by: (a, b) => (b.cell.upgrade ?? -Infinity) - (a.cell.upgrade ?? -Infinity) },
  { value: 'loot', label: 'Minst loot', by: (a, b) => a.row.loot28 - b.row.loot28 },
];

// The items anyone wants that match the search (every word), the most needed first
function suggestions(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return targetItems(table)
    .filter((t) => item(t.item) && words.every((w) => item(t.item).name.toLowerCase().includes(w)))
    .sort((a, b) => b.need - a.need || item(a.item).name.localeCompare(item(b.item).name))
    .slice(0, 8);
}

function renderSuggest() {
  const input = $('#drop-search');
  const list = $('#drop-suggest');
  const hits = suggestions(input.value);
  if (!hits.length || document.activeElement !== input) {
    if (list.matches(':popover-open')) list.hidePopover();
    input.setAttribute('aria-expanded', 'false');
    return;
  }
  list.innerHTML = hits.map((t, i) => {
    const it = item(t.item);
    return `<button class="suggest${i === 0 ? ' is-active' : ''}" type="button" role="option" tabindex="-1" data-pick="${t.item}">
      <span class="icon q-${quality(it)}"${iconStyle(it.icon)}></span>
      <span class="suggest__name t-${quality(it)}">${esc(it.name)}</span>
      <span class="suggest__count">${t.need ? `${t.need} trenger` : 'alle har'}</span>
    </button>`;
  }).join('');
  if (!list.matches(':popover-open')) list.showPopover();
  const r = input.getBoundingClientRect();
  list.style.left = `${Math.round(r.left)}px`;
  list.style.top = `${Math.round(r.bottom + 4)}px`;
  list.style.width = `${Math.round(r.width)}px`;
  input.setAttribute('aria-expanded', 'true');
}

function pick(id) {
  state.drop = id;
  const input = $('#drop-search');
  input.value = item(id)?.name || '';
  input.blur();
  renderSuggest();
  renderDrop();
}

// Needs it: the award button (or just "Trenger" without a store). Awarded: says so, with undo
function dropState(row, cell) {
  if (cell.marked?.award) return `<span class="awarded">Tildelt</span>${canEdit(row) ? `<button class="link-btn" type="button" data-unmark="${row.key}:${state.drop}">Angre</button>` : ''}`;
  if (cell.has) return 'Har';
  return canEdit(row) ? `<button class="pill-button award-btn" type="button" data-award="${row.key}" aria-label="Gi til ${esc(row.member.name)}">Gi</button>` : 'Trenger';
}

function renderDrop() {
  const root = $('#drop-result');
  if (!state.drop) {
    root.innerHTML = '<p class="drop-hint">Søk opp itemet som droppet for å se hvem som har det som mål.</p>';
    return;
  }
  const it = item(state.drop);
  const sort = SORTS.find((s) => s.value === state.sort);
  const list = wantedBy(table, loot, state.drop).sort((a, b) => a.cell.has - b.cell.has || sort.by(a, b) || a.row.member.name.localeCompare(b.row.member.name, 'nb'));
  root.innerHTML = `
    <header class="drop-head">
      <span class="icon q-${quality(it)}" data-item="${state.drop}"${iconStyle(it?.icon)}></span>
      <span class="drop-head__text"><b class="t-${quality(it)}">${esc(it?.name || '')}</b><span>${esc(sourceText(it) || '')}</span></span>
    </header>
    <div class="chips drop-sorts" role="group" aria-label="Sorter etter">
      ${SORTS.map((s) => `<button class="chip" type="button" data-sort="${s.value}" aria-pressed="${s.value === state.sort}">${s.label}</button>`).join('')}
    </div>
    ${list.length ? `
    <div class="drop-table" role="table" aria-label="Hvem som vil ha det">
      <div class="drop-row drop-row--head" role="row">
        <span role="columnheader">Raider</span><span role="columnheader">BiS</span><span role="columnheader">Oppgradering</span>
        <span role="columnheader" title="Raid-loot de siste ${LOOT_DAYS} dagene">Loot 4 uker</span><span role="columnheader"></span>
      </div>
      ${list.map(({ row, cell }) => `
      <div class="drop-row${cell.has ? ' is-has' : ''}" role="row">
        <span class="drop-row__who" role="cell"><b${nameStyle(row.member)}>${esc(row.member.name)}</b></span>
        <span class="bisbar" role="cell"><span class="bisbar__track"><i style="width:${row.bis.of ? Math.round((row.bis.have / row.bis.of) * 100) : 0}%"></i></span><span class="bisbar__num">${row.bis.have}/${row.bis.of}</span></span>
        <span class="drop-row__up${upClass(cell.upgrade)}" role="cell">${cell.has ? '' : percent(cell.upgrade)}</span>
        <span class="drop-row__loot" role="cell">${seen ? row.loot28 : '—'}</span>
        <span class="drop-row__state" role="cell">${dropState(row, cell)}</span>
      </div>`).join('')}
    </div>` : '<p class="drop-hint">Ingen har dette som mål.</p>'}`;
}

function dropInit() {
  const input = $('#drop-search');
  const list = $('#drop-suggest');
  const options = () => [...list.querySelectorAll('.suggest')];
  const move = (dir) => {
    const all = options();
    const i = all.findIndex((o) => o.classList.contains('is-active'));
    all.forEach((o) => o.classList.remove('is-active'));
    all[(i + dir + all.length) % all.length]?.classList.add('is-active');
  };
  input.addEventListener('input', renderSuggest);
  input.addEventListener('focus', () => { input.select(); renderSuggest(); });
  input.addEventListener('blur', () => setTimeout(renderSuggest));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
    if (e.key === 'Enter') {
      const active = list.querySelector('.suggest.is-active');
      if (active) pick(Number(active.dataset.pick));
    }
    if (e.key === 'Escape') input.blur();
  });
  // pointerdown, before the field's blur closes the list
  list.addEventListener('pointerdown', (e) => {
    const option = e.target.closest('[data-pick]');
    if (!option) return;
    e.preventDefault();
    pick(Number(option.dataset.pick));
  });
  document.querySelector('.drop-search [data-search-clear]').addEventListener('click', () => {
    input.value = '';
    state.drop = null;
    renderDrop();
    input.focus();
  });
  $('#drop-result').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-sort]');
    if (chip) {
      state.sort = chip.dataset.sort;
      renderDrop();
    }
    const give = e.target.closest('[data-award]');
    if (give) award(give.dataset.award, state.drop);
    const undo = e.target.closest('[data-unmark]');
    if (undo) unmark(...undo.dataset.unmark.split(':'));
  });
  addEventListener('resize', () => list.matches(':popover-open') && renderSuggest());
}

// ── Views ──────────────────────────────────────────────────────────────────
function setView(view, { push = true } = {}) {
  state.view = view;
  document.querySelectorAll('.loot-views .chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.view === view)));
  document.querySelectorAll('.loot-view').forEach((v) => (v.hidden = v.dataset.view !== view));
  if (push) history.pushState(null, '', view === 'drop' ? '?drop' : location.pathname);
  if (view === 'drop') {
    renderDrop();
    if (!state.drop) $('#drop-search').focus();
  }
}

function render() {
  renderLockout();
  renderArmorChips();
  renderGrid();
  if (state.view === 'drop') renderDrop();
}

// ── Officer login ──────────────────────────────────────────────────────────
// on: logged in; history: the item history (null before the fetch has written one); key:
// the password's key, for the edits' token
async function setUnlocked(on, history = null, key = null) {
  unlocked = on;
  seen = history;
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
  const login = loadLogin();
  const fog = $('.fog');
  const syncFog = () => fog?.classList.toggle('is-paused', document.hidden);
  document.addEventListener('visibilitychange', syncFog);
  syncFog();
  $('#loot-grid').innerHTML = `<tbody><tr><td class="loot-empty">${SPINNER}</td></tr></tbody>`;
  try {
    const get = (path) => fetch(path, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${path}: ${r.status}`))));
    [roster, config, loot] = await Promise.all([get('data/roster.json'), get('config.json'), get('data/loot.json')]);
  } catch {
    $('#loot-grid').innerHTML = '<tbody><tr><td class="loot-empty">Fant ikke WoWSims-dataene (data/loot.json).</td></tr></tbody>';
    $('#loot').hidden = false;
    return;
  }
  document.title = `Loot Council · ${roster.guild.name}`;
  let saved = null;
  try { saved = Number(localStorage.getItem(PHASE_KEY)); } catch { /* storage blocked */ }
  state.phase = loot.phases.includes(saved) ? saved : loot.phases.at(-1);
  phaseMenu();
  dropInit();
  gridSearchInit();
  const info = document.querySelector('[data-sync-info]');
  info.innerHTML = tabler('info', 'info-btn__icon');
  infoPopover(info, $('#sync-info'), syncInfo);
  $('#cell-sheet').addEventListener('input', (e) => {
    if (!editing) return;
    if (e.target.matches('[data-edit-search]')) {
      editing.query = e.target.value;
      $('#cell-sheet [data-pick-list]').innerHTML = pickList();
    }
    if (e.target.matches('[data-edit-note]')) editing.note = e.target.value;
    syncSave();
  });
  sheetInit($('#cell-sheet'), (e) => {
    const pickBtn = e.target.closest('[data-pick]');
    if (pickBtn && editing) {
      editing.item = Number(pickBtn.dataset.pick);
      document.querySelectorAll('#cell-sheet [data-pick]').forEach((b) => {
        const on = b === pickBtn;
        b.classList.toggle('is-selected', on);
        b.setAttribute('aria-selected', String(on));
      });
      syncSave();
    }
    if (e.target.closest('[data-edit-save]') && editing && editChanged()) saveEdit();
    if (e.target.closest('[data-edit-reset]') && editing) save(editField.target(state.phase, rowById(editing.key).id, editing.slot), null);
    const mark = e.target.closest('[data-mark]');
    if (mark) {
      const [key, itemId] = mark.dataset.mark.split(':');
      save(editField.obtained(rowById(key).id, itemId), { at: new Date().toISOString() });
    }
    const undo = e.target.closest('[data-unmark]');
    if (undo) unmark(...undo.dataset.unmark.split(':'));
  });
  $('#cell-sheet').addEventListener('close', () => {
    openCellAt = null;
    editing = null;
  });

  document.querySelector('.loot-views').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-view]');
    if (chip && chip.dataset.view !== state.view) setView(chip.dataset.view);
  });
  addEventListener('popstate', () => setView(location.search === '?drop' ? 'drop' : 'grid', { push: false }));
  // The line after the pinned names, while the grid is scrolled sideways
  const scroller = $('#loot-scroll');
  scroller.addEventListener('scroll', () => scroller.classList.toggle('is-scrolled', scroller.scrollLeft > 0), { passive: true });
  $('#loot-grid').addEventListener('click', (e) => {
    const cell = e.target.closest('button.cell[data-slot]');
    if (cell) openCell(cell.closest('tr').dataset.char, Number(cell.dataset.slot));
  });
  itemTips({
    root: $('#loot'),
    pop: $('#item-pop'),
    target: (e) => e.target.closest?.('[data-item]'),
    content: (el) => {
      const id = el.dataset.item;
      const it = item(id);
      const worn = new Set(Object.values(rowById(el.closest('[data-char]')?.dataset.char)?.worn || {}).map(String));
      return itemTooltip(id, '').then(
        (t) => ({ quality: quality(it), name: it?.name || '', ...tooltipBody(t.tooltip, worn) }),
        () => ({ quality: quality(it), name: it?.name || '', html: '<p class="item-tip__error">Fikk ikke hentet detaljene.</p>' }),
      );
    },
    side: () => 'below',
    describes: (el) => el.matches('button'),
  });
  loginInit(await login);
  if (location.search === '?drop') setView('drop', { push: false });
}

init();
