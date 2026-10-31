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
| `site/config.json` | Which guild, realm and raids to track |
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

## Switching to WoW Forever

Switch once Blizzard's API has Forever characters. Forever has no realms, only rulesets
(ours: PvP). Blizzard's API addresses a guild by realm slug, so `realm` becomes the slug it
gives the PvP ruleset (the guild's armory URL shows it).

1. **Check the new values first:** Actions → *Check guild* → Run workflow, with the new
   namespace, ruleset slug (the `realm` field), guild and Warcraft Logs site. It changes
   nothing; a red run says what's wrong.
2. **Edit `site/config.json`:**

   | Key | Now | Forever |
   |---|---|---|
   | `namespace` | `profile-classic1x-eu` | Forever's profile namespace |
   | `realm` | `living-flame` | The PvP ruleset's slug |
   | `guild` | `selskap` | The new guild's slug |
   | `gearMinLevel` | `60` | `1` |
   | `warcraftlogs` | `https://sod.warcraftlogs.com` | Forever's Warcraft Logs site |
   | `raidZones` | Scarlet Enclave, Naxxramas | Remove it until a raid is logged, then `[{ "name": "Hyjal Summit", "size": 20 }, { "name": "Barrow Deeps", "size": 10, "current": true }]` |
   | `wowsims` | `wowsims/sod` | Forever's WoWSims repo, plus its specs in `loot-specs.mjs` |

   Ranks 0–2 (GM, officer, raider) are the raid team, so keep that order in the new guild.
   Forever's talents are new, so also run `node scripts/talent-trees.mjs forever` (no keys
   needed): it rewrites `site/talent-trees.json`, the talent dialog's trees.
3. **Commit, push, then Actions → *Fetch roster* → Run workflow.** The log should say
   "starting over": nothing from the old guild carries over.
4. **Check the site.** Until 20 raiders are max level, the roster sorts by level and
   "Henger etter" goes by XP instead of gear. Both switch back on their own.
5. **New `site/assets/preview.jpg`** (a 1200×630 screenshot) once the new roster is up.

To go back, restore `site/data/history.enc.json` from the last commit before the switch.
