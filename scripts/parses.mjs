// Best parses from Warcraft Logs: for each character, their best parse on every boss of
// the current raid tier and the average of those (their "best performance average"), and
// the same for the other tiers in config.json's raidZones, which the parse sheet switches
// between. Those are older tiers, or a raid of the current season beside the main one
// (Barrow Deeps beside Hyjal Summit), marked { "current": true }.
//
// Uses the Warcraft Logs API (v2, GraphQL) with a client ID and secret (GitHub secrets
// WCL_CLIENT_ID and WCL_CLIENT_SECRET); without them this is skipped. The site's host in
// config.json (warcraftlogs) decides which game's logs are asked (sod., classic., ...).
//
// Returns { raid, parses, past } where raid is the current tier, { id, name, icon, size?,
// bosses: [{ id, name, icon }] } in raid order, parses is { slug: { avg, best: [per boss,
// null if not killed or no kill counts], kills: [per boss], void?: [per boss, true where
// they killed it but no kill counts] } }, and past is the older tiers as [{ raid, parses }],
// newest first. Kills tell a new parse from a percentile that moved on its own (events.mjs).
//
// A kill where someone died DEATH_GRACE or more before the boss did doesn't count for them
// (the guild's rule: a parse cut short by dying says little). Warcraft Logs' best per boss
// can't tell, so each kill is looked up (encounterRankings, about a point each) and each
// log's deaths read (once: a finished log doesn't change). Both are kept in a store
// (site/data/wcl.json) and looked up again only when someone's kill count on a boss moves.

import { raidRole } from '../site/officer-rules.mjs';

const TOKEN_URL = 'https://www.warcraftlogs.com/oauth/token';
// Characters per request: aliases let one query ask for many at once
const BATCH = 10;
// Dying this long before the boss or earlier voids the kill for that player (ms)
export const DEATH_GRACE = 30000;

export async function getToken(id, secret) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(`Warcraft Logs token request failed with status ${res.status}`);
  return (await res.json()).access_token;
}

// The hour's points are used up: the API's own (rateLimitData), or the "database points", a
// budget of its own that it doesn't tell, which runs out first (at some 200 of the 1000 API
// points). Unless the reset is close (query), the run stops asking
class RateLimited extends Error {}

// How long a run waits for the points to reset. The hourly fetch often starts seconds before
// the hour since the last one is up, and would otherwise get nothing until the next
const MAX_RESET_WAIT = 180; // seconds
const RESET_MARGIN = 5;

// One GraphQL request (request, below). Out of points with the reset close: waits for it and
// asks once more
export async function query(url, token, body) {
  try {
    return await request(url, token, body);
  } catch (err) {
    if (!(err instanceof RateLimited)) throw err;
    // Costs no database points, so it answers when they're out; if it doesn't, no wait
    const limits = await request(url, token, '{ rateLimitData { pointsResetIn } }').catch(() => null);
    const left = limits?.rateLimitData?.pointsResetIn;
    if (left == null || left > MAX_RESET_WAIT) throw err;
    console.log(`${err.message}; waiting ${left + RESET_MARGIN} s for the reset.`);
    await new Promise((r) => setTimeout(r, (left + RESET_MARGIN) * 1000));
    return request(url, token, body);
  }
}

// One GraphQL request. Server errors and dropped connections get a few more tries (1s,
// 2s, ... apart), as with the Battle.net API; a rate limit is query's to handle.
async function request(url, token, body, attempt = 1) {
  const retry = async () => {
    await new Promise((r) => setTimeout(r, 1000 * attempt));
    return request(url, token, body, attempt + 1);
  };
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: body }),
    });
  } catch (err) {
    if (attempt <= 5) return retry();
    throw err;
  }
  if (res.status === 429) throw new RateLimited("Warcraft Logs' points for this hour are used up");
  if (res.status >= 500 && attempt <= 5) return retry();
  if (!res.ok) throw new Error(`Warcraft Logs query failed with status ${res.status}`);
  const json = await res.json();
  // Out of points shows as an error per field, with the fields null in data (which would
  // read as no parses)
  const spent = json.errors?.find((e) => /points remaining/i.test(e.message));
  if (spent) throw new RateLimited(`Warcraft Logs: ${spent.message}`);
  if (json.errors?.length && !json.data) throw new Error(`Warcraft Logs: ${json.errors[0].message}`);
  return json.data;
}


