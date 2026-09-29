const CLASSES = {
  1: { name: 'Warrior', color: '#C69B6D' },
  2: { name: 'Paladin', color: '#F48CBA' },
  3: { name: 'Hunter', color: '#AAD372' },
  4: { name: 'Rogue', color: '#FFF468' },
  5: { name: 'Priest', color: '#FFFFFF' },
  7: { name: 'Shaman', color: '#0070DD' },
  8: { name: 'Mage', color: '#3FC7EB' },
  9: { name: 'Warlock', color: '#8788EE' },
  11: { name: 'Druid', color: '#FF7C0A' },
};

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
// Tells Wowhead's tooltip the item's enchant and, for set items, which pieces
// the character wears so the tooltip shows e.g. (5/8) and the active bonuses
function whData(item, st) {
  const params = [];
  if (item.enchantId) params.push(`ench=${item.enchantId}`);
  if (item.set) params.push(`pcs=${st.pieces}`);
  return params.length ? ` data-wowhead="${params.join('&amp;')}"` : '';
}
const REAL_SLOTS = SLOTS.filter(Boolean);
// Ranks 0 (GM), 1 (officer) and 2 (raider) count as the raid team
const RAIDER_MAX_RANK = 2;
const ENCHANTABLE = new Set(['HEAD', 'SHOULDER', 'BACK', 'CHEST', 'WRIST', 'HANDS', 'LEGS', 'FEET', 'MAIN_HAND', 'OFF_HAND']);

const state = { view: 'raiders', search: '', classId: '', sort: 'name', open: null };
let data = null;

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function needsEnchant(item) {
  if (!item || !ENCHANTABLE.has(item.slot)) return false;
  // Off hand: only weapons and shields can be enchanted
  if (item.slot === 'OFF_HAND' && !(item.itemClass === 2 || item.subclass === 'Shield')) return false;
  return !item.enchant;
}

function stats(m) {
  if (!m.gear) return null;
  const bySlot = Object.fromEntries(m.gear.map((g) => [g.slot, g]));
  const missing = REAL_SLOTS.filter(([s]) => needsEnchant(bySlot[s])).length;
  const pieces = m.gear.map((g) => g.id).join(':');
  return { bySlot, missing, pieces };
}

function inView(m) {
  if (m.level < (data.gearMinLevel || 60)) return false;
  return state.view !== 'raiders' || m.rank <= RAIDER_MAX_RANK;
}

function filtered() {
  // Every word must match the name, class or spec, so "elemental sham" works
  const terms = state.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let list = data.members.filter((m) => {
    if (!inView(m)) return false;
    if (state.classId && String(m.classId) !== state.classId) return false;
    if (terms.length) {
      const haystack = `${m.name} ${CLASSES[m.classId]?.name || ''} ${m.spec?.name || ''}`.toLowerCase();
      if (!terms.every((t) => haystack.includes(t))) return false;
    }
    // When sorting by missing enchants, only show the ones that have something to fix
    if (state.sort === 'enchants' && !m._stats?.missing) return false;
    return true;
  });

  const s = (m) => m._stats || { missing: 0 };
  const sorters = {
    name: (a, b) => a.name.localeCompare(b.name),
    enchants: (a, b) => s(b).missing - s(a).missing || a.name.localeCompare(b.name),
  };
  return list.sort(sorters[state.sort]);
}

function renderComposition() {
  const maxed = data.members.filter(inView);
  const counts = {};
  maxed.forEach((m) => (counts[m.classId] = (counts[m.classId] || 0) + 1));
  // Alphabetical, so the order stays the same when switching views
  const entries = Object.entries(counts).sort((a, b) => CLASSES[a[0]]?.name.localeCompare(CLASSES[b[0]]?.name));

  $('#comp-bar').innerHTML = entries
    .map(([id, n]) => `<span style="width:${(n / maxed.length) * 100}%;background:${CLASSES[id]?.color || '#666'}" title="${CLASSES[id]?.name}: ${n}"></span>`)
    .join('');
  $('#comp-legend').innerHTML = entries
    .map(([id, n]) => `<li><span class="dot" style="background:${CLASSES[id]?.color}"></span>${CLASSES[id]?.name}<b>${n}</b></li>`)
    .join('');
}

