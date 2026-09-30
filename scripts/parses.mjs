// Best parses from Warcraft Logs: for each character, their best parse on every boss of
// the current raid tier and the average of those (their "best performance average").
//
// Uses the Warcraft Logs API (v2, GraphQL) with a client ID and secret (GitHub secrets
// WCL_CLIENT_ID and WCL_CLIENT_SECRET); without them this is skipped. The site's host in
// config.json (warcraftlogs) decides which game's logs are asked (sod., classic., ...).
//
// Returns { raid, parses } where raid is { id, name, bosses: [{ id, name }] } in raid
// order and parses is { slug: { avg, best: [per boss, null if not killed] } }.

const TOKEN_URL = 'https://www.warcraftlogs.com/oauth/token';
// Characters per request: aliases let one query ask for many at once
const BATCH = 10;
// Healers are ranked by healing, everyone else by damage
const HEAL_SPECS = new Set(['Holy', 'Discipline', 'Restoration']);

async function getToken(id, secret) {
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
async function query(url, token, body, attempt = 1) {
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

// The zone ID for config.json's raidZone: a number is used as it is, a name is looked up
// among the site's zones (so the config says "Scarlet Enclave", not an ID). Null without one
async function raidZoneId(url, token, raidZone) {
  if (!raidZone) return null;
  if (Number.isInteger(Number(raidZone))) return Number(raidZone);
  const data = await query(url, token, '{ worldData { zones { id name } } }');
  const zone = data.worldData?.zones?.find((z) => z.name.toLowerCase() === String(raidZone).toLowerCase());
  if (!zone) throw new Error('no zone by that name');
  return zone.id;
}

// The tier's name and all its bosses in raid order, so bosses nobody has killed show too.
// The same tier as last run is reused, which saves the query
async function raidInfo(url, token, zoneId, previous) {
  if (previous?.raid?.id === zoneId) return previous.raid;
  const data = await query(url, token, `{ worldData { zone(id: ${zoneId}) { id name encounters { id name } } } }`);
  const z = data.worldData?.zone;
  return z ? { id: z.id, name: z.name, bosses: z.encounters.map((e) => ({ id: e.id, name: e.name })) } : null;
}

// GraphQL takes JSON-style string literals
const str = (s) => JSON.stringify(s);

function characterField(alias, m, cfg, zoneId) {
  const args = [
    zoneId && `zoneID: ${zoneId}`,
    HEAL_SPECS.has(m.spec?.name) && 'metric: hps',
  ].filter(Boolean).join(', ');
  return `${alias}: character(name: ${str(m.name)}, serverSlug: ${str(cfg.realm)}, serverRegion: ${str(cfg.region.toUpperCase())}) {
    zoneRankings${args ? `(${args})` : ''}
  }`;
}

// members: the characters to look up (with name, slug, spec); previous: last run's
// { raid, parses }, kept for anyone whose lookup fails
export async function fetchParses(members, cfg, previous) {
  const { WCL_CLIENT_ID, WCL_CLIENT_SECRET } = process.env;
  if (!WCL_CLIENT_ID || !WCL_CLIENT_SECRET || !cfg.warcraftlogs) {
    console.log('WCL_CLIENT_ID/WCL_CLIENT_SECRET not set, skipping parses.');
    return null;
  }
  const url = `${cfg.warcraftlogs}/api/v2/client`;
  let token;
  try {
    token = await getToken(WCL_CLIENT_ID, WCL_CLIENT_SECRET);
  } catch (err) {
    console.log(`::warning::${err.message}; the last run's parses were kept.`);
    return previous;
  }

  // The tier is config.json's raidZone (a zone name, or its ID), or else the one Warcraft
  // Logs ranks by default (its current raid): then the first answer says which it is, and
  // the rest ask for that one. Looked up before the characters, so running out of points
  // part way can't lose the parses that did come in
  let zoneId = null;
  let raid = null;
  try {
    zoneId = await raidZoneId(url, token, cfg.raidZone);
    if (zoneId) raid = await raidInfo(url, token, zoneId, previous);
  } catch (err) {
    if (err instanceof RateLimited) {
      console.log(`::warning::${err.message}; the last run's parses were kept.`);
      return previous;
    }
    console.log(`::warning::Raid tier "${cfg.raidZone}" couldn't be looked up (${err.message}); using Warcraft Logs' current one.`);
    zoneId = null;
  }

  // Rankings per slug, as Warcraft Logs gives them (undefined: the lookup failed)
  const rankings = {};
  let failures = 0;
  let points = null;
  for (let i = 0; i < members.length; i += BATCH) {
    const batch = members.slice(i, i + BATCH);
    try {
      const data = await query(url, token, `{
        rateLimitData { limitPerHour pointsSpentThisHour pointsResetIn }
        characterData {
          ${batch.map((m, j) => characterField(`c${j}`, m, cfg, zoneId)).join('\n')}
        }
      }`);
      points = data.rateLimitData || points;
      batch.forEach((m, j) => {
        const r = data.characterData?.[`c${j}`]?.zoneRankings;
        // No character (never logged, or hidden) is an answer: they just have no parses
        rankings[m.slug] = r || null;
        zoneId ||= r?.zone || null;
      });
    } catch (err) {
      // Out of points: this batch and the rest keep what they had
      const rest = err instanceof RateLimited ? members.slice(i) : batch;
      failures += rest.length;
      console.warn(`Parses failed for ${rest.map((m) => m.name).join(', ')}: ${err.message}`);
      for (const m of rest) rankings[m.slug] = undefined;
      if (err instanceof RateLimited) break;
    }
  }
  if (points) console.log(`Warcraft Logs points: ${Math.round(points.pointsSpentThisHour)} of ${points.limitPerHour} spent this hour, resets in ${Math.round(points.pointsResetIn / 60)} min.`);
  if (!zoneId) {
    if (!failures) {
      console.log('No parses found for anyone yet.');
      return null;
    }
    console.log(`::warning::${failures} parse lookup(s) failed; the last run's parses were kept.`);
    return previous;
  }
  if (!raid) {
    try {
      raid = await raidInfo(url, token, zoneId, previous);
    } catch (err) {
      console.warn(`Raid tier lookup failed: ${err.message}`);
    }
  }
  if (!raid) return previous;

  const parses = {};
  for (const m of members) {
    const r = rankings[m.slug];
    // Failed lookup: keep what the last run had (only if it's the same tier)
    if (r === undefined) {
      if (previous?.raid?.id === raid.id && previous.parses?.[m.slug]) parses[m.slug] = previous.parses[m.slug];
      continue;
    }
    // Another tier's answer (config changed mid-run, say) isn't this tier's parses
    if (!r || r.zone !== raid.id) continue;
    const byBoss = new Map((r.rankings || []).map((x) => [x.encounter?.id, x]));
    // Whole numbers per boss (95.8 shows as 95, as on Warcraft Logs); none without a kill
    const best = raid.bosses.map((b) => {
      const x = byBoss.get(b.id);
      return x?.totalKills && x.rankPercent != null ? Math.floor(x.rankPercent) : null;
    });
    if (best.every((v) => v == null)) continue;
    // Warcraft Logs' own average; if it's missing, the same thing from the bosses here
    const killed = best.filter((v) => v != null);
    const avg = r.bestPerformanceAverage ?? killed.reduce((n, v) => n + v, 0) / killed.length;
    parses[m.slug] = { avg: Math.round(avg * 10) / 10, best };
  }
  if (failures) console.log(`::warning::${failures} parse lookup(s) failed; the last run's parses were kept for those.`);
  console.log(`Parses: ${raid.name}, ${Object.keys(parses).length} of ${members.length} characters.`);
  return { raid, parses };
}
