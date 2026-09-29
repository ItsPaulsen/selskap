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

const state = { search: '', classId: '', sort: 'ilvl', open: null };
let data = null;
let config = {};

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
  const missingSlots = REAL_SLOTS.filter(([s]) => needsEnchant(bySlot[s])).map(([, label]) => label);
  const pieces = m.gear.map((g) => g.id).join(':');
  return { bySlot, missing: missingSlots.length, missingSlots, pieces };
}

function inView(m) {
  if (m.level < (data.gearMinLevel || 60)) return false;
  // Blizzard has no gear for characters that haven't logged in for a long time; skip them
  if (!m.gear) return false;
  // Only the raid team for now (the Raiders / Max level tabs were removed)
  return m.rank <= RAIDER_MAX_RANK;
}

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
  // When sorting by missing enchants, only show the ones that have something to fix
  if (state.sort === 'enchants' && !m._stats?.missing) return false;
  return true;
}

// Norwegian alphabet order, so Æ, Ø and Å come after Z ("Navn (A–Å)")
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

// Matching items for one character: all item words in one item (e.g. "dragonstalker
// helm"), or, if no single item has them all, any of them. Class and spec words are
// skipped, so "rogue duskwraith" highlights by "duskwraith".
function itemHits(m) {
  if (!itemWords.length) return null;
  const own = [CLASSES[m.classId]?.name, m.spec?.name].join(' ').toLowerCase();
  const words = itemWords.filter((t) => !own.includes(t));
  const names = (m.gear || []).map((g) => [g, g.name.toLowerCase()]);
  const all = names.filter(([, n]) => words.every((w) => n.includes(w)));
  const hits = words.length && all.length ? all : names.filter(([, n]) => words.some((w) => n.includes(w)));
  return new Set(hits.map(([g]) => g));
}

