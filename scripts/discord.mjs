// Posts what's new (scripts/events.mjs) to Discord through a webhook: one message per fetch,
// one compact embed per event: the class colour on its bar, their portrait small by the name. The fetch writes this
// run's new events to a file; the workflow runs this after the data is pushed, so a push
// that fails can't have the next run post the same events again.
// Run: DISCORD_WEBHOOK=https://discord.com/api/webhooks/… node scripts/discord.mjs <events file>
//      DISCORD_WEBHOOK=… node scripts/discord.mjs --test   (a sample from the roster, to see the look)
// Without DISCORD_WEBHOOK it posts nothing. Its name and picture are the webhook's own, set in
// Discord (channel settings → Integrations → Webhooks), so they can change without a commit.

import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { CLASSES } from '../site/classes.mjs';
import { isRaider } from '../site/officer-rules.mjs';

export const SITE = 'https://selskap.kristianpaulsen.com';
// Discord's limit of embeds in one message
const PER_MESSAGE = 10;
// The same order as the page's feed for events of one run: a 100 first, then a 99, a
// milestone last
const RANK = { boss: 0, avg: 2, max: 3, first: 4 };
const rank = (e) => RANK[e.type] + (e.type === 'boss' && e.value < 100 ? 1 : 0);

// The line after the name, the page's wording, with the number in bold and the raid of an
// average or a boss parse (two raids run side by side)
function what(e, maxLevel) {
  if (e.type === 'max') return `dinget **${maxLevel}**${e.first ? ' først' : ''}`;
  if (e.type === 'first') return `dinget **${e.level}** først`;
  if (e.type === 'avg') return `har **${e.value.toFixed(1)}** i snitt i ${e.raidName}`;
  return `parset **${e.value}** på ${e.bossName} i ${e.raidName}`;
}

// The webhook bodies for events (one run's), with members from roster.json for class and
// portrait. Empty when there's nothing to say
export function discordMessages(events, members, maxLevel) {
  const bySlug = new Map(members.map((m) => [m.slug, m]));
  const embeds = [...events].sort((a, b) => rank(a) - rank(b)).map((e) => {
    const m = bySlug.get(e.slug);
    const color = CLASSES[m?.classId]?.color;
    // The embed's author line: the name, linking to their page, with the portrait small and
    // round beside it (a thumbnail would make each card several lines tall)
    return {
      author: { name: e.name, url: `${SITE}/${e.slug}`, ...(m?.avatar && { icon_url: m.avatar }) },
      description: what(e, maxLevel),
      ...(color && { color: parseInt(color.slice(1), 16) }),
    };
  });
  const messages = [];
  for (let i = 0; i < embeds.length; i += PER_MESSAGE) {
    // Never pings anyone, whatever a name says
    messages.push({ embeds: embeds.slice(i, i + PER_MESSAGE), allowed_mentions: { parse: [] } });
  }
  return messages;
}

async function post(webhook, body) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) return;
    // Rate limited: wait as long as Discord asks, then try again
    if (res.status === 429) {
      const { retry_after: wait = 1 } = await res.json().catch(() => ({}));
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      continue;
    }
    throw new Error(`Discord answered ${res.status}: ${await res.text()}`);
  }
  throw new Error('Discord kept rate limiting');
}

// A made-up run from the real roster, one event of each kind, to see how it looks
function sample(roster) {
  const raiders = roster.members.filter((m) => isRaider(m, roster.gearMinLevel));
  const [a, b, c, d] = [0, 1, 2, 3].map((i) => raiders[i % raiders.length]);
  const who = (m) => ({ slug: m.slug, name: m.name });
  return [
    { type: 'boss', ...who(a), value: 100, bossName: roster.raid?.bosses[0]?.name || 'Balnazzar', raidName: roster.raid?.name || 'Scarlet Enclave' },
    { type: 'avg', ...who(b), value: 96.4, step: 96, raidName: roster.raid?.name || 'Scarlet Enclave' },
    { type: 'max', ...who(c), first: true },
    { type: 'first', ...who(d), level: 50 },
  ];
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const webhook = process.env.DISCORD_WEBHOOK;
  const arg = process.argv[2];
  if (!webhook) {
    console.log('No DISCORD_WEBHOOK: nothing posted.');
    process.exit();
  }
  const root = new URL('../site/', import.meta.url);
  const roster = JSON.parse(await fs.readFile(new URL('data/roster.json', root), 'utf8'));
  const cfg = JSON.parse(await fs.readFile(new URL('config.json', root), 'utf8'));
  let events;
  if (arg === '--test') events = sample(roster);
  else {
    // No file: the fetch had nothing new (or didn't get that far)
    try { events = JSON.parse(await fs.readFile(arg, 'utf8')); } catch { events = []; }
  }
  const messages = discordMessages(events, roster.members, cfg.maxLevel || 60);
  for (const body of messages) await post(webhook, body);
  console.log(messages.length ? `Posted ${events.length} event(s) to Discord.` : 'Nothing new to post.');
}