// Every zone on the site, with what a tier needs: its sizes (to check a configured one),
// its bosses in raid order, and the name to find its first release by (see tierOf)
export const ZONES = '{ worldData { zones { id name difficulties { sizes } encounters { id name } } } }';

// A tier as the site stores it: { id, name, icon, size?, bosses: [{ id, name, icon }] }.
// Warcraft Logs only has art for a raid's first release (Era's Naxxramas, not Season of
// Discovery's), so icon is the zone of that name with the lowest ID, and each boss's icon
// the encounter of the same name in it
function tierOf(zones, zone, size) {
  const first = zones.filter((z) => z.name === zone.name).reduce((a, b) => (b.id < a.id ? b : a));
  const art = new Map(first.encounters.map((e) => [e.name, e.id]));
  return {
    id: zone.id,
    name: zone.name,
    icon: first.id,
    ...(size && { size }),
    bosses: zone.encounters.map((e) => ({ id: e.id, name: e.name, icon: art.get(e.name) ?? e.id })),
  };
}

// One of config.json's raidZones: a zone name as Warcraft Logs spells it (or its ID), or
// { name, size, current } for a raid ranked by size, or one of the current season (looked
// up every run, and its 100s and averages are news; see events.mjs). A name can be on the site more than once (the
// same raid re-released): the newest is meant. A size the raid isn't ranked at is an error
// rather than a quiet fallback to the other size
export function resolveTier(zones, entry) {
  const { name, size, current } = typeof entry === 'object' ? entry : { name: entry };
  const same = Number.isInteger(Number(name))
    ? zones.filter((z) => z.id === Number(name))
    : zones.filter((z) => z.name.toLowerCase() === String(name).toLowerCase());
  if (!same.length) throw new Error(`no zone called "${name}"`);
  const zone = same.reduce((a, b) => (b.id > a.id ? b : a));
  if (size && !zone.difficulties.some((d) => d.sizes.includes(size))) throw new Error(`${zone.name} isn't ranked at ${size} players`);
  return { ...tierOf(zones, zone, size), ...(current && { current: true }) };
}

// GraphQL takes JSON-style string literals
const str = (s) => JSON.stringify(s);

// Warcraft Logs' servers for the guild's characters: the realm, or for WoW Forever (no
// realms) the rulesets Warcraft Logs files them under (config.json warcraftlogsServer, one or
// a list: most are on pvp, but Warcraft Logs has put some on normal). serverOf: the first
export const serversOf = (cfg) => [cfg.warcraftlogsServer || cfg.realm].flat().filter(Boolean);
export const serverOf = (cfg) => serversOf(cfg)[0];

// A character's field, on the server they were found on (cfg.servers by slug, see
// findServers), else the first
const character = (m, cfg) => `character(name: ${str(m.name)}, serverSlug: ${str(cfg.servers?.[m.slug] || serverOf(cfg))}, serverRegion: ${str(cfg.region.toUpperCase())})`;

// With more than one server, which each character is on: the store's (store.servers by slug),
// else asked for on each server in turn (an ID lookup, cheap) until found. Not found
// anywhere: asked again next run (they may not have logged a raid yet)
async function findServers(url, token, members, cfg, store) {
  const servers = serversOf(cfg);
  store.servers ||= {};
  if (servers.length < 2) return;
  let left = members.filter((m) => !servers.includes(store.servers[m.slug]));
  for (const server of servers) {
    if (!left.length) break;
    const found = new Set();
    for (let i = 0; i < left.length; i += BATCH) {
      const batch = left.slice(i, i + BATCH);
      const data = await query(url, token, `{ characterData {
        ${batch.map((m, j) => `c${j}: ${character(m, { ...cfg, servers: { [m.slug]: server } })} { id }`).join('\n')}
      } }`);
      batch.forEach((m, j) => {
        if (data.characterData?.[`c${j}`]?.id) { store.servers[m.slug] = server; found.add(m.slug); }
      });
    }
    left = left.filter((m) => !found.has(m.slug));
  }
}
// Ranked among their raid role, as Warcraft Logs' own tables do: tanks among tanks, healers
// by healing among healers, the rest by damage. The role is config.json's roles where it
// names one (Blizzard's spec is their active talents, which can be the dungeon or farming
// spec), else what their spec says
const ROLE_ARGS = { tank: 'role: Tank', healer: 'role: Healer, metric: hps', dps: 'role: DPS' };
const metricOf = (m, cfg) => ROLE_ARGS[raidRole(m, cfg)];

