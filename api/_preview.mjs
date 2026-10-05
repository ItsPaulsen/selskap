// The link preview for one character (Discord and the like): index.html with its Open Graph tags
// swapped for theirs. Link crawlers don't run the page's script and never send what's after a
// "#", so a character's link is a path (/ekta) and this fills in the preview on the server.
// The front page keeps index.html's own preview: the big screenshot.
//
// Used by the Vercel function (api/character.mjs) and the local server (scripts/serve.mjs).
// The leading underscore keeps Vercel from making a function of this file itself.

import { CLASSES } from '../classes.mjs';
import { isRaider, atMaxLevel } from '../officer-rules.mjs';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Sets a <meta> tag's content (key: its property or name), adding the tag when it isn't there
function setMeta(html, key, value) {
  const attr = key.startsWith('og:') ? 'property' : 'name';
  const tag = `<meta ${attr}="${key}" content="${esc(value)}">`;
  const re = new RegExp(`<meta ${attr}="${key.replace(/[.:]/g, '\\$&')}" content="[^"]*">`);
  return re.test(html) ? html.replace(re, tag) : html.replace('</head>', `  ${tag}\n</head>`);
}
const dropMeta = (html, key) => html.replace(new RegExp(`\\s*<meta property="${key}" content="[^"]*">`), '');

// "Balance Druid · 97.6 parse · 94 ilvl"; below max level, the level leads and the item level goes
function summary(m, config) {
  const cls = CLASSES[m.classId]?.name || '';
  const spec = m.spec?.name.replace(' Combat', '');
  const parts = [spec ? `${spec} ${cls}` : cls];
  if (!atMaxLevel(m, config)) parts.unshift(`Level ${m.level}`);
  if (m.parses) parts.push(`${m.parses.avg.toFixed(1)} parse`);
  if (atMaxLevel(m, config) && m.ilvl) parts.push(`${m.ilvl} ilvl`);
  return parts.filter(Boolean).join(' · ');
}

// html: index.html; roster: data/roster.json; config: config.json; slug: from the path;
// url: the page's own address. Null when the page doesn't list anyone by that slug, so the
// caller serves the front page as it is
export function characterPreview(html, roster, config, slug, url) {
  // Slugs are kept percent-encoded (acn%C3%A9); a link may come either way, in any case
  const decode = (s) => { try { return decodeURIComponent(s).toLowerCase(); } catch { return null; } };
  const wanted = decode(slug);
  const m = wanted && roster.members?.find((x) => decode(x.slug) === wanted);
  if (!m || !isRaider(m, roster.gearMinLevel)) return null;
  const guild = roster.guild?.name || 'Selskap';
  const text = summary(m, config);
  let out = html;
  // The guild above their name, as the site's name
  out = setMeta(out, 'og:site_name', guild);
  out = setMeta(out, 'og:title', m.name);
  out = setMeta(out, 'og:description', text);
  out = setMeta(out, 'description', text);
  out = setMeta(out, 'og:url', url);
  // Their portrait (Blizzard's avatar), small beside the text instead of the big screenshot
  out = setMeta(out, 'twitter:card', 'summary');
  for (const key of ['og:image:width', 'og:image:height', 'og:image:alt']) out = dropMeta(out, key);
  out = m.avatar ? setMeta(out, 'og:image', m.avatar) : dropMeta(out, 'og:image');
  return out;
}