// Armor on one line; rings through ranged/relic as a second group that
// drops to its own line when the row is too narrow
function renderStrip(st) {
  const cell = (slot) => {
    if (!slot) return '<span class="gap"></span>';
    const [key, label] = slot;
    const item = st.bySlot[key];
    if (!item) return `<i class="icon" title="${label}: empty"></i>`;
    const warn = needsEnchant(item);
    // Wowhead's script turns links to wowhead.com into hover tooltips
    return `<a class="icon q-${item.quality}${warn ? ' no-ench' : ''}"${iconStyle(item)} href="${WOWHEAD_URL(item.id)}"${whData(item, st)} target="_blank" rel="noopener" aria-label="${esc(`${label}: ${item.name}`)}"></a>`;
  };
  const split = SLOTS.indexOf(null);
  const armor = SLOTS.slice(0, split).map(cell).join('');
  const rest = SLOTS.slice(split + 1).map(cell).join('');
  return `<span class="grp">${armor}</span><span class="grp">${rest}</span>`;
}

// Armory layout: two columns around the character, weapons at the bottom of
// each (hands under wrist, ranged/relic under trinkets)
const PAPERDOLL = {
  left: ['HEAD', 'NECK', 'SHOULDER', 'BACK', 'CHEST', 'WRIST'],
  leftWeapons: ['MAIN_HAND', 'OFF_HAND'],
  right: ['HANDS', 'WAIST', 'LEGS', 'FEET', 'FINGER_1', 'FINGER_2', 'TRINKET_1', 'TRINKET_2'],
  rightWeapons: ['RANGED'],
};

function renderSlot(st, key) {
  const item = st.bySlot[key];
  if (!item) return '<div class="slot is-empty"><i class="icon"></i></div>';
  const ench = item.enchant
    ? `<span class="ench">${esc(item.enchant)}</span>`
    : needsEnchant(item) ? '<span class="ench missing">No enchant</span>' : '';
  const link = `href="${WOWHEAD_URL(item.id)}"${whData(item, st)} target="_blank" rel="noopener"`;
  return `<div class="slot">
    <a class="icon q-${item.quality}"${iconStyle(item)} ${link} aria-label="${esc(item.name)}"></a>
    <span class="slot-text"><span class="t-${item.quality}">${esc(item.name)}</span>${ench}</span>
  </div>`;
}

function renderDetail(m, st) {
  const col = (keys) => keys.map((k) => renderSlot(st, k)).join('');
  const figure = m.render
    ? `<div class="render" style="background-image:url('${esc(m.render)}')"></div>`
    : m.avatar ? `<img class="avatar" src="${esc(m.avatar)}" alt="" loading="lazy">` : '';
  return `<div class="detail"><div class="doll">
    <div class="doll-col left">${col(PAPERDOLL.left)}<div class="weapons">${col(PAPERDOLL.leftWeapons)}</div></div>
    <div class="doll-figure">${figure}</div>
    <div class="doll-col right">${col(PAPERDOLL.right)}<div class="weapons">${col(PAPERDOLL.rightWeapons)}</div></div>
  </div></div>`;
}

