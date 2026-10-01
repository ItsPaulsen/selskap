# Guild roster

Roster and gear overview for a WoW guild, using the Battle.net API.

- `config.json`: which guild to track (region, realm, guild, namespace, rank names)
- `scripts/fetch.mjs`: fetches roster + gear, writes `data/roster.json`
- `scripts/parses.mjs`: best parses from Warcraft Logs, for the same file
- `scripts/officer.mjs`: the encrypted officer stats (last login, best gear, upgrades)
- `officer-rules.mjs`: the officer tiles' rules, shared by the fetch and the page
- `.github/workflows/fetch.yml`: runs the script every hour and commits new data
- `test/`: tests for the officer stats (`node --test`)
- `index.html`, `styles.css`, `app.js`: the dashboard (static, no build step)

## Switching to WoW Forever

Switch once Blizzard's API has Forever characters, whenever that is: launch day or
days later with everyone around level 40 makes no difference. Until then the site
keeps showing this guild as it is now.

**1. Find Forever's API values.** Blizzard's API docs list the profile namespace for
each Classic game (today's is `profile-classic1x-eu`). The realm and guild are the slugs
in the guild's armory URL (lowercase, dashes for spaces).

**2. Change `config.json`:**

| Key | Now | For Forever |
|---|---|---|
| `namespace` | `profile-classic1x-eu` | Forever's profile namespace |
| `realm` | `living-flame` | the new realm's slug |
| `guild` | `selskap` | the new guild's slug |
| `gearMinLevel` | `60` | `1`, or the list stays empty until people hit 60 |
| `warcraftlogs` | `https://sod.warcraftlogs.com` | the Warcraft Logs site that lists Forever's logs |
| `raidZones` | `["Scarlet Enclave", { "name": "Naxxramas", "size": 20 }]` | remove it until Forever has a raid logged, then its tiers, newest first |

`maxLevel` (60), `raidSize` (20) and `behindIlvl` stay. Ranks 0 to 2 (GM, officer,
raider) count as the raid team, so give the new guild the same rank order.

**3. Commit, push and run it.** Then Actions → Fetch roster → Run workflow, so you
don't wait for the hour. Its log should say "The roster was for … now …: starting over"
and the same for the officer history: nothing from this guild carries over, since a
character with the same name on the new realm is someone else.

**4. Check the site.** While fewer than 20 raiders are max level:

- everyone shows with their level on the spec icon, sorted by level, and the sort menu
  is hidden (Level is the only sort); Item level comes once 20 are max level, and Parse
  and "Mangler enchant" once 20 have parses
- officer mode: "Henger etter" and "Mangler enchant" are empty (they only count max
  level), "Inaktive" works from the first run, and the tiles' lines come back after 3 days

**Going back** to the old realm also starts over. The old officer history is still in git:
restore `data/history.enc.json` from the last commit before the switch.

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

## Changing the officer password

Add the old one as the secret `OFFICER_PASSWORD_PREVIOUS`, then set the new
`OFFICER_PASSWORD`. After the next run has re-encrypted the officer data, the
previous one can be deleted. Without it, the run fails and leaves the history as it is.

## Run locally

    CLIENT_ID=xxx CLIENT_SECRET=yyy node scripts/fetch.mjs
    python3 -m http.server 4321 --bind 127.0.0.1

Then open http://localhost:4321

## Tests

    node --test

The officer stats (item level average, best gear, the tile rules) are tested in `test/`,
with nothing to install. GitHub runs them on every push that changes code.
