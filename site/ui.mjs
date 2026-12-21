// Design system pieces both pages use (index.html's app.js and loot.html's loot.js): small
// helpers, the spinner, Tabler icons, scroll lock, scroll area, dropdown menu, sideways drag
// scrolling and sheets.

export const $ = (sel) => document.querySelector(sel);
// The reduced-motion setting: no slides, smooth scrolling or moving podium lights
export const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Wowhead's icon CDN has every named icon; Blizzard's is missing some of the newer SoD ones. WoW
// Forever's API names icons by file number (132719), which only Blizzard's serves, but some
// newer numbers (7957679, Taldramir's) only Wowhead's has
export const ICON_URL = (icon) => (/^\d+$/.test(icon)
  ? `https://render.worldofwarcraft.com/eu/icons/56/${icon}.jpg`
  : `https://wow.zamimg.com/images/wow/icons/large/${icon}.jpg`);
// As a CSS background: a numbered icon from both, Blizzard's over Wowhead's, so whichever has it
// shows (a missing image draws nothing, leaving the layer under it)
export const ICON_BG = (icon) => (/^\d+$/.test(icon)
  ? `url('${ICON_URL(icon)}'), url('https://wow.zamimg.com/images/wow/icons/large/${icon}.jpg')`
  : `url('${ICON_URL(icon)}')`);

// Spinner (design system): a faint track with an arc that grows and shrinks as it turns
export const SPINNER = `<svg class="spinner" viewBox="0 0 50 50" aria-hidden="true">
  <circle class="spinner__track" cx="25" cy="25" r="20" fill="none" stroke-width="5"/>
  <circle class="spinner__arc" cx="25" cy="25" r="20" fill="none" stroke-width="5"/>
</svg>`;
// Three dots hopping one after another: the open view's character on its way
export const DOTS = '<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>';

// Lock page scroll while a modal (the password dialog, the sheet) is open, padding by
// the scrollbar's width (0 with overlay scrollbars) so the layout stays put
const lockedDialogs = new WeakSet();
export function lockScroll(dialog) {
  const root = document.documentElement;
  if (!root.classList.contains('is-locked')) {
    const bar = innerWidth - root.clientWidth;
    root.style.paddingRight = bar ? `${bar}px` : '';
    // Positioned-to-the-viewport things (the lock button) need the same offset
    root.style.setProperty('--scrollbar-comp', `${bar}px`);
    root.classList.add('is-locked');
  }
  // One listener per dialog. The close event arrives a moment after close(), so only
  // unlock when no dialog is open by then (closing one and opening another at once)
  if (lockedDialogs.has(dialog)) return;
  lockedDialogs.add(dialog);
  dialog.addEventListener('close', () => {
    if (document.querySelector('dialog[open]')) return;
    root.classList.remove('is-locked');
    root.style.paddingRight = '';
    root.style.removeProperty('--scrollbar-comp');
  });
}