function renderRow(m) {
  const cls = CLASSES[m.classId] || { name: 'Unknown', color: '#666' };
  const st = m._stats;
  const open = state.open === m.slug;
  // Class is left out: the name color and spec icon already say it (still searchable)
  const sub = [
    m.spec && `<span title="${esc(m.spec.trees)}">${esc(m.spec.name.replace(' Combat', ''))}</span>`,
    m.ilvl && `<b>${m.ilvl}</b> ilvl`,
  ].filter(Boolean).join(' · ');
  // Spec icon, falling back to the class icon when the spec is unknown
  const specIcon = SPEC_ICONS[m.classId]?.[m.spec?.name] || `classicon_${cls.name.toLowerCase()}`;

  const middle = st
    ? `<div class="strip">${renderStrip(st)}</div>`
    : '<span class="level-only">No gear data. The character may not have logged in recently.</span>';

  const canOpen = Boolean(st);
  return `<li>
    <div class="row${canOpen ? '' : ' no-gear'}" ${canOpen ? `data-slug="${esc(m.slug)}" role="button" tabindex="0" aria-expanded="${open}"` : ''}>
      <span class="spec-icon" style="background-image:url('${ICON_URL(specIcon)}')"></span>
      <span class="who"><span class="name" style="color:${cls.color}">${esc(m.name)}</span><span class="sub">${sub}</span></span>
      ${middle}
    </div>
    ${open && st ? renderDetail(m, st) : ''}
  </li>`;
}

function render() {
  const list = filtered();
  $('#count').textContent = `${list.length} ${list.length === 1 ? 'character' : 'characters'}`;
  $('#roster').innerHTML = list.length
    ? list.map(renderRow).join('')
    : state.sort === 'enchants'
      ? '<li class="empty"><strong>No missing enchants.</strong>Everyone here is fully enchanted.</li>'
      : '<li class="empty"><strong>No characters match.</strong>Try another class or clear the search.</li>';
}

function renderEmpty() {
  $('#roster').innerHTML = `<li class="empty">
    <strong>No roster data yet.</strong>
    Run the “Fetch roster” workflow in the repo’s Actions tab. The page fills in once it has finished.
  </li>`;
  $('.controls').hidden = true;
  $('.composition').hidden = true;
}

function bind() {
  document.querySelectorAll('.segmented button').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.view = btn.dataset.view;
      document.querySelectorAll('.segmented button').forEach((b) => b.setAttribute('aria-pressed', b === btn));
      renderComposition();
      render();
    })
  );
  $('#search').addEventListener('input', (e) => { state.search = e.target.value; render(); });
  $('#class-filter').addEventListener('change', (e) => { state.classId = e.target.value; render(); });
  $('#sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
  const toggle = (row) => {
    const slug = row.dataset.slug;
    // Only one character open at a time
    state.open = state.open === slug ? null : slug;
    render();
    $(`.row[data-slug="${CSS.escape(slug)}"]`)?.focus();
  };
  $('#roster').addEventListener('click', (e) => {
    // Icon links open Wowhead instead of expanding the row
    if (e.target.closest('a')) return;
    const row = e.target.closest('.row[data-slug]');
    if (row) toggle(row);
  });
  $('#roster').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('.row[data-slug]');
    if (!row || e.target !== row) return;
    e.preventDefault();
    toggle(row);
  });
}

async function init() {
  bind();
  try {
    const res = await fetch('data/roster.json', { cache: 'no-store' });
    data = await res.json();
  } catch {
    $('#roster').innerHTML = '<li class="empty"><strong>Could not load roster data.</strong>Check that data/roster.json exists in the repo.</li>';
    return;
  }

  if (!data.members?.length) return renderEmpty();

  data.members.forEach((m) => (m._stats = stats(m)));

  document.title = `${data.guild.name} roster`;
  $('#guild-name').textContent = data.guild.name;
  const updated = new Date(data.updatedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  $('#guild-meta').textContent = `Updated ${updated}.`;

  const classIds = [...new Set(data.members.map((m) => m.classId))].sort((a, b) => CLASSES[a]?.name.localeCompare(CLASSES[b]?.name));
  $('#class-filter').insertAdjacentHTML('beforeend', classIds.map((id) => `<option value="${id}">${CLASSES[id]?.name}</option>`).join(''));

  renderComposition();
  render();
}

init();
