<p align="center">
  <img src=".github/icon.png" width="96" height="96" alt="">
</p>

<h1 align="center">Selskap</h1>

<p align="center">
  Roster, gear, parses and Loot Council for a WoW guild.<br>
  <a href="https://selskap.kristianpaulsen.com">selskap.kristianpaulsen.com</a>
</p>

---

Static site, no build step. A GitHub Action fetches the guild every hour (Battle.net +
Warcraft Logs) and commits `site/data/`. Vercel serves `site/` as it is, plus the functions in `api/`.

## Run locally

```bash
node scripts/serve.mjs
```

Serves the site on port 4321, routed as on Vercel. The data is what the hourly fetch last
committed, so `git pull` first.

## Where things are

| | |
|---|---|
| `site/` | Everything the browser loads, served as it is |
| `site/index.html` `app.js` `styles.css` | The roster |
| `site/loot.html` `loot.js` `loot.css` | The Loot Council (`/loot`, officers only) |
| `site/*.mjs` | Shared modules: UI, themes, search, item tooltips, and the rules the fetch and tests use too |
| `site/config.json` | Which guild and raids to track |
| `site/data/` | What the fetch writes (roster, parses, encrypted officer data) |
| `scripts/` | The hourly fetch and its parts (Blizzard, parses, officer stats, events, Discord, WoWSims) |
| `api/` | Vercel functions: character link previews, Loot Council edits, keep-alive |
| `cron/hourly-fetch.js` | Cloudflare Worker that starts the fetch every hour |
| `.github/workflows/` | Fetch, check, test, keep-alive |

## How it works

- **Hourly fetch.** GitHub's own schedule only runs every 3–7 hours, so a Cloudflare Worker
  (`17 * * * *`) starts `fetch.yml` with a fine-grained token (Actions: read/write) as its
  secret `GITHUB_TOKEN`. If the token stops working, it falls back to GitHub's schedule.
- **Character links.** `/henthe` opens that character. Vercel sends the path to
  `api/character.mjs`, which adds their preview card for Discord. Old `#henthe` links still work.
- **Nytt.** Each run logs what's new (max level, level milestones, parse averages from 95,
  99s and 100s) in `site/data/roster.json` and posts it to Discord.
- **Officer data** is encrypted with `OFFICER_PASSWORD` (`site/data/*.enc.json`).
- **Loot Council edits** live in Upstash Redis (via Vercel), with a daily keep-alive and an
  encrypted backup in `site/data/loot-edits.enc.json` (not deployed). To restore it, follow the comment at the top of
  `scripts/loot-restore.mjs`.
- **3D characters.** With `modelviewer` in `site/config.json`, the open view shows the
  character in 3D (`site/model3d.mjs`, Wowhead's model viewer) instead of Blizzard's picture,
  on desktop, for races 1–9. The fetch stores each character's look (Blizzard's appearance)
  and each item's display ID (Wowhead's item XML, at most 60 new items a run, slowly, as
  Wowhead turns away quick runs). Wowhead's viewer files come through `/modelviewer`
  (a rewrite in `vercel.json`; `scripts/serve.mjs` does the same locally).

## Secrets

