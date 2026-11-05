// The talent trees' layout, for the talent dialog (app.js): where each talent sits, its ranks,
// what it needs, its name, icon and what each rank does. Blizzard's API only says which
// talents a character has taken and at what rank, so the trees come from Wowhead's talent
// calculator data (talents-classic, for Classic or WoW Forever, whose talents are new), and
// the trees' names and order from the game's own TalentTab table, as wago.tools serves it
// (the tree IDs are the same in both games; Wowhead's tree art is by them too). Writes
// site/talent-trees.json (public game data).
//
// Run by hand when the game's talents change, such as moving to WoW Forever:
//   node scripts/talent-trees.mjs [classic|forever]

import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const game = process.argv[2] || 'classic';
const out = fileURLToPath(new URL('../site/talent-trees.json', import.meta.url));

// Wowhead's calculator data: a page-data call with the talents by tree, then the spells'
// names and texts. Talents carry their texts per rank (Forever) or by their ranks' spells
async function wowhead() {
  const res = await fetch(`https://nether.wowhead.com/${game}/data/talents-classic`);
  if (!res.ok) throw new Error(`Wowhead: ${res.status}`);
  const src = await res.text();
  const gatherer = src.indexOf('WH.Gatherer.addData(');
  const data = JSON.parse(src.slice(src.indexOf('",') + 2, src.lastIndexOf('}', gatherer) + 1));
  // The spells are type 6; Forever's file adds the trees (type 15) in a second call after it
  const at = src.indexOf('WH.Gatherer.addData(6,');
  const next = src.indexOf('WH.', at + 1);
  const call = at < 0 ? '' : src.slice(at, next < 0 ? undefined : next);
  const spells = call ? JSON.parse(call.slice(call.indexOf('{'), call.lastIndexOf('}') + 1)) : {};
  return { talents: data.talents, spells };
}

// wago.tools' TalentTab: each tree's name, class and place (its CSV quotes names with spaces)
async function talentTabs() {
  const res = await fetch('https://wago.tools/db2/TalentTab/csv?product=wow_classic_era');
  if (!res.ok) throw new Error(`TalentTab: ${res.status}`);
  const [head, ...lines] = (await res.text()).trim().split('\n');
  const cols = head.split(',');
  return lines.map((line) => Object.fromEntries(line.split(',').map((v, i) => [cols[i], v.replace(/^"(.*)"$/, '$1')])));
}

// A rank's text as plain text with line breaks: Wowhead's texts carry its own markup (notes
// for its calculator in comments, spans, line breaks, now and then a table), and in Classic
// Season of Discovery's changes in brackets: "[S03 - Tuning ...: new / old]" where it rewrites
// a part (the old part is kept), "[S03 - Tuning ...: added]" or "[added]" where it adds one
// (dropped)
const sod = /\[(?:<span class='q2'>S03 - [^<]*<\/span>:\s*)?<span class='q9'>[\s\S]*?<\/span>([^[\]]*)\]/g;
const plain = (html) => {
  const text = (s) => s
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
  return text(html.replace(sod, (_, rest) => rest.match(/^\s*\/\s*([\s\S]*)$/)?.[1] ?? ''));
};

const [{ talents, spells }, tabs] = await Promise.all([wowhead(), talentTabs()]);

// The ID Blizzard's API gives a taken talent: Forever's is the talent's definition, Classic's
// its own ID
const apiId = new Map(Object.values(talents).flatMap((tree) => Object.values(tree)).map((t) => [t.id, t.definition ?? t.id]));

// By class id, the class's trees in the game's order (ClassMask has the class's bit)
const trees = {};
for (const tab of tabs.sort((a, b) => a.OrderIndex - b.OrderIndex)) {
  const classId = Math.log2(Number(tab.ClassMask)) + 1;
  const own = Object.values(talents[tab.ID] || {});
  if (!Number.isInteger(classId) || !own.length) continue;
  (trees[classId] ||= []).push({
    id: Number(tab.ID),
    name: tab.Name_lang,
    talents: own
      .map((t) => {
        const spell = spells[t.ranks[0]] || {};
        return {
          id: apiId.get(t.id),
          row: t.row,
          col: t.col,
          name: t.name || spell.name_enus || '',
          icon: t.icon || spell.icon || 'inv_misc_questionmark',
          // What each rank does, first to last
          text: t.ranks.map((id, i) => plain(t.descriptions?.[i + 1] ?? spells[id]?.description_enus ?? '')),
          // The talent it needs (an arrow from it), if any
          ...(t.requires?.[0] && { needs: apiId.get(t.requires[0].id) }),
        };
      })
      .sort((a, b) => a.row - b.row || a.col - b.col),
  });
}

await fs.writeFile(out, `${JSON.stringify({ game, trees })}\n`);
const all = Object.values(trees).flat().flatMap((t) => t.talents);
const untold = all.filter((t) => !t.name || t.text.some((x) => !x)).length;
console.log(`Wrote ${game}: ${Object.keys(trees).length} classes, ${all.length} talents (${untold} missing a name or text) to site/talent-trees.json`);