function characterField(alias, m, cfg, zoneId, size) {
  const args = [
    zoneId && `zoneID: ${zoneId}`,
    size && `size: ${size}`,
    metricOf(m, cfg),
  ].filter(Boolean).join(', ');
  return `${alias}: ${character(m, cfg)} {
    zoneRankings${args ? `(${args})` : ''}
  }`;
}

// Every member's rankings for one tier (zoneId null: the one Warcraft Logs ranks by default),
// BATCH characters per request. rankings[slug] is what Warcraft Logs gave (null: no
// character), or undefined where the lookup failed; rateLimited says the hour's points ran out
async function fetchRankings(url, token, members, cfg, zoneId, size) {
  const rankings = {};
  let failures = 0;
  let points = null;
  let rateLimited = false;
  for (let i = 0; i < members.length; i += BATCH) {
    const batch = members.slice(i, i + BATCH);
    try {
      const data = await query(url, token, `{
        rateLimitData { limitPerHour pointsSpentThisHour pointsResetIn }
        characterData {
          ${batch.map((m, j) => characterField(`c${j}`, m, cfg, zoneId, size)).join('\n')}
        }
      }`);
      points = data.rateLimitData || points;
      batch.forEach((m, j) => {
        // No character (never logged, or hidden) is an answer: they just have no parses
        rankings[m.slug] = data.characterData?.[`c${j}`]?.zoneRankings || null;
      });
    } catch (err) {
      // Out of points: this batch and the rest keep what they had
      rateLimited = err instanceof RateLimited;
      const rest = rateLimited ? members.slice(i) : batch;
      failures += rest.length;
      console.warn(`Parses failed for ${rest.map((m) => m.name).join(', ')}: ${err.message}`);
      for (const m of rest) rankings[m.slug] = undefined;
      if (rateLimited) break;
    }
  }
  return { rankings, failures, points, rateLimited };
}

const totalKills = (p) => (p?.kills || []).reduce((n, k) => n + k, 0);

// One tier's parses per slug, { avg, best, kills, void? }, from its rankings. runs: each
// character's kills per boss as [{ p, ok }] (percentile, and whether it counts), where
// they're known (see killRuns). kept: last run's parses for this same tier, for anyone
// whose lookup failed or whose answer shows fewer kills than they had (kills never go
// down: Warcraft Logs sometimes answers with a character's rankings half or wholly
// missing, and taking that would make their old 99s news again when the rest comes back;
// see events.mjs)
// roles: each slug's raid role ('dps' if left out), kept in the parses (role, for tanks and
// healers); last run's in another role aren't kept, as their kills were counted in that one
export function tierParses(raid, members, rankings, kept, runs = {}, roles = {}) {
  const parses = {};
  for (const m of members) {
    const role = roles[m.slug] || 'dps';
    const found = parsesOf(raid, rankings[m.slug], runs[m.slug]);
    const now = found && role !== 'dps' ? { ...found, role } : found;
    const before = kept?.[m.slug];
    const sameRole = (before?.role || 'dps') === role;
    if (before && sameRole && (rankings[m.slug] === undefined || totalKills(now) < totalKills(before))) parses[m.slug] = before;
    else if (now) parses[m.slug] = now;
  }
  return parses;
}

// One boss's best that counts, from its kills (runs) and Warcraft Logs' best: undefined
// when no kill counts. Warcraft Logs' best is today's percentile, the kills' may be a little
// older (looked up when they happened), so when the best kill counts its own figure is used
function countedBest(x, runs) {
  if (!runs?.length) return x.rankPercent;
  const counted = runs.filter((k) => k.ok);
  if (!counted.length) return undefined;
  const top = Math.max(...counted.map((k) => k.p));
  return top >= Math.max(...runs.map((k) => k.p)) ? x.rankPercent : top;
}

