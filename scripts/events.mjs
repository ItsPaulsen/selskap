// What's new in the guild, for the page's "Nytt" sheet and the race to max level: the fetch
// compares this run's roster with the last one and adds an event for each of
//   max      a character reached max level (config.maxLevel): the race's places come from these
//   first    the first of the raid team to reach a milestone on the way (MILESTONES): only the
//            first, so a run where nobody had it yet (two in that run both have it)
//   avg      their average in the current raid tier reached AVG_EVENT (95)
//   perfect  a 100 on a boss in the current raid tier
// Each happens once per character (and tier, and boss): a key that's in the log already
// isn't added again, so an average that dips under 95 and comes back says nothing new.
// Times are the fetch's, so to the hour.
//
// Only changes count, never what's already there: no events on the first run, after
// moving to another guild (the fetch starts over), or for a tier the last run didn't
// track. Parses are only looked up for the raid team, so a character joining it with a 100
// from before isn't news either.

import { isRaider } from '../officer-rules.mjs';

export const AVG_EVENT = 95;
export const MILESTONES = [10, 20, 30, 40, 50];

const keyOf = (e) => [e.type, e.slug, e.raid, e.boss, e.level].join(':');

// The events to add after this run, oldest first: previous is the last run's roster.json
// (null on the first run), members and raid this run's
export function newEvents(previous, members, raid, cfg, at) {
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
  // The same tier as last run, so its parses can be compared boss by boss
  const tracked = raid && previous.raid?.id === raid.id;
  const lastBest = (was, bossId) => was.parses?.best[previous.raid.bosses.findIndex((b) => b.id === bossId)];
  // The milestones still up for grabs: nobody on last run's raid team had reached them (so
  // switching games with everyone at 40 hands out none of 10 to 40), and none is logged yet
  const lastTop = Math.max(0, ...previous.members.filter((m) => isRaider(m, cfg.gearMinLevel)).map((m) => m.level));
  const taken = new Set((previous.events || []).filter((e) => e.type === 'first').map((e) => e.level));
  const open = MILESTONES.filter((level) => level > lastTop && !taken.has(level));
  for (const m of members) {
    const was = before.get(m.slug);
    if (!was) continue;
    const who = { slug: m.slug, name: m.name };
    if (was.level < max && m.level >= max) add({ type: 'max', ...who });
    // Crossed in this run, so someone joining the raid team at 35 doesn't take 10 to 30
    if (isRaider(m, cfg.gearMinLevel)) for (const level of open) if (was.level < level && m.level >= level) add({ type: 'first', ...who, level });
    if (!tracked || !m.parses || !isRaider(was, cfg.gearMinLevel)) continue;
    if (m.parses.avg >= AVG_EVENT && !(was.parses?.avg >= AVG_EVENT)) {
      add({ type: 'avg', ...who, raid: raid.id, raidName: raid.name, value: m.parses.avg });
    }
    raid.bosses.forEach((b, i) => {
      if (m.parses.best[i] === 100 && lastBest(was, b.id) !== 100) {
        add({ type: 'perfect', ...who, raid: raid.id, raidName: raid.name, boss: b.id, bossName: b.name });
      }
    });
  }
  return added;
}
