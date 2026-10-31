// Everyone's level over the last day, for the arrows by the level sort's places on the page
// (app.js, placeMove): how far each has moved since this time yesterday. The roster only has
// today's levels, so the fetch logs them: a new entry when they differ from the last one, and
// it keeps the last day's entries plus the newest from before that (what "a day ago" was,
// however long it's been since anyone levelled). After moving to another guild the fetch
// starts over (previous is null), so does this.

export const LOG_DAY = 864e5;

const sameLevels = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((slug) => a[slug] === b[slug]);

// previous is the last run's roster.json (null on the first run); members this run's; at the
// run's time. Oldest first
export function updateLevelLog(previous, members, at) {
  const log = [...(previous?.levelLog || [])];
  const levels = Object.fromEntries(members.map((m) => [m.slug, m.level]));
  if (!log.length || !sameLevels(log.at(-1).levels, levels)) log.push({ at, levels });
  const recent = log.findIndex((e) => Date.parse(e.at) > Date.parse(at) - LOG_DAY);
  return log.slice(recent === -1 ? log.length - 1 : Math.max(0, recent - 1));
}