// One character's parses for a tier from Warcraft Logs' answer, or null if it has none.
// runs: their kills per boss ID (killRuns), if known
function parsesOf(raid, r, runs) {
  // Another tier's answer (config changed mid-run, say) isn't this tier's parses
  if (!r || r.zone !== raid.id) return null;
  const byBoss = new Map((r.rankings || []).map((x) => [x.encounter?.id, x]));
  const kills = raid.bosses.map((b) => byBoss.get(b.id)?.totalKills || 0);
  const exact = raid.bosses.map((b, i) => {
    const x = byBoss.get(b.id);
    if (!kills[i] || x.rankPercent == null) return null;
    return countedBest(x, runs?.[b.id]) ?? false;
  });
  // Whole numbers per boss (95.8 shows as 95, as on Warcraft Logs); none without a kill
  // that counts. The average is of the exact figures, as Warcraft Logs' own is
  const counted = exact.filter((v) => typeof v === 'number');
  if (!counted.length && !exact.includes(false)) return null;
  const best = exact.map((v) => (typeof v === 'number' ? Math.floor(v) : null));
  const avg = counted.length ? Math.round((counted.reduce((n, v) => n + v, 0) / counted.length) * 10) / 10 : null;
  return { avg, best, kills, ...(exact.includes(false) && { void: exact.map((v) => v === false) }) };
}

// ── Kills that count ───────────────────────────────────────────────────────
// The store (site/data/wcl.json): { kills: { zoneId: { slug: { bossId: { n, role, ranks: [{
// code, fight, p }] } } } }, fights: { "code:fight": [names of players who died DEATH_GRACE or
// more before the boss] } }. n and role: the kill count and raid role the ranks were looked up at

// Who died too early in each fight of one log, by "code:fight". Deaths only (friendly
// ones, so not the boss's adds), paged, with the fights' ends and the players' names
async function logDeaths(url, token, code, fightIds) {
  const out = {};
  let start = 0;
  let ends = null;
  let names = null;
  const dead = new Map(fightIds.map((f) => [f, new Set()]));
  for (;;) {
    const data = await query(url, token, `{ reportData { report(code: ${str(code)}) {
      ${ends ? '' : `fights(fightIDs: [${fightIds.join(',')}]) { id endTime }
      masterData { actors(type: "Player") { id name } }`}
      events(dataType: Deaths, hostilityType: Friendlies, fightIDs: [${fightIds.join(',')}], startTime: ${start}, endTime: 1e13, limit: 10000) { data nextPageTimestamp }
    } } }`);
    const report = data.reportData?.report;
    if (!report) throw new Error(`no log ${code}`);
    if (!ends) {
      ends = new Map((report.fights || []).map((f) => [f.id, f.endTime]));
      names = new Map((report.masterData?.actors || []).map((a) => [a.id, a.name]));
    }
    for (const e of report.events?.data || []) {
      const end = ends.get(e.fight);
      const name = names.get(e.targetID);
      if (e.type === 'death' && name && end != null && e.timestamp <= end - DEATH_GRACE) dead.get(e.fight)?.add(name);
    }
    if (!report.events?.nextPageTimestamp) break;
    start = report.events.nextPageTimestamp;
  }
  for (const f of fightIds) if (ends.has(f)) out[`${code}:${f}`] = [...dead.get(f)].sort();
  return out;
}

