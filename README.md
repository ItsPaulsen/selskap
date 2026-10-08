# Guild roster

Roster and gear overview for a WoW guild, using the Battle.net API.

- `config.json`: which guild to track (region, realm, guild, namespace, rank names)
- `scripts/fetch.mjs`: fetches roster + gear, writes `data/roster.json`
- `scripts/blizzard.mjs`: the Battle.net API (token and requests), for the fetch and the check
- `scripts/check.mjs`: checks another guild's or game's settings before switching, writes nothing
- `scripts/parses.mjs`: best parses from Warcraft Logs, for the same file
- `scripts/officer.mjs`: the encrypted officer stats (last login, best gear, upgrades)
- `scripts/events.mjs`: what's new since the last run, for the "Nytt" sheet and the race to 60
- `officer-rules.mjs`: the officer tiles' rules, shared by the fetch and the page
- `scripts/wowsims.mjs`: BiS lists, stat weights and items from WoWSims, for the loot council (`data/loot.json`, only re-read when WoWSims has a new commit; `node scripts/wowsims.mjs` also lists each raider's BiS)
- `loot-specs.mjs`: which WoWSims spec and gear set each spec gets, per WoWSims repo
- `loot.html`, `loot.js`, `loot.css`: the Loot Council page (`/loot`, officers only): each raider's target per slot, competition, and who should get an item that dropped
- `loot-rules.mjs`: the Loot Council's rules (targets, what someone has, competition, upgrade %), shared by the page and the tests
- `ui.mjs`, `item-tips.mjs`, `officer-login.mjs`: what both pages share (design system pieces, item tooltips, the officer login)
- `links.mjs`: who a character's link points to (full slug, or a first name while it's unique), shared by the page and the link preview
- `api/loot.mjs`, `api/_loot-store.mjs`, `api/keepalive.mjs`: the Loot Council's edits in Upstash, and its daily keep-alive
- `scripts/loot-backup.mjs`, `scripts/loot-restore.mjs`: the edits' encrypted copy in the repo, and putting it back
- `.github/workflows/fetch.yml`: runs the script every hour and commits new data
- `.github/workflows/check.yml`: runs the check from the Actions tab ("Check guild")
- `test/`: tests for the officer stats, what's new and the link preview (`node --test`)
- `index.html`, `styles.css`, `app.js`: the dashboard (static, no build step)
- `classes.mjs`: class names and colours, shared by the page and the link preview
- `assets/preview.jpg`: the picture a shared link to the front page shows (Discord and the like)
- `api/character.mjs`, `api/_preview.mjs`, `vercel.json`: a character's link (below)
- `scripts/serve.mjs`: the site locally, routed as on Vercel

A link to one character is the address with their name after it
(`https://selskap.kristianpaulsen.com/henthe`): it opens the page on them, and the address
bar shows it whenever a character is open. Shared in Discord, it shows their portrait, name,
spec, parse and item level, small beside the text; the front page keeps the big screenshot.
Vercel routes such a path to `api/character.mjs`, which serves the page with that
character's preview tags. Older `#henthe` links still open the character.

## Switching to WoW Forever

Switch once Blizzard's API has Forever characters, whenever that is: launch day or
days later with everyone around level 40 makes no difference. Until then the site
keeps showing this guild as it is now.

