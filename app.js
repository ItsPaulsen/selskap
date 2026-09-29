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
  // Blizzard has no gear for characters that haven't logged in for a long time; skip them
  if (!m.gear) return false;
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

// Armory layout: two columns around the character, all weapons under the wrist.
// Empty weapon slots (no off hand, no relic) are left out.
const PAPERDOLL = {
  left: ['HEAD', 'NECK', 'SHOULDER', 'BACK', 'CHEST', 'WRIST'],
  weapons: ['MAIN_HAND', 'OFF_HAND', 'RANGED'],
  right: ['HANDS', 'WAIST', 'LEGS', 'FEET', 'FINGER_1', 'FINGER_2', 'TRINKET_1', 'TRINKET_2'],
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
    <div class="doll-col left">${col(PAPERDOLL.left)}<div class="weapons">${col(PAPERDOLL.weapons.filter((k) => st.bySlot[k]))}</div></div>
    <div class="doll-figure">${figure}</div>
    <div class="doll-col right">${col(PAPERDOLL.right)}</div>
  </div></div>`;
}

function renderRow(m) {
  const cls = CLASSES[m.classId] || { name: 'Unknown', color: '#666' };
  const st = m._stats;
  const open = state.open === m.slug;
  // Class is left out: the name color and spec icon already say it (still searchable)
  // The spec icon says the spec (name and talent points on hover); item level below the name
  const sub = m.ilvl ? `<span class="sub"><b>${m.ilvl}</b> ilvl</span>` : '';
  const specTitle = m.spec ? `${m.spec.name.replace(' Combat', '')}: ${m.spec.trees}` : cls.name;
  // Spec icon, falling back to the class icon when the spec is unknown
  const specIcon = SPEC_ICONS[m.classId]?.[m.spec?.name] || `classicon_${cls.name.toLowerCase()}`;

  return `<li>
    <div class="row" data-slug="${esc(m.slug)}" role="button" tabindex="0" aria-expanded="${open}">
      <span class="spec-icon" title="${esc(specTitle)}" style="background-image:url('${ICON_URL(specIcon)}')"></span>
      <span class="who"><span class="name" style="color:${cls.color}">${esc(m.name)}</span>${sub}</span>
      <div class="strip-wrap"><div class="strip">${renderStrip(st)}</div></div>
    </div>
    ${open ? renderDetail(m, st) : ''}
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

// Accordion slide, same timing as the design system's --motion-default
const MOTION = { duration: 150, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' };
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const rowFor = (slug) => $(`.row[data-slug="${CSS.escape(slug)}"]`);

async function collapse(slug) {
  const row = slug && rowFor(slug);
  if (!row) return;
  row.setAttribute('aria-expanded', 'false');
  const detail = row.nextElementSibling;
  await slide(detail, 'close');
  detail?.remove();
}

async function expand(slug) {
  const row = rowFor(slug);
  const m = data.members.find((x) => x.slug === slug);
  if (!row || !m) return;
  // Decode the full-body render first so it doesn't stutter mid-slide (give up after 400ms)
  if (m.render) {
    const img = new Image();
    img.src = m.render;
    await Promise.race([img.decode().catch(() => {}), new Promise((r) => setTimeout(r, 400))]);
  }
  row.setAttribute('aria-expanded', 'true');
  row.insertAdjacentHTML('afterend', renderDetail(m, m._stats));
  await slide(row.nextElementSibling, 'open');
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
  // Opening/closing only touches the two affected rows, never the whole list,
  // and both slides run at the same time
  let animating = false;
  const toggle = async (row) => {
    if (animating) return;
    animating = true;
    const slug = row.dataset.slug;
    const prev = state.open;
    state.open = prev === slug ? null : slug;
    // No re-render, so the clicked row keeps focus on its own (a focus() here scrolled/jumped)
    await Promise.all([collapse(prev), state.open && expand(state.open)]);
    animating = false;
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

// Wowhead has no setting for these tooltip lines, so strip them when a tooltip is drawn
const TOOLTIP_JUNK = [/<br>Durability \d+ \/ \d+/g, /Requires Level (<!--rlvl-->)?\d+<br>/g];
function cleanTooltips() {
  new MutationObserver(() => {
    document.querySelectorAll('.wowhead-tooltip td').forEach((td) => {
      const html = td.innerHTML;
      const cleaned = TOOLTIP_JUNK.reduce((h, re) => h.replace(re, ''), html);
      if (cleaned !== html) td.innerHTML = cleaned;
    });
  }).observe(document.body, { childList: true, subtree: true });
}

async function init() {
  cleanTooltips();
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
