// What's new in the guild, for the page's "Nytt" sheet and the race to max level: the fetch
// compares this run's roster with the last one and adds an event for each of
//   max      a character reached max level (config.maxLevel): the race's places come from these.
//            The first of the raid team to get there has first: true (two in the same run both)
//   first    the first of the raid team to reach a milestone on the way (MILESTONES): only the
//            first, so a run where nobody had it yet (two in that run both have it)
//   avg      their average in a raid of the current season reached AVG_EVENT (95), and after
//            that each new whole number (96, 97, ...): step is the whole number reached
//   boss     a 99 or a 100 on a boss in a raid of the current season (value): a 99 that
//            becomes a 100 later is news twice
// The current season is the current tier plus any older tier marked current in config.json's
// raidZones (Hyjal Summit and Barrow Deeps run side by side). Each happens once per character
// (and raid, and boss, and step): a key that's in the log already isn't added again, and an
// average only counts above the highest step logged, so dips and climbs back say nothing new.
// Times are the fetch's, so to the hour. A max event also has reached: the minute the game's
// "Master <Class>" achievement was earned (masterTime), so two who ding in the same hour don't
// share a place in the race.
//
// Only a new kill makes a parse news. Warcraft Logs' percentiles move by themselves (the
// "today" ranking is redone daily as more logs come in), so a 98 can become a 99 overnight:
// a boss parse counts only with more kills on that boss than last run, and an average step
// only with more kills in that raid. Parses from before kills were stored count as no kill.
//
// Only changes count, never what's already there: no events on the first run, after
// moving to another guild (the fetch starts over), or for a tier the last run didn't
// track. Parses are only looked up for the raid team, so a character joining it with a 100
// from before isn't news either.

import { isRaider, RAIDER_MAX_RANK } from '../site/officer-rules.mjs';

export const AVG_EVENT = 95;
export const MILESTONES = [10, 20, 30, 40, 50];
// The boss parses that are news: rare enough to tell everyone
export const BOSS_EVENT = 99;

// The game's achievement for reaching 60 on a class ("Master Hunter": "Reach level 60 for the
// first time on a Hunter"), from a character's /achievements. The game may count it for the
// whole account, so an alt's older one could show up: only a time within the last day before
// this run counts (now: the run's ISO time). Null without one
const DAY = 864e5;
export function masterTime(achievements, className, now) {
  const done = (achievements?.achievements || []).find((a) => a.achievement?.name === `Master ${className}`)?.completed_timestamp;
  if (!done) return null;
  const end = Date.parse(now);
  return done <= end && done > end - DAY ? new Date(done).toISOString() : null;
}

// When a max event's character got there: the achievement's minute, else the run's time
export const reachedAt = (e) => e.reached ?? e.at;

const keyOf = (e) => [e.type, e.slug, e.raid, e.boss, e.level, e.step, e.value].join(':');
// The whole number an average counts as, 0 under AVG_EVENT. Events logged before steps
// existed were for reaching AVG_EVENT
const stepOf = (avg) => (avg >= AVG_EVENT ? Math.floor(avg) : 0);