// Each character's kills per boss as [{ p, ok }] for tierParses, looking up the kills of
// bosses whose kill count moved since the store's, and the deaths of logs not read yet.
// Out of points (or offline: already out), what's left waits for the next run (the store
// keeps what was found) and the kills found so far are used
async function killRuns(url, token, raid, members, cfg, rankings, store, offline = false) {
  const zone = (store.kills[raid.id] ||= {});
  const wanted = [];
  for (const m of members) {
    const r = rankings[m.slug];
    if (!r || r.zone !== raid.id) continue;
    const mine = (zone[m.slug] ||= {});
    const role = raidRole(m, cfg);
    for (const x of r.rankings || []) {
      const n = x.totalKills || 0;
      // Looked up again when the kill count moves, or the role they're ranked in (stored
      // without one: dps, as the first lookups were)
      const had = mine[x.encounter.id];
      if (n && (had?.n !== n || (had.role || 'dps') !== role)) wanted.push({ m, boss: x.encounter.id, n });
    }
  }
  let rateLimited = offline;
  let points = null;
  for (let i = 0; i < wanted.length && !rateLimited; i += BATCH) {
    const batch = wanted.slice(i, i + BATCH);
    try {
      const data = await query(url, token, `{
        rateLimitData { limitPerHour pointsSpentThisHour pointsResetIn }
        characterData {
          ${batch.map((w, j) => `k${j}: ${character(w.m, cfg)} { encounterRankings(${[`encounterID: ${w.boss}`, raid.size && `size: ${raid.size}`, metricOf(w.m, cfg)].filter(Boolean).join(', ')}) }`).join('\n')}
        }
      }`);
      points = data.rateLimitData || points;
      batch.forEach((w, j) => {
        const ranks = data.characterData?.[`k${j}`]?.encounterRankings?.ranks;
        if (!ranks) return;
        zone[w.m.slug][w.boss] = {
          n: w.n,
          role: raidRole(w.m, cfg),
          ranks: ranks.filter((k) => k.report?.code && k.rankPercent != null).map((k) => ({ code: k.report.code, fight: k.report.fightID, p: k.rankPercent })),
        };
      });
    } catch (err) {
      rateLimited = err instanceof RateLimited;
      console.warn(`Kill lookups failed for ${batch.map((w) => w.m.name).join(', ')}: ${err.message}`);
    }
  }

  // Logs whose deaths aren't read yet, one request (or a few pages) each
  const unread = new Map();
  for (const bosses of Object.values(zone)) {
    for (const { ranks } of Object.values(bosses)) {
      for (const k of ranks) {
        if (store.fights[`${k.code}:${k.fight}`]) continue;
        if (!unread.has(k.code)) unread.set(k.code, new Set());
        unread.get(k.code).add(k.fight);
      }
    }
  }
  for (const [code, fights] of unread) {
    if (rateLimited) break;
    try {
      Object.assign(store.fights, await logDeaths(url, token, code, [...fights].sort((a, b) => a - b)));
    } catch (err) {
      rateLimited = err instanceof RateLimited;
      console.warn(`Deaths in log ${code} couldn't be read: ${err.message}`);
      // A log that can't be read (made private, say) isn't asked again: its kills count
      if (!rateLimited) for (const f of fights) store.fights[`${code}:${f}`] = [];
    }
  }

  // A kill whose log isn't read yet counts, for now
  const runs = {};
  for (const m of members) {
    const mine = zone[m.slug];
    if (!mine) continue;
    runs[m.slug] = Object.fromEntries(Object.entries(mine).map(([boss, { ranks }]) => [boss, ranks.map((k) => ({
      p: k.p,
      ok: !store.fights[`${k.code}:${k.fight}`]?.includes(m.name),
    }))]));
  }
  if (!offline && (wanted.length || unread.size)) console.log(`Kills: ${raid.name}, ${wanted.length} boss lookup(s), ${unread.size} log(s) read for deaths.`);
  return { runs, rateLimited, points };
}