**1. Find Forever's API values.** Blizzard's API docs list the profile namespace for
each Classic game (today's is `profile-classic1x-eu`). The realm and guild are the slugs
in the guild's armory URL (lowercase, dashes for spaces).

**Check them** before changing anything: Actions → Check guild → Run workflow, with the
new namespace, realm, guild and Warcraft Logs site (blank fields keep `config.json`'s). It
finds the guild, fetches one character's gear and an item, looks up `raidZones`, and says
what the site would show. It writes nothing; a red run says what's wrong.

**2. Change `config.json`:**

| Key | Now | For Forever |
|---|---|---|
| `namespace` | `profile-classic1x-eu` | Forever's profile namespace |
| `realm` | `living-flame` | the new realm's slug |
| `guild` | `selskap` | the new guild's slug |
| `gearMinLevel` | `60` | `1`, or the list stays empty until people hit 60 |
| `warcraftlogs` | `https://sod.warcraftlogs.com` | the Warcraft Logs site that lists Forever's logs |
| `raidZones` | `["Scarlet Enclave", { "name": "Naxxramas", "size": 20 }]` | remove it until Forever has a raid logged, then Hyjal Summit first and Barrow Deeps with `"current": true` (see Parses) |
| `wowsims` | `wowsims/sod` | WoWSims' Forever repo once it exists, plus its specs in `loot-specs.mjs` (run `node scripts/wowsims.mjs` to see who gets which BiS); until then the loot council has no BiS lists |

`maxLevel` (60), `raidSize` (20), `behindIlvl` and `behindXp` stay. Ranks 0 to 2 (GM, officer,
raider) count as the raid team, so give the new guild the same rank order.

**3. Commit, push and run it.** Then Actions → Fetch roster → Run workflow, so you
don't wait for the hour. Its log should say "The roster was for … now …: starting over"
and the same for the officer history: nothing from this guild carries over, since a
character with the same name on the new realm is someone else.

**4. Check the site.** While fewer than 20 raiders are max level:

- everyone shows with their level on the spec icon, sorted by level, and the sort menu
  is hidden (Level is the only sort); Item level comes once 20 are max level, and Parse
  and "Mangler enchant" once 20 have parses
- officer mode: "Henger etter" goes by level instead of gear: raiders with less than
  `behindXp` (0.6, so 60%) of the XP the team's median raider has, who also gained less XP
  than the others levelling this week (XP, since higher levels take longer). It counts nobody on the first day (no week to compare yet) and turns back
  into the gear tile by itself once 20 raiders are max level. "Mangler enchant" is left
  out until then (nobody enchants levelling gear), "Inaktive" works from the first run,
  and the tiles' lines come back after 3 days

**5. A new preview picture.** `assets/preview.jpg` is a 1200×630 screenshot of the site, so
it still shows this guild's characters. Take a new one once the new roster is up.

**Going back** to the old realm also starts over. The old officer history is still in git:
restore `data/history.enc.json` from the last commit before the switch.

## What's new ("Nytt")

Each run compares the roster with the last one and logs what's new in `data/roster.json`
(`events`): a character reaching max level (the first of the raid team there says "først"),
the first of the raid team to reach 10, 20, 30, 40 and 50 (only the first: two in the same run
both count, anyone after that doesn't), an average of 95 or more in a raid of the current
season and then each new whole number (96, 97, ...), and a 99 or 100 on a boss there (a 99 that becomes a 100 is news twice). Each happens
once per character (and raid, and boss, and step; an average that dips and climbs back says
nothing new), and only changes count: nothing is logged on the first run, after switching guilds, or for a
tier the last run didn't track, so turning it on never floods the list with old 100s. Times
are the fetch's, so to the hour.

The page shows the newest of the last 30 days in a pill under the title (with a card or two
stacked behind it while more are unseen), which opens them all as a timeline, newest first, with
how long ago and a dot on what's new since the sheet was last opened. When one run finds several, a 100 leads, then a 99, an average, then a ding to max level, then a
milestone.

Until parses rank the raid team, the podium lights go to the first three to reach max
level, by those times: two who got there in the same hour share a place. A character who
was already max level when the site first saw them has no time, so no place.

## Parses (Warcraft Logs)

Best parses come from the Warcraft Logs API. Create a client at
https://www.warcraftlogs.com/api/clients (any name, redirect URL can be
https://localhost) and add its ID and secret as the GitHub secrets
`WCL_CLIENT_ID` and `WCL_CLIENT_SECRET`. The next hourly run fills them in.
Without them the site works as before, just without parses.

The raid tiers are `raidZones` in `config.json`, newest first, by name as Warcraft
Logs spells it (a zone ID works too). The first is the current tier, which the list
sorts by; the rest are the older tiers the parse sheet switches to, looked up once a
day (their parses rarely change, and each tier costs as many points as the current
one). A raid ranked by size takes `{ "name": "Naxxramas", "size": 20 }`; without a
size, Warcraft Logs' default for that raid is used. Without `raidZones`, Warcraft
Logs' current raid is used.

A raid that runs beside the main one in the same season (Barrow Deeps beside Hyjal Summit)
takes `"current": true`: it's looked up every hour like the main raid, and its 99s, 100s and
averages are news in the Nytt sheet and on Discord. The first entry stays the main raid,
which the parse sort, the podium and the number under each name go by:
`[{ "name": "Hyjal Summit", "size": 20 }, { "name": "Barrow Deeps", "size": 10, "current": true }]`.

## Discord

The fetch posts what's new to a Discord channel through a webhook: one message per run,
one card per event, once the data is pushed. Make a webhook in the channel (Edit Channel →
Integrations → Webhooks; its name and picture are what the posts show, change them there
whenever) and add its URL as the GitHub secret `DISCORD_WEBHOOK`. Without it nothing is
posted. To see how it looks, post a sample from the roster:

    DISCORD_WEBHOOK=https://discord.com/api/webhooks/… node scripts/discord.mjs --test

## Loot Council on Vercel

The officers' edits (awards, changed targets) live in an Upstash Redis database connected to
the Vercel project (Storage → Upstash for Redis, prefix `KV`, Production and Preview; region
Frankfurt, as the functions in `vercel.json`). The project's environment variables also need
`OFFICER_PASSWORD` (the same as the GitHub secret; change both together) and `CRON_SECRET`
(any long random string).

Upstash archives a free database after 14 days without a command, and between raids nobody
may open the Loot Council that long. So `api/keepalive.mjs` writes a heartbeat to it once a
day, called both by Vercel's cron (`crons` in `vercel.json`; Settings → Cron Jobs) and by the
GitHub Action "Loot Council keep-alive" (`.github/workflows/keepalive.yml`), which opens an
issue if it fails. Both send `CRON_SECRET`, so it's needed as a GitHub secret too (the same
value); nobody else can call it.

The edits exist only in that database, so the hourly fetch also keeps a copy in the repo
(`scripts/loot-backup.mjs`): `data/loot-edits.enc.json`, encrypted with the officer password,
rewritten only when the edits change, and never replaced by an empty database's nothing. It
reads with the GitHub secrets `KV_REST_API_URL` and `KV_REST_API_READ_ONLY_TOKEN` (the database's
page in Vercel: Storage → selskap-loot → .env.local, Show secret). To put it back (a new
database, or one emptied by mistake), run `scripts/loot-restore.mjs` as its first lines say.

## Hourly fetch

GitHub's schedule only runs the fetch every 3 to 7 hours. A Cloudflare Worker
(`cron/hourly-fetch.js`) starts it every hour instead, with a GitHub token that can
only start this repo's workflows (fine-grained, Actions: read and write), as its secret
`GITHUB_TOKEN`, and the cron trigger `17 * * * *`. When the token expires, the fetch falls
back to GitHub's own schedule: make a new token and replace the secret.

## Changing the officer password

Add the old one as the secret `OFFICER_PASSWORD_PREVIOUS`, then set the new
`OFFICER_PASSWORD` (in Vercel's environment variables too, then redeploy). After the next run has re-encrypted the officer data, the
previous one can be deleted. Without it, the run fails and leaves the history as it is.

## Run locally

    CLIENT_ID=xxx CLIENT_SECRET=yyy node scripts/fetch.mjs
    node scripts/serve.mjs

Then open http://localhost:4321

## Tests

    node --test

The officer stats (item level average, best gear, the tile rules) and a character's link preview are tested in `test/`,
with nothing to install. GitHub runs them on every push that changes code.