// The events to add after this run, oldest first: previous is the last run's roster.json
// (null on the first run), members, raid and pastRaids this run's; reached the max-level
// achievement's time by slug (masterTime) for those who got there this run
export function newEvents(previous, members, raid, cfg, at, pastRaids = [], reached = {}) {
  if (!previous) return [];
  const before = new Map(previous.members.map((m) => [m.slug, m]));
  const seen = new Set((previous.events || []).map(keyOf));
  const added = [];
  const add = (e) => {
    const key = keyOf(e);
    if (seen.has(key)) return;
    seen.add(key);
    added.push({ at, ...e });
  };
  const max = cfg.maxLevel || 60;
  // The current season's raids, each with where its parses sit on a member, this run and
  // last: the current tier in m.parses, a side raid in m.pastParses by zone ID. Only a raid
  // the last run tracked too, so its parses can be compared boss by boss
  const season = [
    raid && { raid, last: previous.raid, of: (m) => m.parses },
    ...pastRaids.filter((t) => t.current).map((t) => ({ raid: t, last: previous.pastRaids?.find((p) => p.id === t.id), of: (m) => m.pastParses?.[t.id] })),
  ].filter((t) => t && t.last?.id === t.raid.id);
  // The highest average step logged per character and raid
  const topStep = new Map();
  for (const e of previous.events || []) {
    if (e.type !== 'avg') continue;
    const key = `${e.slug}:${e.raid}`;
    topStep.set(key, Math.max(topStep.get(key) || 0, e.step ?? AVG_EVENT));
  }
  // The milestones still up for grabs: nobody on last run's raid team had reached them (so
  // switching games with everyone at 40 hands out none of 10 to 40), and none is logged yet.
  // Max level likewise, for the first to get there
  const lastTop = Math.max(0, ...previous.members.filter((m) => isRaider(m, cfg)).map((m) => m.level));
  const taken = new Set((previous.events || []).filter((e) => e.type === 'first').map((e) => e.level));
  const open = MILESTONES.filter((level) => level > lastTop && !taken.has(level));
  const maxOpen = lastTop < max && !(previous.events || []).some((e) => e.type === 'max' && e.first);
  // Max level this run, when: the achievement's minute, never before anyone already logged
  // (that race is told, on the page and in Discord, and stays as told)
  const lastMax = (previous.events || []).filter((e) => e.type === 'max').map(reachedAt).sort().at(-1) ?? '';
  const when = (slug) => {
    const t = reached[slug];
    return t ? (t < lastMax ? lastMax : t) : null;
  };
  // With times, only the earliest of this run's raiders at max is first (equals both)
  const crossing = members.filter((m) => before.get(m.slug)?.level < max && m.level >= max && isRaider(m, cfg));
  const earliest = crossing.map((m) => when(m.slug) ?? at).sort()[0];
  for (const m of members) {
    const was = before.get(m.slug);
    if (!was) continue;
    const who = { slug: m.slug, name: m.name };
    if (was.level < max && m.level >= max) {
      const t = when(m.slug);
      const first = maxOpen && isRaider(m, cfg) && (t ?? at) === earliest;
      add({ type: 'max', ...who, ...(t && { reached: t }), ...(first && { first: true }) });
    }
    // Crossed in this run, so someone joining the raid team at 35 doesn't take 10 to 30
    if (isRaider(m, cfg)) for (const level of open) if (was.level < level && m.level >= level) add({ type: 'first', ...who, level });
    if (!isRaider(was, cfg)) continue;
    // On the raid team by name only, and no parses last run: the fetch hadn't asked for theirs yet,
    // so what it finds first is old, not news (user, 2027-01-02: Shrouded Vanish)
    if (was.rank > RAIDER_MAX_RANK && !was.parses && !Object.keys(was.pastParses || {}).length) continue;
    for (const t of season) {
      const now = t.of(m);
      if (!now) continue;
      const then = t.of(was);
      const inRaid = { raid: t.raid.id, raidName: t.raid.name };
      // Last run's kills on a boss of this run's tier (matched by id), 0 if unknown
      const killsBefore = (bossId) => then?.kills?.[t.last.bosses.findIndex((x) => x.id === bossId)] ?? 0;
      const total = (kills) => (kills || []).reduce((n, k) => n + k, 0);
      // Without kills from last run (parses from before they were stored) nothing is news yet
      const known = !then || Array.isArray(then.kills);
      if (!known || !now.kills) continue;
      // A new whole number from 95 up, above both last run's and the highest logged, after a kill
      const step = stepOf(now.avg);
      if (total(now.kills) > total(then?.kills) && step > stepOf(then?.avg ?? 0) && step > (topStep.get(`${m.slug}:${t.raid.id}`) || 0)) {
        add({ type: 'avg', ...who, ...inRaid, value: now.avg, step });
      }
      t.raid.bosses.forEach((b, i) => {
        const lastBest = then?.best[t.last.bosses.findIndex((x) => x.id === b.id)];
        const best = now.best[i];
        if (best >= BOSS_EVENT && best > (lastBest ?? 0) && now.kills[i] > killsBefore(b.id)) add({ type: 'boss', ...who, ...inRaid, boss: b.id, bossName: b.name, value: best });
      });
    }
  }
  return added;
}
