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
const REAL_SLOTS = SLOTS.filter(Boolean);
const ENCHANTABLE = new Set(['HEAD', 'SHOULDER', 'BACK', 'CHEST', 'WRIST', 'HANDS', 'LEGS', 'FEET', 'MAIN_HAND', 'OFF_HAND']);

const state = { view: 'max', search: '', classId: '', sort: 'name', open: new Set() };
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
  const epics = REAL_SLOTS.filter(([s]) => ['EPIC', 'LEGENDARY'].includes(bySlot[s]?.quality)).length;
  const missing = REAL_SLOTS.filter(([s]) => needsEnchant(bySlot[s])).length;
  return { bySlot, epics, missing, total: REAL_SLOTS.length };
}

function rankName(rank) {
  return data.rankNames?.[rank] ?? `Rank ${rank}`;
}

function filtered() {
  const max = data.gearMinLevel || 60;
  const q = state.search.trim().toLowerCase();
  let list = data.members.filter((m) => {
    if (state.view === 'max' && m.level < max) return false;
    if (state.view === 'leveling' && m.level >= max) return false;
    if (state.classId && String(m.classId) !== state.classId) return false;
    if (q && !m.name.toLowerCase().includes(q)) return false;
    return true;
  });

  const s = (m) => m._stats || { epics: -1, missing: -1 };
  const sorters = {
    name: (a, b) => a.name.localeCompare(b.name),
    epics: (a, b) => s(b).epics - s(a).epics || a.name.localeCompare(b.name),
    enchants: (a, b) => s(b).missing - s(a).missing || a.name.localeCompare(b.name),
    level: (a, b) => b.level - a.level || a.name.localeCompare(b.name),
    rank: (a, b) => a.rank - b.rank || a.name.localeCompare(b.name),
  };
  return list.sort(sorters[state.sort]);
}

function renderComposition() {
  const max = data.gearMinLevel || 60;
  const maxed = data.members.filter((m) => m.level >= max);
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
    if (!item) return `<i title="${label}: empty"></i>`;
    const warn = needsEnchant(item);
    const title = `${label}: ${item.name}${warn ? ' (no enchant)' : ''}`;
    return `<i class="q-${item.quality}${warn ? ' no-ench' : ''}" title="${esc(title)}"></i>`;
  }).join('');
}

function renderDetail(m, st) {
  const rows = REAL_SLOTS.map(([key, label]) => {
    const item = st.bySlot[key];
    if (!item) return `<tr><td>${label}</td><td class="ench">Empty</td><td></td><td></td></tr>`;
    const ench = item.enchant
      ? `<span class="ench">${esc(item.enchant)}</span>`
      : needsEnchant(item) ? '<span class="ench missing">No enchant</span>' : '';
    const runes = item.runes?.length ? `<span class="runes">${esc(item.runes.join(', '))}</span>` : '';
    return `<tr>
      <td>${label}</td>
      <td><a class="t-${item.quality}" href="https://www.wowhead.com/classic/item=${item.id}" target="_blank" rel="noopener">${esc(item.name)}</a></td>
      <td>${ench}</td>
      <td>${runes}</td>
    </tr>`;
  }).join('');
  return `<div class="detail"><div class="detail-wrap"><table>${rows}</table></div></div>`;
}

function renderRow(m) {
  const cls = CLASSES[m.classId] || { name: 'Unknown', color: '#666' };
  const st = m._stats;
  const open = state.open.has(m.slug);
  const sub = `${m.level < (data.gearMinLevel || 60) ? `Level ${m.level} ` : ''}${cls.name}, ${esc(rankName(m.rank))}`;

  let middle, right = '';
  if (st) {
    middle = `<div class="strip">${renderStrip(st)}</div>`;
    right = `<div class="stats">
      <span><b>${st.epics}</b>/${st.total} epic</span>
      <span class="${st.missing ? 'bad' : ''}"><b>${st.missing}</b> missing enchants</span>
    </div>`;
  } else if (m.level >= (data.gearMinLevel || 60)) {
    middle = '<span class="level-only">No gear data. The character may not have logged in recently.</span>';
  } else {
    const pct = Math.round((m.level / (data.gearMinLevel || 60)) * 100);
    middle = `<div class="level-bar" title="Level ${m.level}"><span style="width:${pct}%"></span></div>`;
  }

  const canOpen = Boolean(st);
  return `<li>
    <button class="row" type="button" data-slug="${esc(m.slug)}" ${canOpen ? `aria-expanded="${open}"` : 'disabled'}>
      <span class="stripe" style="background:${cls.color}"></span>
      <span class="who"><span class="name">${esc(m.name)}</span><span class="sub">${sub}</span></span>
      ${middle}
      ${right}
    </button>
    ${open && st ? renderDetail(m, st) : ''}
  </li>`;
}

function render() {
  const list = filtered();
  $('#count').textContent = `${list.length} ${list.length === 1 ? 'character' : 'characters'}`;
  $('#roster').innerHTML = list.length
    ? list.map(renderRow).join('')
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
      render();
    })
  );
  $('#search').addEventListener('input', (e) => { state.search = e.target.value; render(); });
  $('#class-filter').addEventListener('change', (e) => { state.classId = e.target.value; render(); });
  $('#sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
  $('#roster').addEventListener('click', (e) => {
    const row = e.target.closest('.row');
    if (!row || row.disabled) return;
    const slug = row.dataset.slug;
    state.open.has(slug) ? state.open.delete(slug) : state.open.add(slug);
    render();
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
  $('#guild-meta').textContent = `${data.guild.realm}, ${data.guild.faction}. Updated ${updated}.`;

  const classIds = [...new Set(data.members.map((m) => m.classId))].sort((a, b) => CLASSES[a]?.name.localeCompare(CLASSES[b]?.name));
  $('#class-filter').insertAdjacentHTML('beforeend', classIds.map((id) => `<option value="${id}">${CLASSES[id]?.name}</option>`).join(''));

  renderComposition();
  render();
}

init();