function filtered() {
  let list = data.members.filter((m) => matches(m) && (!state.classId || String(m.classId) === state.classId));

  const s = (m) => m._stats || { missing: 0 };
  const sorters = {
    name: byName,
    ilvl: (a, b) => (b.ilvl || 0) - (a.ilvl || 0) || byName(a, b),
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
    const warn = needsEnchant(item);
    const hit = hits?.has(item) ? ' is-hit' : '';
    return `<i class="icon q-${item.quality}${warn ? ' no-ench' : ''}${hit}"${iconStyle(item)}></i>`;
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

// Warcraft Logs character page. The host is in config.json (sod. for Living Flame),
// so switching to WoW Forever is a config change.
function logsLink(m) {
  if (!config.warcraftlogs || !config.region || !config.realm) return '';
  const url = `${config.warcraftlogs}/character/${config.region}/${config.realm}/${encodeURIComponent(m.name.toLowerCase())}`;
  return `<a class="logs-link logs-link--row" href="${url}" target="_blank" rel="noopener" aria-label="Warcraft Logs (opens in a new tab)">Logs${tabler('externalLink', 'logs-link__icon')}</a>`;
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
  </div>${officerNewItems(m)}</div>`;
}

// Spec icon, falling back to the class icon when the spec is unknown
const specIcon = (m) => SPEC_ICONS[m.classId]?.[m.spec?.name] || `classicon_${(CLASSES[m.classId]?.name || 'unknown').toLowerCase()}`;

function renderRow(m) {
  // Searching for an item: highlight it in the strip and dim the rest
  const hits = itemHits(m);
  const cls = CLASSES[m.classId] || { name: 'Unknown', color: '#666' };
  const st = m._stats;
  const open = state.open === m.slug;
  // Class is left out: the name color and spec icon already say it (still searchable)
  // The spec icon says the spec (name and talent points on hover); item level below the name
  const sub = `<span class="sub">${[m.ilvl && `<b>${m.ilvl}</b> ilvl`, ...officerBits(m)].filter(Boolean).join(' · ')}</span>`;
  const specTitle = m.spec ? `${m.spec.name.replace(' Combat', '')}: ${m.spec.trees}` : cls.name;

  return `<li>
    <div class="row" data-slug="${esc(m.slug)}" role="button" tabindex="0" aria-expanded="${open}">
      <span class="spec-icon" title="${esc(specTitle)}" style="background-image:url('${ICON_URL(specIcon(m))}')"></span>
      <span class="who"><span class="name" style="color:${cls.color}">${esc(m.name)}</span>${sub}</span>
      <div class="strip-wrap" aria-hidden="true"><div class="strip${hits ? ' is-searching' : ''}">${renderStrip(st, hits)}</div></div>
      ${logsLink(m)}
      ${tabler('chevron', 'row__chevron')}
    </div>
    ${open ? renderDetail(m, st) : ''}
  </li>`;
}

function render() {
  updateItemWords();
  const list = filtered();
  // The red missing-enchant marks under the gear only show when sorting by them
  $('#roster').classList.toggle('show-enchants', state.sort === 'enchants');
  $('#roster').innerHTML = list.length
    ? list.map(renderRow).join('')
    : state.sort === 'enchants'
      ? '<li class="empty"><strong>No missing enchants.</strong>Everyone here is fully enchanted.</li>'
      : '<li class="empty"><strong>Ingen treff 😕</strong></li>';
}

function renderEmpty() {
  $('#roster').innerHTML = `<li class="empty">
    <strong>No roster data yet.</strong>
    Run the “Fetch roster” workflow in the repo’s Actions tab. The page fills in once it has finished.
  </li>`;
  $('.controls').hidden = true;
}

// Lock page scroll while a modal (the password dialog, the sheet) is open, padding by
// the scrollbar's width (0 with overlay scrollbars) so the layout stays put
function lockScroll(dialog) {
  const root = document.documentElement;
  const bar = innerWidth - root.clientWidth;
  root.style.paddingRight = bar ? `${bar}px` : '';
  // Positioned-to-the-viewport things (the lock button) need the same offset
  root.style.setProperty('--scrollbar-comp', `${bar}px`);
  root.classList.add('is-locked');
  dialog.addEventListener('close', () => {
    root.classList.remove('is-locked');
    root.style.paddingRight = '';
    root.style.removeProperty('--scrollbar-comp');
  }, { once: true });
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

// Opening/closing only touches the two affected rows, never the whole list,
// and both slides run at the same time
let animating = false;
async function toggle(slug) {
  if (animating) return;
  animating = true;
  const prev = state.open;
  state.open = prev === slug ? null : slug;
  // No re-render, so the clicked row keeps focus on its own (a focus() here scrolled/jumped)
  await Promise.all([collapse(prev), state.open && expand(state.open)]);
  animating = false;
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
  externalLink: '<path d="M12 6h-6a2 2 0 0 0 -2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-6"/><path d="M11 13l9 -9"/><path d="M15 4h5v5"/>',
  sortAscending: '<path d="M4 6l7 0"/><path d="M4 12l7 0"/><path d="M4 18l9 0"/><path d="M15 9l3 -3l3 3"/><path d="M18 6l0 12"/>',
  check: '<path d="M5 12l5 5l10 -10"/>',
  x: '<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>',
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
}

function bind() {
  const search = $('#search');
  // Short placeholder on phones (the aria-label keeps the full text); same 640px breakpoint as the CSS
  const phone = matchMedia('(max-width: 639px)');
  const fullPlaceholder = search.placeholder;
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
  $('[data-search-clear]').addEventListener('click', () => { search.value = ''; setSearch(''); search.focus(); });
  $('#roster').addEventListener('click', (e) => {
    // Gear links in the open view go to Wowhead instead of closing the row
    if (e.target.closest('a')) return;
    const row = e.target.closest('.row[data-slug]');
    if (row) toggle(row.dataset.slug);
  });
  $('#roster').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('.row[data-slug]');
    if (!row || e.target !== row) return;
    e.preventDefault();
    toggle(row.dataset.slug);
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
  // CSS animations keep their clock running in a background tab; pause the fog there
  const fog = $('.fog');
  const syncFog = () => fog?.classList.toggle('is-paused', document.hidden);
  document.addEventListener('visibilitychange', syncFog);
  syncFog();
  bind();
  try {
    const [res, cfg] = await Promise.all([
      fetch('data/roster.json', { cache: 'no-store' }),
      // Public site settings (realm, region, Warcraft Logs host); no secrets in it
      fetch('config.json', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
    ]);
    data = await res.json();
    config = cfg;
  } catch {
    $('#roster').innerHTML = '<li class="empty"><strong>Could not load roster data.</strong>Check that data/roster.json exists in the repo.</li>';
    return;
  }

  if (!data.members?.length) return renderEmpty();

  data.members.forEach((m) => (m._stats = stats(m)));

  document.title = `${data.guild.name} – medlemmer`;
  $('#guild-name').textContent = data.guild.name;
  // Norwegian: "Oppdatert 29. sep. kl. 12:31"
  const at = new Date(data.updatedAt);
  const day = at.toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' });
  const time = at.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
  $('#guild-meta').textContent = `Oppdatert ${day} kl. ${time}`;

  const classIds = [...new Set(data.members.map((m) => m.classId))].sort((a, b) => CLASSES[a]?.name.localeCompare(CLASSES[b]?.name));
  classChips(classIds);
  sortMenu();
  officerInit();
  render();
}

// The same for everyone; officer insights live in the summary card, not here
function sortMenu() {
  menu($('#sort-menu'), {
    label: 'Sorter etter',
    value: state.sort,
    compactIcon: 'sortAscending',
    options: [
      { value: 'ilvl', label: 'Item level' },
      { value: 'enchants', label: 'Mangler enchant' },
      { value: 'name', label: 'Navn (A–Å)' },
    ],
    // The enchant sort hides fully enchanted characters, so recount the chips
    onChange: (v) => { state.sort = v; drawChips(); render(); },
  });
}

// ── Officer mode ───────────────────────────────────────────────────────────
// Last login and gear progress live in data/officer.enc.json, encrypted by the fetch
// script with OFFICER_PASSWORD (see scripts/officer.mjs). The password is asked for
// here and the file is decrypted in the browser; it's remembered for this tab only.
let officer = null; // { slug: { lastLogin, ilvlExact, ilvl7, ilvl30, upgrades7, upgrades30, newItems, since } }
let officerDays = { 7: 0, 30: 0 }; // how many days of history each window really reaches
const off = (m) => officer?.[m.slug] || {};
const STALE_DAYS = 14;

async function decryptOfficer(password) {
  const box = await (await fetch('data/officer.enc.json', { cache: 'no-store' })).json();
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: unb64(box.salt), iterations: box.iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
  );
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.data));
  // { stats, days7, days30 }
  return JSON.parse(new TextDecoder().decode(plain));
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

// Extra bit on the row's ilvl line: the 30-day ilvl change when there is one (last
// login lives in the officer card's lists)
function officerBits(m) {
  if (!officer) return [];
  const o = off(m);
  const bits = [];
  if (o.ilvl30) bits.push(`<span class="${o.ilvl30 > 0 ? 'is-up' : 'is-down'}" title="Endring i item level siden ${o.since}">${o.ilvl30 > 0 ? '+' : ''}${o.ilvl30}</span>`);
  return bits;
}

// Summary card above the roster: activity and gear progress for the raid team
function renderOfficerSummary() {
  const box = $('#officer-summary');
  box.hidden = !officer;
  if (!officer) return;
  // Each tile is the number of characters in its list, and opens that list (an empty
  // one says so)
  const tile = (key, cls = '') => {
    const n = officerList(key).length;
    return `<button class="stat" type="button" data-list="${key}">
      <span class="stat__label">${OFFICER_LISTS[key].title}</span><span class="stat__value ${n ? cls : 'is-zero'}">${n}</span>
    </button>`;
  };
  box.innerHTML = `
    <h2 class="officer-card__title">Offisersoversikt</h2>
    <div class="stats">
      ${tile('behind', 'is-stale')}
      ${tile('weak', 'is-stale')}
      ${tile('enchants', 'is-stale')}
      ${tile('stale', 'is-stale')}
    </div>`;
}

// ── Officer lists (the sheet) ──────────────────────────────────────────────
const ago = (days) => Date.now() - days * 864e5;
const newestLogin = (a, b) => (off(b).lastLogin || 0) - (off(a).lastLogin || 0);
const loginValue = (m) => {
  const o = off(m);
  const stale = o.lastLogin < ago(STALE_DAYS);
  return `<span class="${stale ? 'is-stale' : ''}" title="Sist innlogget ${new Date(o.lastLogin).toLocaleString('nb-NO')}">${since(o.lastLogin)}</span>`;
};
const exact = (n) => n.toFixed(2);

// Which raiders each tile counts, in what order the sheet lists them, and what each
// row shows under the name (sub) and on the right (value)
const isStale = (o) => o.lastLogin && o.lastLogin < ago(STALE_DAYS);
// "Well below" the team, in item levels (config.json, so it can be tuned without code)
const behindBy = () => config.behindIlvl ?? 3;
// Median exact item level of the active raiders: a few very geared players don't pull
// it up the way they would an average
function teamMedian() {
  const v = data.members.filter((m) => inView(m) && !isStale(off(m)) && off(m).ilvlExact != null).map((m) => off(m).ilvlExact).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}
const gap = (m, median) => off(m).ilvlExact - median;
// "Well below" the character's own average, for a single slot (config.json)
const weakBy = () => config.weakSlotIlvl ?? 10;
// Equipped items far below the character's own exact average, weakest first
const weakSlots = (m) => {
  const avg = off(m).ilvlExact;
  if (avg == null || !m._stats) return [];
  return REAL_SLOTS.map(([slot, label]) => ({ label, item: m._stats.bySlot[slot] }))
    .filter(({ item }) => item?.ilvl != null && item.ilvl <= avg - weakBy())
    .sort((a, b) => a.item.ilvl - b.item.ilvl);
};
// While history is younger than the window, say how much there is
const days = (n) => `${n} ${n === 1 ? 'dag' : 'dager'}`;
const young = (n) => (officerDays[n] < n ? ` Bygger på ${days(officerDays[n])} med historikk så langt.` : '');

const OFFICER_LISTS = {
  // Not progressing and behind the team (upgrades = slots that got a new item with a
  // higher item level, see scripts/officer.mjs): bad luck is fine when you're already geared,
  // not when you're far behind (the inactive are listed on their own)
  behind: {
    title: 'Henger etter',
    desc: (median) => `Ingen oppgraderinger de siste 7 dagene og minst ${behindBy()} item level under medianen${median != null ? ` (${exact(median)})` : ''}. Inaktive spillere er ikke med.${young(7)}`,
    pick: (o, median) => median != null && o.upgrades7 === 0 && !isStale(o) && o.ilvlExact != null && o.ilvlExact <= median - behindBy(),
    // Furthest behind first
    sort: (a, b, median) => gap(a, median) - gap(b, median) || byName(a, b),
    sub: (m) => [`<b>${exact(off(m).ilvlExact)}</b> ilvl`, off(m).lastLogin && `sist innlogget ${since(off(m).lastLogin)}`].filter(Boolean).join(' · '),
    value: (m, median) => `<span class="is-down">${exact(gap(m, median)).replace('-', '−')}</span>`,
  },
  // Longest gone first
  // Where someone lags: slots far below their own average
  weak: {
    title: 'Svake slots',
    desc: () => `Items minst ${weakBy()} item level under karakterens eget snitt. Inaktive spillere er ikke med.`,
    pick: (o, _median, m) => !isStale(o) && weakSlots(m).length > 0,
    // Most weak slots first, then the weakest item
    sort: (a, b) => weakSlots(b).length - weakSlots(a).length || weakSlots(a)[0].item.ilvl - weakSlots(b)[0].item.ilvl || byName(a, b),
    sub: (m) => weakSlots(m).map(({ label, item }) => `${label} <b>${item.ilvl}</b>`).join(' · '),
    value: (m) => `<span class="is-down">${weakSlots(m).length}</span>`,
  },
  enchants: {
    title: 'Mangler enchant',
    desc: () => 'Slots som kan enchantes, men ikke er det. Inaktive spillere er ikke med.',
    pick: (o, _median, m) => !isStale(o) && m._stats?.missing > 0,
    sort: (a, b) => b._stats.missing - a._stats.missing || byName(a, b),
    sub: (m) => m._stats.missingSlots.join(' · '),
    value: (m) => `<span class="is-down">${m._stats.missing}</span>`,
  },
  // Just the names (in class colour) and how long they've been gone
  stale: { title: 'Inaktive', empty: 'Ingen inaktive.', desc: () => `Ikke logget inn på ${STALE_DAYS} dager eller mer.`, pick: isStale, sort: (a, b) => newestLogin(b, a), compact: true, value: loginValue },
};
const officerList = (key) => {
  const list = OFFICER_LISTS[key];
  const median = teamMedian();
  return data.members.filter((m) => inView(m) && list.pick(off(m), median, m)).sort((a, b) => list.sort(a, b, median));
};

function openOfficerSheet(key) {
  const sheet = $('#officer-sheet');
  const list = OFFICER_LISTS[key];
  const members = officerList(key);
  const median = teamMedian();
  sheet.querySelector('.sheet__title').innerHTML = `${list.title}<span class="sheet__count">${members.length}</span>`;
  // What the list means, when that isn't obvious from the title
  const desc = sheet.querySelector('.sheet__desc');
  desc.hidden = !list.desc;
  desc.textContent = list.desc?.(median) || '';
  // Info only: the rows aren't links or buttons
  sheet.querySelector('.sheet-list').innerHTML = members.length ? members.map((m) => `<li class="sheet-row${list.compact ? ' sheet-row--compact' : ''}">
    ${list.compact ? '' : `<span class="spec-icon" style="background-image:url('${ICON_URL(specIcon(m))}')"></span>`}
    <span class="who"><span class="name" style="color:${CLASSES[m.classId]?.color}">${esc(m.name)}</span>${list.compact ? '' : `<span class="sub">${list.sub(m)}</span>`}</span>
    <span class="sheet-row__value">${list.value(m, median)}</span>
  </li>`).join('') : list.empty ? `<li class="sheet-empty">${list.empty}</li>` : '';
  const viewport = sheet.querySelector('.sheet__scroll');
  viewport.scrollTop = 0;
  lockScroll(sheet);
  sheet.showModal();
  // As in the design system: park focus on the scrolling viewport, so no button shows a
  // stray ring on open and the arrow keys scroll the list
  viewport.tabIndex = -1;
  viewport.focus({ preventScroll: true });
}

function officerSheetInit() {
  const sheet = $('#officer-sheet');
  sheet.querySelector('[data-sheet-close]').innerHTML = tabler('x', 'sheet__close-icon');
  $('#officer-summary').addEventListener('click', (e) => {
    const opener = e.target.closest('[data-list]');
    if (opener) openOfficerSheet(opener.dataset.list);
  });
  sheet.addEventListener('click', (e) => {
    if (e.target.closest('[data-sheet-close]')) return sheet.close();
    // Backdrop click: the target is the <dialog> itself, outside its box
    if (e.target === sheet) {
      const r = sheet.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) sheet.close();
    }
  });
  scrollArea(sheet.querySelector('[data-scroll-area]'));
}

// In the open view: items gained in the last 30 days
function officerNewItems(m) {
  // Upgrades first, then the rest of what's new
  const items = officer && off(m).newItems?.toSorted((a, b) => (b.upgrade ? 1 : 0) - (a.upgrade ? 1 : 0));
  if (!items?.length) return '';
  const link = (g) => `<a class="icon q-${g.quality}"${iconStyle(g)} href="${WOWHEAD_URL(g.id)}" target="_blank" rel="noopener" aria-label="${esc(g.name)}${g.upgrade ? ' (oppgradering)' : ''}"></a>`;
  return `<div class="officer-new"><span class="officer-new__label">Nytt siden ${esc(off(m).since)}</span>${items.map(link).join('')}</div>`;
}

function officerInit() {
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
    officerDays = { 7: payload?.days7 ?? 0, 30: payload?.days30 ?? 0 };
    document.body.classList.toggle('is-officer', Boolean(payload));
    // The corner button turns from lock (log in) to logout; CSS swaps the icon
    document.documentElement.classList.toggle('is-unlocked', Boolean(payload));
    btn.setAttribute('aria-label', payload ? 'Logg ut av offisersvisning' : 'Offisersvisning');
    renderOfficerSummary();
    render();
  };
  // The password and the decrypted officer data, for this tab only: a reload then shows officer
  // mode straight away instead of after the (deliberately slow) key derivation
  const remember = (pw, payload) => {
    try {
      if (pw) {
        sessionStorage.setItem('officer-pw', pw);
        sessionStorage.setItem('officer-data', JSON.stringify(payload));
      } else {
        sessionStorage.removeItem('officer-pw');
        sessionStorage.removeItem('officer-data');
      }
    } catch { /* storage blocked */ }
  };

  officerSheetInit();
  // Logging out asks first
  const logout = $('#officer-logout');
  logout.querySelector('[data-cancel]').addEventListener('click', () => logout.close());
  logout.querySelector('form').addEventListener('submit', () => {
    // method="dialog" closes it; focus goes back to the corner button, now the lock
    remember(null);
    setMode(null);
  });
  btn.addEventListener('click', () => {
    if (officer) {
      lockScroll(logout);
      logout.showModal();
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
      const payload = await decryptOfficer(input.value);
      remember(input.value, payload);
      dialog.close();
      // The dialog hands focus back to the button, which would show its ring after Enter
      btn.blur();
      setMode(payload);
    } catch {
      error.hidden = false;
      input.select();
    }
  });

  // Same tab, already unlocked: stay unlocked across reloads. Show the cached data before
  // the first render, then decrypt the current file to pick up a newer fetch
  let saved = null;
  let cached = null;
  try {
    saved = sessionStorage.getItem('officer-pw');
    cached = JSON.parse(sessionStorage.getItem('officer-data'));
  } catch { /* storage blocked or bad JSON */ }
  if (!saved) return;
  if (cached) setMode(cached);
  decryptOfficer(saved)
    .then((payload) => {
      remember(saved, payload);
      if (JSON.stringify(payload) !== JSON.stringify(cached)) setMode(payload);
    })
    // Password changed since (or the file is gone): back to locked
    .catch(() => {
      remember(null);
      setMode(null);
    });
}

init();