// ── Who was there ──────────────────────────────────────────────────────────
// For the Loot Council (user, 2027-01-02: shown with who's being left behind). The
// boss kills in a tier's logs with everyone in them, from the logs the kills above are in:
// store.logs: { zoneId: { code: { fightId: { at (ms), boss, who: [names] } } } }. From the fights
// themselves, so one raider's kill is enough for the whole raid's, and a failed parse lookup makes
// no one look absent. A log is read once, and again when a kill in it isn't there yet (read
// while they were still raiding)
export const logQuery = (codes) => `{ reportData {
  ${codes.map((c, i) => `r${i}: report(code: ${str(c)}) { code startTime fights(killType: Kills) { id encounterID startTime friendlyPlayers } masterData { actors(type: "Player") { id name } } }`).join('\n')}
} }`;
export function logKills(report, raid) {
  const names = new Map((report.masterData?.actors || []).map((a) => [a.id, a.name]));
  const bosses = new Set(raid.bosses.map((b) => b.id));
  return Object.fromEntries((report.fights || []).filter((f) => bosses.has(f.encounterID)).map((f) => [f.id, {
    at: report.startTime + f.startTime,
    boss: f.encounterID,
    who: (f.friendlyPlayers || []).map((id) => names.get(id)).filter(Boolean).sort(),
  }]));
}
const LOGS = 3; // logs per request
async function readLogs(url, token, raid, store) {
  const logs = ((store.logs ||= {})[raid.id] ||= {});
  const unread = new Set();
  for (const bosses of Object.values(store.kills[raid.id] || {})) {
    for (const { ranks } of Object.values(bosses)) for (const k of ranks) if (!logs[k.code]?.[k.fight]) unread.add(k.code);
  }
  const codes = [...unread];
  for (let i = 0; i < codes.length; i += LOGS) {
    const batch = codes.slice(i, i + LOGS);
    try {
      const data = await query(url, token, logQuery(batch));
      batch.forEach((code, j) => {
        const report = data.reportData?.[`r${j}`];
        if (report) logs[code] = logKills(report, raid);
      });
    } catch (err) {
      // Kept as they were: the next run asks again
      console.warn(`Attendance: ${batch.length} log(s) couldn't be read: ${err.message}`);
      if (err instanceof RateLimited) return true;
    }
  }
  return false;
}

// The guild's raid nights in a tier, oldest first: [{ at, bosses, who: [names] }]. Kills less than
// NIGHT apart are one night (several people log the same one). Only nights with at least half the
// team (names) in them: not someone's pug. who: those of the team in at least half the night's bosses
const NIGHT = 6 * 36e5;
export function raidNights(logs, team) {
  const kills = Object.values(logs || {}).flatMap((fights) => Object.values(fights)).sort((a, b) => a.at - b.at);
  // Someone's pug the same evening isn't part of it
  const ours = kills.filter((k) => k.who.filter((n) => team.includes(n)).length >= team.length / 2);
  const nights = [];
  for (const k of ours) {
    const last = nights.at(-1);
    if (last && k.at - last.at(-1).at < NIGHT) last.push(k);
    else nights.push([k]);
  }
  return nights.map((night) => {
    const bosses = new Map();
    for (const k of night) bosses.set(k.boss, new Set([...(bosses.get(k.boss) || []), ...k.who]));
    const there = (name) => [...bosses.values()].filter((who) => who.has(name)).length >= bosses.size / 2;
    return { at: new Date(night[0].at).toISOString(), bosses: bosses.size, who: team.filter(there) };
  });
}

// The same tier: zone and size (Naxxramas at 20 isn't Naxxramas at 40)
const sameTier = (a, b) => a?.id === b?.id && a?.size === b?.size;