| Secret | Where | For |
|---|---|---|
| `BNET_CLIENT_ID` `BNET_CLIENT_SECRET` | GitHub | Battle.net API |
| `WCL_CLIENT_ID` `WCL_CLIENT_SECRET` | GitHub | Parses ([make a client](https://www.warcraftlogs.com/api/clients)). Optional |
| `DISCORD_WEBHOOK` | GitHub | Nytt posts. Optional |
| `OFFICER_PASSWORD` | GitHub + Vercel | Officer data and Loot Council |
| `CRON_SECRET` | GitHub + Vercel | Keep-alive |
| `KV_REST_API_URL` `KV_REST_API_READ_ONLY_TOKEN` | GitHub | Loot Council backup |
| `GITHUB_TOKEN` | Cloudflare Worker | Starts the hourly fetch |

**Changing the officer password:** set the old one as `OFFICER_PASSWORD_PREVIOUS`, then
set the new `OFFICER_PASSWORD` in GitHub and Vercel and redeploy. Delete the old one after
the next fetch.

## WoW Forever

Switched from Living Flame (Season of Discovery) on 5 Nov 2026. Forever has no realms, so
`site/config.json` has no `realm` and the API paths have none (`/data/wow/guild/selskap`,
`/profile/wow/character/klementin-nen`); namespace `profile-forever-eu`. Blizzard's item data
lacks most Forever items, so item levels come from the gear itself. Characters have a surname,
shown with the name. *Check guild* takes `-` as the realm for none.

Still to do, once each exists:

- **Warcraft Logs:** on since 17 Dec 2026: `warcraftlogs` is Forever's site, `warcraftlogsServer`
  `["pvp", "normal"]` (Warcraft Logs files Forever characters under a ruleset, not a realm, and
  puts some on normal; each is tried in turn and the one found kept), `raidZones`
  Hyjal Summit (20) and Barrow Deeps. A kill where someone died 30 seconds or more before the
  boss doesn't count for them (`scripts/parses.mjs`; each kill and each log's deaths are kept in
  `site/data/wcl.json`). Actions → *WCL query* runs one GraphQL query with the repo's keys.
- **Loot Council:** back on `/loot` since 17 Dec 2026 (it was *Pre-BiS* while the guild geared up
  from dungeons): targets from WoWSims' raid BiS lists, what they have dimmed, the Konkurranse
  chip, and Endre BiS (the pencil in a cell's sheet). In an item's
  sheet, Tildel gives it to a raider at once (a tier token counts as their piece before its quest is
  done; Angre or Fjern takes it back); what they wear, the fetch sees by itself. Specs
  without a raid list join by themselves as WoWSims adds them. Items whose WoWSims and Wowhead
  sources name no raid get theirs from the Lewt addon's data (scripts/data/raid-sources.json;
  rebuild with `node scripts/raid-sources.mjs ../lewt` after updating the addon). `lootZones` adds raids whose drops are
  officer loot without parses on the site (`["Onyxia's Lair"]`, by WoWSims' name); `"loot": false` on
  a `raidZones` entry keeps its parses but not its loot (Barrow Deeps: only Hyjal Summit is raided together). Specs WoWSims
  has no raid list for (Balance; Elemental as a fallback) take Wowhead's BiS guides
  (`scripts/guides.mjs`, read daily into `data/guides.json`); a WoWSims raid list wins once it's there.
  Healers take Wowhead's guides first (Holy Priest and Paladin, Restoration Druid and Shaman), with no
  upgrade % (no healing weights). The upgrade % is WoWSims' own: the fetch runs its command line on each
  raider's BiS set with and without what they wear in the slot (`scripts/sims.mjs`, kept in
  `data/sims.json`; only sets that are new, and the release is pinned there). Stat weights stand in for
  what isn't simmed. `"lootCouncil": false` would turn it back
  into *Pre-BiS* while keeping the parses.
- **Master Lewt** (our addon): `/loot` copies the BiS list it reads (`site/lewt-export.mjs`) and
  offers the addon itself. A new version: put its zip in `site/downloads/`, remove the old one,
  and set `LEWT_VERSION` in `site/loot.js`.
- **PvP ranks:** when they open in Forever, set `"pvpGear": true` so `/loot` offers rank gear
  (until then it only shows what someone in the guild already wears).
- **Enchants not out yet:** `enchantsNotOut` lists enchants WoWSims calls out but the game
  doesn't have yet (by the name the open view shows); the "Mangler enchant" line leaves them
  out. Take a name off when it's in the game. Which slots count for "Mangler enchant" follows
  WoWSims too: the slots its lists enchant in the game's phase (no shoulders until phase 2).
- **BiS lists are held:** WoWSims and the guides are read as before, but a changed item, a new
  list or a new phase waits until it's approved (`scripts/data/bis-lists.json` has the approved
  lists, `site/data/bis-pending.json` what waits). `node scripts/bis-lock.mjs` lists the changes,
  `accept` (or `accept shaman`) approves them; then push and fetch.
- **A raider's own BiS:** `bis` sets items over their list's, by raider, phase and slot
  (`{ "Henth Eh": { "1": { "NECK": 279498 } } }`), on both pages and in the BiS %. The officers'
  changes on `/loot` win over it and reach the front page with the next fetch (`council` on each
  raider in `roster.json`: public, unlike the rest of the officer data).
- **An old BiS kept:** when a list changes and someone already has the old item, `kept` keeps it
  as theirs, by raider, phase and slot, with the list's new item for the info icon in the BiS
  list (`{ "Amaokse Kuå": { "1": { "SHOULDER": { "item": 280903, "now": 278915 } } } }`).
- **Items had but not worn:** the site only sees what's on at logout. `has` lists item IDs by
  raider for the rest (a tier piece bought with its token), so they count as BiS had on `/loot`
  and in the BiS list. As `{ "item": 280879, "at": "2026-12-27" }`, with the day they got it, it
  shows in BiS denne reseten too. The BiS % follows once it's worn; take the entry off then.
- **Roles:** `roles` names each raider's raid role (`"healer"`, `"tank"`, `"dps"`) or the spec
  they play (`"Fury"`), for when their active talents say otherwise. Most don't need one: a
  healer's or tank's other talent group gives the spec, warriors and paladins go by their
  weapons (shield or not), feral druids by the bear or cat list their gear is closer to.
  Only add someone whose list comes out wrong on `/loot`.
- **`site/assets/preview.jpg`:** a new 1200×630 screenshot of the Forever roster.

Until 20 raiders are max level, the roster sorts by level and the officers' "Mangler enchant"
tile is left out. Both switch back on their own.

To go back, restore `site/config.json` and `site/data/history.enc.json` from the last commit before the switch.