// Scroll area (design system): native scrolling with the platform bar hidden and a
// thin thumb of our own, shown on hover and while scrolling, so it reads the same on
// every OS (no overlay bar that hides on macOS, no fixed gutter on Windows)
export function scrollArea(area) {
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
export const MOTION = { duration: 150, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' };
// Tailwind's sm, as in the CSS: below it the gear view has no character picture
export const phoneLayout = matchMedia('(max-width: 639px)');

// Tabler outline icons (24px grid, 2px stroke), as in the design system
export const TABLER = {
  chevron: '<path d="M6 9l6 6l6 -6"/>',
  arrowUp: '<path d="M12 5l0 14"/><path d="M18 11l-6 -6"/><path d="M6 11l6 -6"/>',
  arrowDown: '<path d="M12 5l0 14"/><path d="M18 13l-6 6"/><path d="M6 13l6 6"/>',
  palette: '<path d="M12 21a9 9 0 0 1 0 -18c4.97 0 9 3.582 9 8c0 1.06 -.474 2.078 -1.318 2.828c-.844 .75 -1.989 1.172 -3.182 1.172h-2.5a2 2 0 0 0 -1 3.75a1.3 1.3 0 0 1 -1 2.25"/><path d="M7.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/><path d="M11.5 7.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/><path d="M15.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/>',
  chevronRight: '<path d="M9 6l6 6l-6 6"/>',
  arrowUpRight: '<path d="M17 7l-10 10"/><path d="M8 7l9 0l0 9"/>',
  sortAscending: '<path d="M4 6l7 0"/><path d="M4 12l7 0"/><path d="M4 18l9 0"/><path d="M15 9l3 -3l3 3"/><path d="M18 6l0 12"/>',
  sortDescending: '<path d="M4 6l9 0"/><path d="M4 12l7 0"/><path d="M4 18l7 0"/><path d="M15 15l3 3l3 -3"/><path d="M18 6l0 12"/>',
  stack: '<path d="M12 4l-8 4l8 4l8 -4l-8 -4"/><path d="M4 12l8 4l8 -4"/><path d="M4 16l8 4l8 -4"/>',
  flag: '<path d="M5 5a5 5 0 0 1 7 0a5 5 0 0 0 7 0v9a5 5 0 0 1 -7 0a5 5 0 0 0 -7 0v-9z"/><path d="M5 21v-7"/>',
  check: '<path d="M5 12l5 5l10 -10"/>',
  x: '<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>',
  pencil: '<path d="M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4"/><path d="M13.5 6.5l4 4"/>',
  chevronLeft: '<path d="M15 6l-6 6l6 6"/>',
  trash: '<path d="M4 7l16 0"/><path d="M10 11l0 6"/><path d="M14 11l0 6"/><path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12"/><path d="M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3"/>',
  info: '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0"/><path d="M12 9h.01"/><path d="M11 12h1v4h1"/>',
  alertTriangle: '<path d="M12 9v4"/><path d="M10.363 3.591l-8.106 13.534a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636 -2.87l-8.106 -13.536a1.914 1.914 0 0 0 -3.274 0z"/><path d="M12 16h.01"/>',
  eye: '<path d="M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0"/><path d="M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6"/>',
  eyeOff: '<path d="M10.585 10.587a2 2 0 0 0 2.829 2.828"/><path d="M16.681 16.673a8.717 8.717 0 0 1 -4.681 1.327c-3.6 0 -6.6 -2 -9 -6c1.272 -2.12 2.712 -3.678 4.32 -4.674m2.86 -1.146a9.055 9.055 0 0 1 1.82 -.18c3.6 0 6.6 2 9 6c-.666 1.11 -1.379 2.067 -2.138 2.87"/><path d="M3 3l18 18"/>',
};
// Tabler's filled icons: shapes, drawn with fill instead of a stroke
const TABLER_FILLED = {
  info: '<path d="M12 2c5.523 0 10 4.477 10 10a10 10 0 0 1 -19.995 .324l-.005 -.324l.004 -.28c.148 -5.393 4.566 -9.72 9.996 -9.72zm0 9h-1l-.117 .007a1 1 0 0 0 0 1.986l.117 .007v3l.007 .117a1 1 0 0 0 .876 .876l.117 .007h1l.117 -.007a1 1 0 0 0 .876 -.876l.007 -.117l-.007 -.117a1 1 0 0 0 -.764 -.857l-.112 -.02l-.117 -.006v-3l-.007 -.117a1 1 0 0 0 -.876 -.876l-.117 -.007zm.01 -3l-.127 .007a1 1 0 0 0 0 1.986l.117 .007l.127 -.007a1 1 0 0 0 0 -1.986l-.117 -.007z"/>',
  alertTriangle: '<path d="M12 1.67c.955 0 1.845 .467 2.39 1.247l.105 .16l8.114 13.548a2.914 2.914 0 0 1 -2.307 4.363l-.195 .008h-16.225a2.914 2.914 0 0 1 -2.582 -4.2l.099 -.185l8.11 -13.538a2.914 2.914 0 0 1 2.491 -1.403zm.01 13.33l-.127 .007a1 1 0 0 0 0 1.986l.117 .007l.127 -.007a1 1 0 0 0 0 -1.986l-.117 -.007zm-.01 -7a1 1 0 0 0 -.993 .883l-.007 .117v4l.007 .117a1 1 0 0 0 1.986 0l.007 -.117v-4l-.007 -.117a1 1 0 0 0 -.993 -.883z"/>',
};
export const tablerFilled = (name, cls) =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${TABLER_FILLED[name]}</svg>`;
export const tabler = (name, cls) =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TABLER[name]}</svg>`;


// Dropdown menu (design system pattern): a field-styled trigger opens a floating
// list with a check on the selected option. Native popover
// handles show/hide, outside click and Esc; this adds placement and the keyboard.
let menuCount = 0;
// compactIcon: a Tabler icon the trigger shrinks to on small screens (CSS decides when).
// icon: a Tabler icon the trigger always is, with the chevron and no field (the theme picker)
export function menu(root, { label, value, options, onChange, compactIcon, icon }) {
  const id = `menu-${++menuCount}`;
  root.innerHTML = `
    <button class="menu__trigger${icon ? ' menu__trigger--icon' : ''}" type="button" popovertarget="${id}" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}" aria-label="${esc(label)}"></button>
    <div class="menu__list" id="${id}" popover role="listbox" aria-label="${esc(label)}">
      ${options.map((o) => `<button class="menu__item" type="button" role="option" tabindex="-1" data-value="${esc(o.value)}"><span>${esc(o.label)}</span>${tabler('check', 'menu__check')}</button>`).join('')}
    </div>`;
  const trigger = root.querySelector('.menu__trigger');
  const list = root.querySelector('.menu__list');
  const items = [...list.querySelectorAll('.menu__item')];

  const select = (v) => {
    value = v;
    const o = options.find((x) => x.value === v) || options[0];
    trigger.innerHTML = icon
      ? `${tabler(icon, 'menu__icon')}${tabler('chevron', 'menu__chevron')}`
      : `${compactIcon ? tabler(compactIcon, 'menu__compact') : ''}<span class="menu__value">${esc(o.label)}</span>${tabler('chevron', 'menu__chevron')}`;
    // The name says what it's for and holds what it shows ("Sorter etter: Parse"), so voice
    // control finds it by the word on screen
    trigger.setAttribute('aria-label', `${label}: ${o.label}`);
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

// Sideways scrolling for a row: touch and trackpads scroll natively; this adds
// click-and-drag for mice, plus edge fades that show there's more to scroll.
// size: how wide the fades are (the chips' 32; the Loot Council's grid has less)
export function dragScroll(el, { size = 32 } = {}) {
  const fade = () => {
    const max = el.scrollWidth - el.clientWidth;
    el.style.setProperty('--fade-l', el.scrollLeft > 1 ? `${size}px` : '0px');
    el.style.setProperty('--fade-r', el.scrollLeft < max - 1 ? `${size}px` : '0px');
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
  // For a row that was hidden when this ran: call once it shows to measure its fades
  return fade;
}

// ── Sheets (design system) ─────────────────────────────────────────────────
// What every sheet does: the close button, a click on the backdrop and the scroll area.
// onClick gets the clicks inside that are the sheet's own
export function sheetInit(sheet, onClick) {
  sheet.querySelector('[data-sheet-close]').innerHTML = tabler('x', 'sheet__close-icon');
  sheet.addEventListener('click', (e) => {
    if (e.target.closest('[data-sheet-close]')) return sheet.close();
    // Backdrop click: the target is the <dialog> itself, outside its box
    if (e.target === sheet) {
      const r = sheet.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) sheet.close();
      return;
    }
    onClick?.(e);
  });
  // Quick clicks on a button (Tildel, Angre, Tildel…) count as a double or triple click, which
  // selects the words beside it: not on buttons (a single click still focuses as usual)
  sheet.addEventListener('mousedown', (e) => {
    if (e.detail > 1 && e.target.closest('button')) e.preventDefault();
  });
  scrollArea(sheet.querySelector('[data-scroll-area]'));
  dragToClose(sheet);
}

// Whether the last input was a pointer (touch, mouse) rather than a key
let pointerInput = false;
addEventListener('pointerdown', () => { pointerInput = true; }, true);
addEventListener('keydown', () => { pointerInput = false; }, true);

export function showSheet(sheet) {
  const viewport = sheet.querySelector('.sheet__scroll');
  viewport.scrollTop = 0;
  lockScroll(sheet);
  sheet.showModal();
  // Closing hands focus back to what opened the sheet, which Safari on phones draws with a
  // focus ring. Closed by touch or mouse, let it go; closed by keyboard, it stays where it was.
  // Not when another dialog opened meanwhile (the focus is that one's)
  sheet.addEventListener('close', () => {
    if (!pointerInput || document.querySelector('dialog[open]')) return;
    if (document.activeElement !== document.body) document.activeElement?.blur();
  }, { once: true });
  // As in the design system: park focus on the scrolling viewport, so no button shows a
  // stray ring on open and the arrow keys scroll the list
  viewport.tabIndex = -1;
  viewport.focus({ preventScroll: true });
}

// Drag a bottom sheet down by its header to close it: it follows the finger, and let go
// past a quarter of its height (or flicked down) it slides out; otherwise it springs back.
// The item sheet is one at any width, the others only on phones (styles.css)
function dragToClose(sheet) {
  const header = sheet.querySelector('.sheet__header');
  let start = null;
  // The last two moves, for the speed at release (the release itself lands where the last move did)
  let prev = null;
  let last = null;
  const offset = (y) => Math.max(0, y - start.y);
  const settle = (to, then) => {
    sheet.style.transition = `transform ${MOTION.duration}ms ${MOTION.easing}`;
    sheet.style.transform = to;
    setTimeout(() => {
      sheet.style.transition = '';
      then?.();
    }, MOTION.duration);
  };
  header.addEventListener('pointerdown', (e) => {
    // Not from a button or link: capturing the pointer would keep the tap from reaching it
    if (e.pointerType === 'mouse' || e.target.closest('button, a[href]')) return;
    if (!sheet.classList.contains('sheet--bottom') && !phoneLayout.matches) return;
    start = { y: e.clientY, t: e.timeStamp };
    prev = start;
    last = start;
    header.setPointerCapture(e.pointerId);
  });
  header.addEventListener('pointermove', (e) => {
    if (!start) return;
    prev = last;
    last = { y: e.clientY, t: e.timeStamp };
    sheet.style.transition = 'none';
    sheet.style.transform = `translateY(${offset(e.clientY)}px)`;
  });
  const end = (e) => {
    if (!start) return;
    const dy = offset(e.clientY);
    // Speed over the last move, in px/ms: a quick flick closes even when short
    const speed = (last.y - prev.y) / Math.max(1, last.t - prev.t);
    start = null;
    if (dy > sheet.offsetHeight / 4 || (dy > 16 && speed > 0.5)) {
      settle('translateY(100%)', () => {
        sheet.close();
        sheet.style.transform = '';
      });
    } else {
      settle('', null);
    }
  };
  header.addEventListener('pointerup', end);
  header.addEventListener('pointercancel', end);
}

// An info button's popover (design system Popover: the native popover gives outside-click
// and Esc dismissal and focus return; this places it under the button, clamped to the
// viewport, and keeps aria-expanded in sync). fill(pop) writes its content as it opens. trigger
// can be a function returning the button, for one that's redrawn (a table's heading)
// align 'end': the panel's right edge under the button's, for a button at the end of a header
// (a sheet's info by its close), so the panel opens inward over the sheet, not out past it
export function infoPopover(trigger, pop, fill, { align = 'start' } = {}) {
  const button = () => (typeof trigger === 'function' ? trigger() : trigger);
  const GAP = 4;
  const PAD = 8;
  const place = () => {
    const t = button().getBoundingClientRect();
    const p = pop.getBoundingClientRect();
    // Within the page's visible area (clientWidth leaves out the scrollbar, innerWidth doesn't)
    const { clientWidth: vw, clientHeight: vh } = document.documentElement;
    let top = t.bottom + GAP;
    if (top + p.height + PAD > vh && t.top - p.height - GAP > 0) top = t.top - p.height - GAP;
    const left = Math.max(PAD, Math.min(align === 'end' ? t.right - p.width : t.left, vw - p.width - PAD));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  };
  button()?.setAttribute('aria-expanded', 'false');
  pop.addEventListener('beforetoggle', (e) => {
    if (e.newState === 'open') fill(pop);
  });
  pop.addEventListener('toggle', (e) => {
    button()?.setAttribute('aria-expanded', String(e.newState === 'open'));
    if (e.newState === 'open') {
      place();
      addEventListener('resize', place);
    } else {
      removeEventListener('resize', place);
    }
  });
}
