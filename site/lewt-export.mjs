// The BiS list for our addon, Master Lewt (/ml bis): the items each raider still needs and
// each spec's list, as the CSV the addon reads (its SoftRes.lua and BiS.lua):
//   ItemId,Item,Name,Class,Type,Spec
//   12345,"Example Blade, Reforged",Henth Eh,Hunter,BiS,     a raider of ours, a row per item
//   ,,Done Raider,Hunter,BiS,                                ours, with nothing left to get
//   12345 12346 12347,,,Hunter,BiS,Survival                  a spec's list, in one row
// Addon 0.1.13 and older skip the last two kinds.
// The addon goes by what drops, so a tier piece or a raid quest's reward is its token, and an item with several IDs
// (loot-specs.mjs ITEM_GROUPS) a row for each.

import { itemGroup, raidToken, tierToken, ITEM_GROUPS } from './loot-specs.mjs';
import { CLASSES } from './classes.mjs';

const COLUMNS = ['ItemId', 'Item', 'Name', 'Class', 'Type', 'Spec'];
const field = (v) => (/[",\r\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

// The item IDs that can drop for a target; none when it's bought with a token whose ID we don't know
function dropIds(loot, id) {
  const { repo } = loot.source;
  const token = tierToken(repo, loot.items[id]);
  if (token) return token.id ? [token.id] : [];
  const quest = raidToken(repo, id);
  if (quest) return quest.id ? [quest.id] : [];
  const group = itemGroup(repo, id);
  return ITEM_GROUPS[repo]?.find((g) => g.name === group && g.items.includes(id))?.items || [id];
}

// team: lootTable()'s table with the officers' edits, all its rows whatever the page has picked.
// What they have is left out; crafts and dungeon drops (own) are in. specs: specTable()'s, each
// spec's whole list, for whoever joins from outside: the officer picks their spec in the addon.
// { csv, missing: the names of the items left out for want of an ID }
export function bisCsv(team, specs, loot) {
  const missing = new Set();
  const line = (...fields) => fields.map(field).join(',');
  const className = (member) => CLASSES[member.classId]?.name || '';
  // The IDs a row still needs, each once
  const needs = ({ cells }) => [...new Set(cells.filter((c) => c.item && !c.has).flatMap((c) => {
    const ids = dropIds(loot, c.item).filter((id) => loot.items[id]?.name);
    if (!ids.length) missing.add(loot.items[c.item]?.name || `Item ${c.item}`);
    return ids;
  }))];
  const lines = [COLUMNS.join(',')];
  for (const row of team.rows) {
    const { member } = row;
    const ids = needs(row);
    // Nothing left: still named, so the addon knows they're ours and not someone to pick a spec for
    if (!ids.length) lines.push(line('', '', member.name, className(member), 'BiS', ''));
    for (const id of ids) lines.push(line(id, loot.items[id].name, member.name, className(member), 'BiS', ''));
  }
  for (const row of specs.rows) {
    const ids = needs(row);
    if (ids.length) lines.push(line(ids.join(' '), '', '', className(row.member), 'BiS', row.member.spec.name));
  }
  return { csv: lines.join('\n'), missing: [...missing] };
}
