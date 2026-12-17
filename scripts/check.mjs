// Checks a guild's settings against the APIs before config.json is switched to them (for
// WoW Forever, say), and writes nothing. It's the "Check guild" workflow in GitHub's Actions
// tab, where the API secrets are; its fields default to what config.json has now.
//
// Run: CLIENT_ID=xxx CLIENT_SECRET=yyy [WCL_CLIENT_ID=… WCL_CLIENT_SECRET=…]
//      [NAMESPACE=… REALM=… GUILD=… WARCRAFTLOGS=…] node scripts/check.mjs
//
// Exits with a failure when something the site needs doesn't answer, so the run turns red.

import fs from 'node:fs/promises';
import { connect, staticNamespace, dynamicNamespace, guildPath, characterPath, fullName } from './blizzard.mjs';
import { getToken, query, ZONES, resolveTier, serverOf } from './parses.mjs';
import { isRaider, atMaxLevel, levelling, RAIDER_MAX_RANK } from '../site/officer-rules.mjs';

const root = new URL('../site/', import.meta.url);
const current = JSON.parse(await fs.readFile(new URL('config.json', root), 'utf8'));
// Empty fields (a workflow input left blank) keep config.json's
const pick = (name, key) => process.env[name]?.trim() || current[key];
const cfg = {
  ...current,
  namespace: pick('NAMESPACE', 'namespace'),
  // "-" for none: WoW Forever has no realms
  realm: pick('REALM', 'realm')?.replace(/^-$/, ''),
  guild: pick('GUILD', 'guild'),
  warcraftlogs: pick('WARCRAFTLOGS', 'warcraftlogs'),
};

let failed = false;
const ok = (msg) => console.log(`✓ ${msg}`);
const info = (msg) => console.log(`  ${msg}`);
const fail = (msg) => {
  failed = true;
  console.log(`::error::${msg}`);
};

console.log(`Checking ${cfg.guild}${cfg.realm ? ` on ${cfg.realm}` : ''} (${cfg.region}, ${cfg.namespace})\n`);

const { CLIENT_ID, CLIENT_SECRET } = process.env;
if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('Missing CLIENT_ID or CLIENT_SECRET environment variables.');
  process.exit(1);
}

// ── Battle.net ─────────────────────────────────────────────────────────────
let members = [];
try {
  const api = await connect(cfg, CLIENT_ID, CLIENT_SECRET);
  ok('Battle.net token');

  const roster = await api(`${guildPath(cfg)}/roster`);
  if (!roster && !cfg.realm) {
    fail(`No guild "${cfg.guild}" in ${cfg.namespace}: check the guild's slug and the namespace`);
  } else if (!roster) {
    // Which half is wrong: a realm that isn't in this namespace, or no such guild on it
    const realm = await api(`/data/wow/realm/${cfg.realm}`, dynamicNamespace(cfg)).catch(() => null);
    fail(realm
      ? `Realm "${realm.name}" is there, but no guild "${cfg.guild}" on it: check the guild's slug (lowercase, dashes for spaces)`
      : `No guild found: realm "${cfg.realm}" isn't in ${cfg.namespace} (or the namespace is wrong)`);
  } else {
    members = roster.members.map((m) => ({
      name: fullName(m.character),
      slug: new URL(m.character.key.href).pathname.split('/').pop(),
      level: m.character.level,
      rank: m.rank,
    }));
    const g = roster.guild;
    ok(`Guild: ${g.name}${g.realm ? ` on ${g.realm.name}` : ''}${g.faction?.name ? `, ${g.faction.name}` : ''}, ${members.length} members`);
    const team = members.filter((m) => m.rank <= RAIDER_MAX_RANK);
    const levels = team.map((m) => m.level).sort((a, b) => a - b);
    info(`Raid team (ranks 0 to ${RAIDER_MAX_RANK}): ${team.length}, levels ${levels[0] ?? '–'} to ${levels.at(-1) ?? '–'}, ${team.filter((m) => atMaxLevel(m, cfg)).length} at ${cfg.maxLevel || 60}`);
    const ranks = Object.entries(Object.groupBy(members, (m) => m.rank)).map(([r, list]) => `${r}: ${list.length}`);
    info(`By rank: ${ranks.join(', ')}`);
    if (!team.length) fail(`Nobody at ranks 0 to ${RAIDER_MAX_RANK}: the site lists only those (GM, officer, raider), so give the guild that rank order`);

    // One character all the way through, as the hourly fetch asks: gear, profile, an item
    const probe = [...team].sort((a, b) => b.level - a.level)[0] || members[0];
    if (probe) {
      const path = characterPath(cfg, probe.slug);
      const [equipment, profile] = await Promise.all([api(`${path}/equipment`), api(path)]);
      if (equipment?.equipped_items) ok(`Gear for ${probe.name} (level ${probe.level}): ${equipment.equipped_items.length} items`);
      else fail(`No gear for ${probe.name}: Blizzard has no profile for them yet (they may need to log in once)`);
      if (profile) info(`Item level ${profile.equipped_item_level ?? '–'}, last login ${profile.last_login_timestamp ? new Date(profile.last_login_timestamp).toISOString().slice(0, 10) : '–'}`);
      // As the fetch does: the icon from the item's media, its level from the gear when the
      // gear says, else from the item data
      const first = equipment?.equipped_items?.[0];
      if (first?.item?.id) {
        const ns = staticNamespace(cfg);
        const [media, item] = await Promise.all([
          api(`/data/wow/media/item/${first.item.id}`, ns),
          first.level ? null : api(`/data/wow/item/${first.item.id}`, ns),
        ]);
        const level = first.level?.value ?? item?.level;
        if (media?.assets?.length) ok(`Item icon (${ns}): ${first.name}`);
        else fail(`No item icon in ${ns}: gear would show without icons`);
        if (level != null) ok(`Item level for ${first.name}: ${level}`);
        else fail(`No item level for ${first.name}: item level sorting and gear stats would be missing`);
      }
    }
  }
} catch (err) {
  fail(`Battle.net: ${err.message}`);
}

