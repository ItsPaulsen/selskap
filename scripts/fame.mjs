// The hall of fame (the trophy sheet): the first three to max level, and each raid's best
// three by average parse. Kept in roster.json and carried from run to run rather than
// worked out on the page, so a record stays when its holder leaves the guild or the raid
// team (their parses are no longer fetched then):
//   race    the raid team's first three to max level, as the roster's podium has them: a max
//           event (scripts/events.mjs) counts when its character is on the raid team in the
//           run that logged it (any event the first time, before there was a hall of fame).
//           Places only follow those ahead, so it settles once three have dinged
//   raids   per raid tier, the best three averages. Open while the tier is current (the
//           current tier, or an older one marked current in config.json's raidZones): each
//           run takes last run's three, puts this run's averages over them and keeps the best,
//           so someone who's gone keeps their place. Locked (lockedAt) once it's neither, and
//           never changed after that, also once the fetch stops tracking it
// Places as the race's podium gives them: one more than the number ahead, so equals share a
// place. Names and classes are kept with each place, for those no longer in the roster.
// After moving to another guild the fetch starts over (previous is null), so does this.

import { isRaider } from '../site/officer-rules.mjs';
import { reachedAt } from './events.mjs';

export const PLACES = 3;

// The best PLACES places of a list, best first: better(a, b) when a is ahead of b
function placed(list, better) {
  return list
    .map((e) => ({ ...e, place: 1 + list.filter((o) => better(o, e)).length }))
    .filter((e) => e.place <= PLACES)
    .sort((a, b) => a.place - b.place || a.name.localeCompare(b.name));
}

// previous is the last run's roster.json (null on the first run, or after a guild switch);
// members, raid, pastRaids and events this run's (events with all before), cfg config.json;
// at the run's time
export function updateFame(previous, members, raid, pastRaids, events, cfg, at) {
  const before = previous?.fame || { race: [], raids: [] };
  const bySlug = new Map(members.map((m) => [m.slug, m]));
  // A place's character: as they are now, or as they were when last seen
  const who = (slug, kept) => {
    const m = bySlug.get(slug);
    return { slug, name: m?.name ?? kept.name, classId: m?.classId ?? kept.classId ?? null };
  };

  const dinged = events.filter((e) => e.type === 'max' && (!previous?.fame || e.at === at)
    && bySlug.has(e.slug) && isRaider(bySlug.get(e.slug), cfg.gearMinLevel)
    && !before.race.some((r) => r.slug === e.slug));
  const race = placed(
    [...before.race.map((r) => ({ ...r, ...who(r.slug, r) })), ...dinged.map((e) => ({ ...who(e.slug, e), at: reachedAt(e) }))],
    (a, b) => a.at < b.at,
  );

  const tracked = [
    raid && { raid, current: true, of: (m) => m.parses },
    ...pastRaids.map((t) => ({ raid: t, current: !!t.current, of: (m) => m.pastParses?.[t.id] })),
  ].filter(Boolean);
  const raids = tracked.map(({ raid: r, current, of }) => {
    const kept = before.raids.find((p) => p.id === r.id);
    if (kept?.lockedAt) return kept;
    const best = new Map((kept?.top || []).map((e) => [e.slug, { ...who(e.slug, e), avg: e.avg }]));
    for (const m of members) {
      const avg = of(m)?.avg;
      if (avg != null) best.set(m.slug, { ...who(m.slug, m), avg });
    }
    const top = placed([...best.values()], (a, b) => a.avg > b.avg);
    return { id: r.id, name: r.name, top, ...(!current && { lockedAt: at }) };
  });
  // Tiers the fetch no longer tracks: as they were, locked
  for (const p of before.raids) {
    if (!raids.some((r) => r.id === p.id)) raids.push(p.lockedAt ? p : { ...p, lockedAt: at });
  }
  return { race, raids };
}
