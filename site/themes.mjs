// Themes: a wallpaper with the page's dark surfaces tinted towards it (styles.css, Themes).
// The choice is this browser's own. The head script on each page sets data-theme before
// the first paint; this draws the picker beside the officer button, and keeps the
// browser's bars (theme-color) on the theme's own dark.
import { menu } from './ui.mjs';

// Standard is the :root palette; every other theme is a :root[data-theme] block
export const THEMES = [
  { value: 'standard', label: 'Standard' },
  { value: 'snow', label: 'Snø' },
  { value: 'sky', label: 'Himmel' },
  { value: 'dusk', label: 'Skumring' },
];
const KEY = 'theme';

const apply = (v) => {
  const root = document.documentElement;
  if (v === 'standard') delete root.dataset.theme;
  else root.dataset.theme = v;
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', getComputedStyle(root).getPropertyValue('--stone').trim());
};

export function themeInit(root) {
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  // A theme that has since been removed falls back to Standard
  const value = THEMES.some((t) => t.value === saved) ? saved : 'standard';
  apply(value);
  menu(root, {
    label: 'Tema',
    value,
    icon: 'palette',
    options: THEMES,
    onChange: (v) => {
      apply(v);
      try { if (v === 'standard') localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); } catch { /* storage blocked */ }
    },
  });
}