// ── Warcraft Logs ──────────────────────────────────────────────────────────
console.log('');
const { WCL_CLIENT_ID, WCL_CLIENT_SECRET } = process.env;
if (!WCL_CLIENT_ID || !WCL_CLIENT_SECRET || !cfg.warcraftlogs) {
  info('Warcraft Logs: no client or host, skipped (the site works without parses)');
} else {
  try {
    const url = `${cfg.warcraftlogs}/api/v2/client`;
    const token = await getToken(WCL_CLIENT_ID, WCL_CLIENT_SECRET);
    const zones = (await query(url, token, ZONES)).worldData?.zones || [];
    ok(`Warcraft Logs (${cfg.warcraftlogs}): ${zones.length} zones`);
    // The newest ones, to pick raidZones from (names as Warcraft Logs spells them)
    const newest = [...zones].sort((a, b) => b.id - a.id).slice(0, 6).map((z) => `${z.name} (${z.id})`);
    info(`Newest zones: ${newest.join(', ') || '–'}`);
    for (const [i, entry] of (cfg.raidZones || []).entries()) {
      try {
        const tier = resolveTier(zones, entry);
        // The first is the main raid; the rest are older, or beside it this season
        const role = i === 0 ? 'main' : tier.current ? 'this season too' : 'older';
        ok(`raidZones: ${tier.name}${tier.size ? ` (${tier.size})` : ''}, ${tier.bosses.length} boss${tier.bosses.length === 1 ? '' : 'es'}, ${role}`);
      } catch (err) {
        fail(`raidZones ${JSON.stringify(entry)}: ${err.message} on ${cfg.warcraftlogs}`);
      }
    }
    if (!cfg.raidZones?.length) info("raidZones: none, so Warcraft Logs' current raid is used");
    // Whether Warcraft Logs knows the guild's characters by this realm and region
    const raider = members.filter((m) => m.rank <= RAIDER_MAX_RANK).sort((a, b) => b.level - a.level)[0];
    // (WoW Forever has no realms: Warcraft Logs files characters under the ruleset, config.json warcraftlogsServer)
    const server = serverOf(cfg);
    if (raider && server) {
      const data = await query(url, token, `{ characterData { character(name: ${JSON.stringify(raider.name)}, serverSlug: ${JSON.stringify(server)}, serverRegion: ${JSON.stringify(cfg.region.toUpperCase())}) { id } } }`);
      if (data.characterData?.character) ok(`Warcraft Logs has ${raider.name} on ${server}`);
      else info(`Warcraft Logs has no ${raider.name} on ${server} yet (fine before anyone has logged a raid)`);
    } else if (raider) info('Warcraft Logs: no realm or warcraftlogsServer in config.json, so no character can be looked up');
  } catch (err) {
    fail(`Warcraft Logs: ${err.message}`);
  }
}

// ── What the site would show ───────────────────────────────────────────────
if (members.length) {
  console.log('');
  // The fetch only has gear from gearMinLevel up; the site lists raiders with gear
  const listed = members.filter((m) => isRaider({ ...m, gear: true }, cfg.gearMinLevel));
  info(`With gearMinLevel ${cfg.gearMinLevel}: ${listed.length} raider(s) listed${listed.length ? '' : ' (set gearMinLevel to 1 while everyone is levelling)'}`);
  if (listed.length) {
    info(levelling(listed.map((m) => ({ ...m, gear: true })), cfg)
      ? `Levelling (fewer than ${cfg.raidSize || 20} at max level): sorted by level, no Mangler enchant tile`
      : 'A raid at max level: sorted by item level, with the Mangler enchant tile');
  }
}

console.log(failed ? '\nSomething above needs fixing before switching.' : '\nAll good: these values can go in config.json.');
process.exitCode = failed ? 1 : 0;
