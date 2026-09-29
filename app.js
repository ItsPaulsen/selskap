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

// Slot order in the gear strip. null = small visual gap between groups.
const SLOTS = [
  ['HEAD', 'Head'], ['NECK', 'Neck'], ['SHOULDER', 'Shoulders'], ['BACK', 'Back'],
  ['CHEST', 'Chest'], ['WRIST', 'Wrist'], ['HANDS', 'Hands'], ['WAIST', 'Waist'],
  ['LEGS', 'Legs'], ['FEET', 'Feet'], null,
  ['FINGER_1', 'Ring 1'], ['FINGER_2', 'Ring 2'], ['TRINKET_1', 'Trinket 1'], ['TRINKET_2', 'Trinket 2'], null,
  ['MAIN_HAND', 'Main hand'], ['OFF_HAND', 'Off hand'], ['RANGED', 'Ranged'],
];
const ICON_URL = (icon) => `https://render.worldofwarcraft.com/classic-eu/icons/56/${icon}.jpg`;
const iconStyle = (item) => (item.icon ? ` style="background-image:url('${ICON_URL(esc(item.icon))}')"` : '');
const WOWHEAD_URL = (id) => `https://www.wowhead.com/classic/item=${id}`;
// Tells Wowhead's tooltip which enchant the item has
const whData = (item) => (item.enchantId ? ` data-wowhead="ench=${item.enchantId}"` : '');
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
  return { bySlot, missing };
}

function inView(m) {
  if (m.level < (data.gearMinLevel || 60)) return false;
  return state.view !== 'raiders' || m.rank <= RAIDER_MAX_RANK;
}

function filtered() {
  const q = state.search.trim().toLowerCase();
  let list = data.members.filter((m) => {
    if (!inView(m)) return false;
    if (state.classId && String(m.classId) !== state.classId) return false;
    if (q && !m.name.toLowerCase().includes(q)) return false;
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
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);

  $('#comp-bar').innerHTML = entries
    .map(([id, n]) => `<span style="width:${(n / maxed.length) * 100}%;background:${CLASSES[id]?.color || '#666'}" title="${CLASSES[id]?.name}: ${n}"></span>`)
    .join('');
  $('#comp-legend').innerHTML = entries
    .map(([id, n]) => `<li><span class="dot" style="background:${CLASSES[id]?.color}"></span>${CLASSES[id]?.name}<b>${n}</b></li>`)
    .join('');
}

function renderStrip(st) {
  return SLOTS.map((slot) => {
    if (!slot) return '<span class="gap"></span>';
    const [key, label] = slot;
    const item = st.bySlot[key];
    if (!item) return `<i class="icon" title="${label}: empty"></i>`;
    const warn = needsEnchant(item);
    // Wowhead's script turns links to wowhead.com into hover tooltips
    return `<a class="icon q-${item.quality}${warn ? ' no-ench' : ''}"${iconStyle(item)} href="${WOWHEAD_URL(item.id)}"${whData(item)} target="_blank" rel="noopener" aria-label="${esc(`${label}: ${item.name}`)}"></a>`;
  }).join('');
}

function renderDetail(m, st) {
  // No slot labels: the icon says it all. Empty slots are left out.
  const rows = REAL_SLOTS.map(([key]) => {
    const item = st.bySlot[key];
    if (!item) return '';
    const ench = item.enchant
      ? `<span class="ench">${esc(item.enchant)}</span>`
      : needsEnchant(item) ? '<span class="ench missing">No enchant</span>' : '';
    return `<tr>
      <td><a class="item t-${item.quality}" href="${WOWHEAD_URL(item.id)}"${whData(item)} target="_blank" rel="noopener"><i class="q-${item.quality}"${iconStyle(item)}></i>${esc(item.name)}</a></td>
      <td>${ench}</td>
    </tr>`;
  }).join('');
  return `<div class="detail"><div class="detail-wrap"><table>${rows}</table></div></div>`;
}

function renderRow(m) {
  const cls = CLASSES[m.classId] || { name: 'Unknown', color: '#666' };
  const st = m._stats;
  const open = state.open === m.slug;
  const sub = m.spec
    ? `${cls.name} · <span title="${esc(m.spec.trees)}">${esc(m.spec.name.replace(' Combat', ''))}</span>`
    : cls.name;

  const middle = st
    ? `<div class="strip">${renderStrip(st)}</div>`
    : '<span class="level-only">No gear data. The character may not have logged in recently.</span>';

  const canOpen = Boolean(st);
  return `<li>
    <div class="row${canOpen ? '' : ' no-gear'}" ${canOpen ? `data-slug="${esc(m.slug)}" role="button" tabindex="0" aria-expanded="${open}"` : ''}>
      <span class="stripe" style="background:${cls.color}"></span>
      <span class="who"><span class="name">${esc(m.name)}</span><span class="sub">${sub}</span></span>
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