// members: the characters to look up (with name, slug, spec); previous: last run's
// { raid, parses, past: [{ raid, parses }] }, kept for anyone whose lookup fails or comes back short.
// refreshPast: look the older tiers up again (once a day; their parses rarely change, and
// every tier costs as many points as the current one). store: the kills and deaths found so
// far (see killRuns), changed in place for the caller to save. Returns the same shape
export async function fetchParses(members, cfg, previous, { refreshPast = true, store = { kills: {}, fights: {} } } = {}) {
  const { WCL_CLIENT_ID, WCL_CLIENT_SECRET } = process.env;
  if (!cfg.warcraftlogs) {
    console.log('No Warcraft Logs site in config.json, skipping parses.');
    return null;
  }
  if (!WCL_CLIENT_ID || !WCL_CLIENT_SECRET) {
    console.log('WCL_CLIENT_ID/WCL_CLIENT_SECRET not set, skipping parses.');
    return null;
  }
  const url = `${cfg.warcraftlogs}/api/v2/client`;
  let token;
  let zones;
  try {
    token = await getToken(WCL_CLIENT_ID, WCL_CLIENT_SECRET);
    zones = (await query(url, token, ZONES)).worldData?.zones || [];
  } catch (err) {
    console.log(`::warning::${err.message}; the last run's parses were kept.`);
    return previous;
  }

  // config.json's raidZones: the current tier first, then older ones. Without any, the one
  // Warcraft Logs ranks by default (its current raid), which the first answer names
  const [currentEntry, ...pastEntries] = cfg.raidZones || [];
  let raid = null;
  if (currentEntry) {
    try {
      raid = resolveTier(zones, currentEntry);
    } catch (err) {
      console.log(`::warning::Raid tier ${str(currentEntry)} couldn't be used (${err.message}); using Warcraft Logs' current one.`);
    }
  }
  const pastRaids = pastEntries.flatMap((entry) => {
    try {
      return [resolveTier(zones, entry)];
    } catch (err) {
      console.log(`::warning::Older raid tier ${str(entry)} left out (${err.message}).`);
      return [];
    }
  });

  // Which server each character is on (more than one: see findServers); out of points, the
  // store's as they are
  try {
    await findServers(url, token, members, cfg, store);
  } catch (err) {
    console.warn(`Servers couldn't be looked up: ${err.message}`);
  }
  cfg = { ...cfg, servers: store.servers };
  const roles = Object.fromEntries(members.map((m) => [m.slug, raidRole(m, cfg)]));
  // Who was in the logs found so far, before the parses: they often use up the points, and it costs
  // next to nothing (nothing once read). Those found below are read after them, if there are any left
  if (raid) await readLogs(url, token, raid, store);
  const current = await fetchRankings(url, token, members, cfg, raid?.id, raid?.size);
  let { points } = current;
  if (!raid) {
    const zoneId = Object.values(current.rankings).find((r) => r?.zone)?.zone;
    const zone = zones.find((z) => z.id === zoneId);
    if (zone) raid = tierOf(zones, zone);
  }
  let result = null;
  if (raid) {
    const kept = sameTier(previous?.raid, raid) ? previous.parses : null;
    const k = await killRuns(url, token, raid, members, cfg, current.rankings, store, current.rateLimited);
    points = k.points || points;
    current.rateLimited ||= k.rateLimited;
    if (!current.rateLimited) current.rateLimited = await readLogs(url, token, raid, store);
    result = { raid, parses: tierParses(raid, members, current.rankings, kept, k.runs, roles) };
    console.log(`Parses: ${raid.name}, ${Object.keys(result.parses).length} of ${members.length} characters.`);
  } else if (current.failures) {
    console.log(`::warning::${current.failures} parse lookup(s) failed; the last run's parses were kept.`);
    return previous;
  } else {
    console.log('No parses found for anyone yet.');
  }
  if (current.failures) console.log(`::warning::${current.failures} parse lookup(s) failed; the last run's parses were kept for those.`);

  // Older tiers: last run's as they are, except once a day (refreshPast) and for a tier
  // last run didn't have; a raid of the current season every run. Out of points, the rest
  // keep last run's too
  let rateLimited = current.rateLimited;
  const past = [];
  for (const tier of pastRaids) {
    const before = previous?.past?.find((p) => sameTier(p.raid, tier));
    if (rateLimited || (before && !refreshPast && !tier.current)) {
      if (before) past.push({ raid: tier, parses: before.parses });
      continue;
    }
    const r = await fetchRankings(url, token, members, cfg, tier.id, tier.size);
    points = r.points || points;
    rateLimited = r.rateLimited;
    const k = await killRuns(url, token, tier, members, cfg, r.rankings, store, rateLimited);
    points = k.points || points;
    rateLimited = k.rateLimited;
    const parses = tierParses(tier, members, r.rankings, before?.parses, k.runs, roles);
    past.push({ raid: tier, parses });
    const label = `${tier.name}${tier.size ? ` (${tier.size})` : ''}`;
    console.log(`Parses: ${label}, ${Object.keys(parses).length} of ${members.length} characters.`);
    if (r.failures) console.log(`::warning::${r.failures} ${label} parse lookup(s) failed; the last run's were kept for those.`);
  }
  if (points) console.log(`Warcraft Logs points: ${Math.round(points.pointsSpentThisHour)} of ${points.limitPerHour} spent this hour, resets in ${Math.round(points.pointsResetIn / 60)} min.`);
  if (!result && !past.length) return null;
  return { raid: result?.raid || null, parses: result?.parses || {}, past };
}
