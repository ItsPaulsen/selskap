// The BiS list for our addon, Master Lewt (/ml bis): the items each raider still needs, as the
// CSV the addon reads (its SoftRes.lua and BiS.lua):
//   ItemId,Item,Name,Class,Type
//   12345,"Example Blade, Reforged",Henth Eh,Hunter,BiS
// The addon goes by what drops, so a tier piece is its token, and an item with several IDs
// (loot-specs.mjs ITEM_GROUPS) a row for each.

import { itemGroup, raidToken, tierToken, ITEM_GROUPS } from './loot-specs.mjs';
import { CLASSES } from './classes.mjs';

const COLUMNS = ['ItemId', 'Item', 'Name', 'Class', 'Type'];
const field = (v) => (/[",\r\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

// The item IDs that can drop for a target; none when it's bought with a token whose ID we don't know
function dropIds(loot, id) {
  const { repo } = loot.source;
  const token = tierToken(repo, loot.items[id]);
  if (token) return token.id ? [token.id] : [];
  if (raidToken(repo, id)) return [];
  const group = itemGroup(repo, id);
  return ITEM_GROUPS[repo]?.find((g) => g.name === group && g.items.includes(id))?.items || [id];
}

// table: lootTable()'s, with the officers' edits, all its rows whatever the page has picked. What
// they have is left out; crafts and dungeon drops (own) are in. { csv, raiders, rows, missing:
// the names of the items left out for want of an ID }
export function bisCsv(table, loot) {
  const lines = new Map();
  const missing = new Set();
  const raiders = new Set();
  for (const { member, cells } of table.rows) {
    for (const c of cells) {
      if (!c.item || c.has) continue;
      const ids = dropIds(loot, c.item).filter((id) => loot.items[id]?.name);
      if (!ids.length) missing.add(loot.items[c.item]?.name || `Item ${c.item}`);
      for (const id of ids) {
        raiders.add(member.name);
        lines.set(`${id}|${member.name}`, [id, loot.items[id].name, member.name, CLASSES[member.classId]?.name || '', 'BiS'].map(field).join(','));
      }
    }
  }
  return { csv: [COLUMNS.join(','), ...lines.values()].join('\n'), raiders: raiders.size, rows: lines.size, missing: [...missing] };
}
