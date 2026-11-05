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
// null if not killed], kills: [per boss] } }, and past is the older tiers as [{ raid, parses }],
// newest first. Kills tell a new parse from a percentile that moved on its own (events.mjs).

const TOKEN_URL = 'https://www.warcraftlogs.com/oauth/token';
// Characters per request: aliases let one query ask for many at once
const BATCH = 10;
// Healers are ranked by healing, everyone else by damage
const HEAL_SPECS = new Set(['Holy', 'Discipline', 'Restoration']);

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

// The hour's points are used up (every query costs points, 3600 an hour on a free
// client): waiting a few seconds won't help, so the run stops asking
class RateLimited extends Error {}

// One GraphQL request. Server errors and dropped connections get a few more tries (1s,
// 2s, ... apart), as with the Battle.net API; a rate limit ends the run's lookups.
export async function query(url, token, body, attempt = 1) {
  const retry = async () => {
    await new Promise((r) => setTimeout(r, 1000 * attempt));
    return query(url, token, body, attempt + 1);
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

function characterField(alias, m, cfg, zoneId, size) {
  const args = [
    zoneId && `zoneID: ${zoneId}`,
    size && `size: ${size}`,
    HEAL_SPECS.has(m.spec?.name) && 'metric: hps',
  ].filter(Boolean).join(', ');
  return `${alias}: character(name: ${str(m.name)}, serverSlug: ${str(cfg.realm)}, serverRegion: ${str(cfg.region.toUpperCase())}) {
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

// One tier's parses per slug, { avg, best: [per boss, null if not killed], kills }, from its
// rankings. kept: last run's parses for this same tier, for anyone whose lookup failed or
// whose answer shows fewer kills than they had (kills never go down: Warcraft Logs
// sometimes answers with a character's rankings half or wholly missing, and taking that
// would make their old 99s news again when the rest comes back; see events.mjs)
export function tierParses(raid, members, rankings, kept) {
  const parses = {};
  for (const m of members) {
    const now = parsesOf(raid, rankings[m.slug]);
    const before = kept?.[m.slug];
    if (before && (rankings[m.slug] === undefined || totalKills(now) < totalKills(before))) parses[m.slug] = before;
    else if (now) parses[m.slug] = now;
  }
  return parses;
}

// One character's parses for a tier from Warcraft Logs' answer, or null if it has none
function parsesOf(raid, r) {
  // Another tier's answer (config changed mid-run, say) isn't this tier's parses
  if (!r || r.zone !== raid.id) return null;
  const byBoss = new Map((r.rankings || []).map((x) => [x.encounter?.id, x]));
  // Whole numbers per boss (95.8 shows as 95, as on Warcraft Logs); none without a kill
  const best = raid.bosses.map((b) => {
    const x = byBoss.get(b.id);
    return x?.totalKills && x.rankPercent != null ? Math.floor(x.rankPercent) : null;
  });
  if (best.every((v) => v == null)) return null;
  // Warcraft Logs' own average; if it's missing, the same thing from the bosses here
  const killed = best.filter((v) => v != null);
  const avg = r.bestPerformanceAverage ?? killed.reduce((n, v) => n + v, 0) / killed.length;
  const kills = raid.bosses.map((b) => byBoss.get(b.id)?.totalKills || 0);
  return { avg: Math.round(avg * 10) / 10, best, kills };
}

// The same tier: zone and size (Naxxramas at 20 isn't Naxxramas at 40)
const sameTier = (a, b) => a?.id === b?.id && a?.size === b?.size;

// members: the characters to look up (with name, slug, spec); previous: last run's
// { raid, parses, past: [{ raid, parses }] }, kept for anyone whose lookup fails or comes back short.
// refreshPast: look the older tiers up again (once a day; their parses rarely change, and
// every tier costs as many points as the current one). Returns the same shape
export async function fetchParses(members, cfg, previous, { refreshPast = true } = {}) {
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
    result = { raid, parses: tierParses(raid, members, current.rankings, kept) };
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
    const parses = tierParses(tier, members, r.rankings, before?.parses);
    past.push({ raid: tier, parses });
    const label = `${tier.name}${tier.size ? ` (${tier.size})` : ''}`;
    console.log(`Parses: ${label}, ${Object.keys(parses).length} of ${members.length} characters.`);
    if (r.failures) console.log(`::warning::${r.failures} ${label} parse lookup(s) failed; the last run's were kept for those.`);
  }
  if (points) console.log(`Warcraft Logs points: ${Math.round(points.pointsSpentThisHour)} of ${points.limitPerHour} spent this hour, resets in ${Math.round(points.pointsResetIn / 60)} min.`);
  if (!result && !past.length) return null;
  return { raid: result?.raid || null, parses: result?.parses || {}, past };
}
