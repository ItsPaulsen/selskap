// Item tooltips from Wowhead's tooltip service, cleaned for the site: both pages' desktop
// tooltip and touch item sheet draw what these return.

import { CLASSES } from './classes.mjs';
import { esc, SPINNER, showSheet } from './ui.mjs';

// Tooltip lines Wowhead's service has no setting for, stripped when a tooltip is drawn
const TOOLTIP_JUNK = [/<br>Durability \d+ \/ \d+/g, /Requires Level (<!--rlvl-->)?\d+<br>/g];

// ── Item sheet (touch screens) ─────────────────────────────────────────────
// Item tooltips come from Wowhead's tooltip service (what their own tooltip script uses),
// cleaned and with the worn set pieces marked. Desktop shows one beside the gear slot
// hovered or focused (itemTipInit); touch screens, which have no hover, a bottom sheet
export const touchOnly = matchMedia('(hover: none)');
const tooltipCache = new Map();

// game: config.json's wowhead, Wowhead's database for the game ("forever"); none is Classic
// with Season of Discovery's items (dataEnv 4)
export async function itemTooltip(id, params, game) {
  const db = game ? `${game}/tooltip/item/${id}?locale=0` : `classic/tooltip/item/${id}?dataEnv=4&locale=0`;
  const url = `https://nether.wowhead.com/${db}${params ? `&${params}` : ''}`;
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

// An item's page on Wowhead, in the game's database (config.json's wowhead; none is Classic)
export const itemUrl = (id, game) => `https://www.wowhead.com/${game || 'classic'}/item=${id}`;

// The tooltip's body: no name (the sheet's title has it; the desktop tooltip adds its own), durability,
// level requirement, sell price or drop source and chance, and no links inside (they'd go nowhere here).
// worn: the character's item IDs, for the set (Wowhead's service leaves that to the page).
// Returns { html, tag }: tag is the grey label Wowhead puts on the name's line ("SoD Phase 2"),
// or null, for whoever draws the name to put beside it
export function tooltipBody(html, worn, missing = false) {
  const tpl = document.createElement('template');
  let raw = TOOLTIP_JUNK.reduce((h, re) => h.replace(re, ''), html);
  // An item that should be enchanted and isn't: a red line where the enchant's green one goes
  // (Wowhead puts it straight before <!--ps-->), worded as the open view and the sort
  // A line break before it, unless what's before already ends the line: a neck's tooltip ends in
  // the slot's table there, and a break after it left an empty line
  if (missing) {
    const before = raw.slice(0, raw.indexOf('<!--ps-->')).replace(/<!--[\s\S]*?-->/g, '');
    const br = /<\/table>\s*$/.test(before) ? '' : '<br>';
    raw = raw.replace('<!--ps-->', `${br}<span class="item-tip__missing">Mangler enchant</span><!--ps-->`);
  }
  tpl.innerHTML = raw;
  const root = tpl.content;
  // The name, alone or in a small table with the label on its right
  const name = root.querySelector('b[class^="q"]');
  const nameTable = name?.closest('table[style*="inline-table"]');
  const tag = nameTable?.querySelector('th')?.textContent.trim() || null;
  (nameTable || name)?.remove();
  // Sell price and Wowhead's extras (Dropped by, Drop Chance) go: not what the gear is about here
  root.querySelectorAll('.whtt-sellprice, .whtt-extra').forEach((el) => el.remove());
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
// count, and the bonuses reached in green. Pieces are tagged <!--si{id}--> in the list, or
// with every item that counts as the piece, <!--si226943:226931--> (Forever's sets: the
// piece's other versions), so any of them worn lights it
const pieceIds = (tag) => (/^si\d+(:\d+)*$/.test(tag) ? tag.slice(2).split(':') : []);
function markSet(root, worn) {
  const pieces = [...root.querySelectorAll('.indent > span')];
  if (!pieces.length) return;
  const idsOf = (el) => pieceIds([...el.childNodes].find((n) => n.nodeType === Node.COMMENT_NODE && /^si\d/.test(n.data))?.data || '');
  let count = 0;
  for (const el of pieces) {
    if (!idsOf(el).some((id) => worn.has(id))) continue;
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

// ── Item sheet (touch screens) ─────────────────────────────────────────────
// The sheet (index.html's and loot.html's #item-sheet) for an item: the icon's look and the
// name in the title (a link to its Wowhead page, url, in a new tab), the tooltip in the body. pending: the tooltip ({ html, tag }), which
// it waits a moment for, so the sheet slides up at its full height instead of growing
// mid-slide; slower than that, it opens with a spinner and fills in after
let itemSheetIcon = null;
export async function openSheetFor(sheet, icon, { quality, name, url, pending }) {
  itemSheetIcon = icon;
  const ready = await Promise.race([pending, new Promise((r) => setTimeout(() => r(null), 400))]);
  const tip = sheet.querySelector('.item-tip');
  // The label has no room beside the sheet's title (the close button is there), so it
  // leads the body, on the right as on Wowhead's name line
  const fill = (res) => { tip.innerHTML = (res.tag ? `<span class="item-tip__tag">${esc(res.tag)}</span>` : '') + res.html; };
  const title = `<span class="icon q-${quality}" style="${esc(icon.getAttribute('style') || '')}"></span><span class="t-${quality}">${esc(name)}</span>`;
  sheet.querySelector('.sheet__title').innerHTML = url
    ? `<a class="item-sheet__link" href="${esc(url)}" target="_blank" rel="noopener">${title}</a>` : title;
  if (ready) fill(ready);
  else tip.innerHTML = `<div class="item-tip__loading">${SPINNER}</div>`;
  showSheet(sheet);
  if (ready) return;
  const res = await pending;
  // Still this item (not closed, or another opened meanwhile)
  if (sheet.open && itemSheetIcon === icon) fill(res);
}

// ── Item tooltip (desktop) ─────────────────────────────────────────────────
// Pointing at an item's icon (or tabbing to one) shows its tooltip right beside it, in a
// Popover panel, placed like the design system's Tooltip: on the preferred side, flipped
// when there's no room and kept in the viewport. As with Wowhead's (not the design
// system's, which can be hovered), it goes the moment the pointer leaves the icon, and the
// pointer passes through it; scrolling or Esc dismisses it too.
//
// root: where the icons are; pop: the #item-pop panel; target(event, mouse): the icon an
// event is on (mouse: also icons only the mouse reaches); content(icon): a promise of
// { quality, name, html, tag }; side(icon): 'below', 'center' (below, centred), 'left' or 'right'; describes(icon):
// whether the icon gets aria-describedby (not for icons hidden from screen readers);
// onMouseOver: every mouse pointerover, for prefetching; tap: touch screens show it on a tap
// too (where there's no sheet for it)
// rect: what the panel is placed beside, the icon's box by default (the search list: the list's
// sides at the icon's height, so it covers no other result)
export function itemTips({ root, pop, target, content, side, describes = () => true, onMouseOver, tap = false, rect = (icon) => icon.getBoundingClientRect() }) {
  const PAD = 8;
  const GAP = 8;
  const body = pop.querySelector('.item-tip');
  // The icon shown, or being fetched for
  let current = null;

  const place = (icon) => {
    const t = rect(icon);
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    // The page's visible area: without the scrollbar, which innerWidth counts
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const clampX = (x) => Math.round(Math.max(PAD, Math.min(x, vw - w - PAD)));
    const clampY = (y) => Math.round(Math.max(PAD, Math.min(y, vh - h - PAD)));
    let at = side(icon);
    // No room on either side (a phone): under the icon instead, so the panel never covers it
    if (at !== 'below' && at !== 'center' && t.right + GAP + w > vw - PAD && t.left - GAP - w < PAD) at = 'below';
    if (at === 'below' || at === 'center') {
      // Under the icon, left edges level, or right edges when there's no room to the right
      // ('center': centred on it, kept in the viewport); over it when there's no room below
      const below = t.bottom + GAP + h <= vh - PAD;
      const left = at === 'center' ? t.left + t.width / 2 - w / 2 : t.left + w <= vw - PAD ? t.left : t.right - w;
      pop.style.left = `${clampX(left)}px`;
      pop.style.top = `${clampY(below ? t.bottom + GAP : t.top - GAP - h)}px`;
      return;
    }
    if (at === 'right' && t.right + GAP + w > vw - PAD) at = 'left';
    else if (at === 'left' && t.left - GAP - w < PAD) at = 'right';
    pop.style.left = `${clampX(at === 'right' ? t.right + GAP : t.left - GAP - w)}px`;
    pop.style.top = `${clampY(t.top)}px`;
  };
  const hide = () => {
    current?.removeAttribute('aria-describedby');
    current = null;
    if (pop.matches(':popover-open')) pop.hidePopover();
  };
  const show = async (icon) => {
    if (icon === current) return;
    current?.removeAttribute('aria-describedby');
    current = icon;
    const res = await content(icon);
    // Moved on while it was fetching
    if (current !== icon || !icon.isConnected) return;
    // The name with Wowhead's label ("SoD Phase 2") on its line, as on Wowhead
    const tag = res.tag ? `<span class="item-pop__tag">${esc(res.tag)}</span>` : '';
    body.innerHTML = `<div class="item-pop__head"><b class="item-pop__name t-${res.quality}">${esc(res.name)}</b>${tag}</div>${res.html}`;
    // The border in the item's quality colour (styles.css)
    pop.dataset.quality = res.quality;
    if (describes(icon)) icon.setAttribute('aria-describedby', pop.id);
    if (!pop.matches(':popover-open')) pop.showPopover();
    place(icon);
  };

  // Touch screens have no hover: they use the item sheet
  const iconAt = (e, mouse) => !touchOnly.matches && target(e, mouse);
  root.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    if (!touchOnly.matches) onMouseOver?.(e);
    const icon = iconAt(e, true);
    if (icon) show(icon);
  });
  root.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'mouse' && iconAt(e, true)) hide();
  });
  // Keyboard: tabbing to an item's icon shows it, leaving hides it
  root.addEventListener('focusin', (e) => {
    const icon = iconAt(e, false);
    if (icon && e.target.matches(':focus-visible')) show(icon);
  });
  root.addEventListener('focusout', (e) => {
    if (iconAt(e, false)) hide();
  });
  // A tap, on a touch screen that has no sheet for these: the same panel (a tap anywhere first
  // sends the last one away, below)
  if (tap) {
    root.addEventListener('click', (e) => {
      const icon = touchOnly.matches && target(e, false);
      if (icon) show(icon);
    });
  }
  // The panel is fixed, so it would float away from its icon on scroll: dismiss it instead.
  // A click anywhere else sends it away too; on the icon it's about, it stays
  addEventListener('scroll', () => current && hide(), { capture: true, passive: true });
  addEventListener('pointerdown', (e) => current && !current.contains(e.target) && hide(), true);
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && current) hide(); }, true);
}
