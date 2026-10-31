<p align="center">
  <img src="assets/icon-192.png" width="96" height="96" alt="">
</p>

<h1 align="center">Selskap</h1>

<p align="center">
  Roster, gear, parses and Loot Council for a WoW guild.<br>
  <a href="https://selskap.kristianpaulsen.com">selskap.kristianpaulsen.com</a>
</p>

---

Static site, no build step. A GitHub Action fetches the guild every hour (Battle.net +
Warcraft Logs) and commits `data/`; Vercel serves the pages and a few functions.

## Run locally

```bash
node scripts/serve.mjs
```

Open http://localhost:4321. To fetch fresh data yourself:

```bash
CLIENT_ID=… CLIENT_SECRET=… node scripts/fetch.mjs
```

## Test

```bash
node --test
```

Nothing to install. GitHub runs the tests on every push that changes code.

## Where things are

| | |
|---|---|
| `index.html` `app.js` `styles.css` | The roster |
| `loot.html` `loot.js` `loot.css` | The Loot Council (`/loot`, officers only) |
| `ui.mjs` `themes.mjs` `search.mjs` `item-tips.mjs` | Shared by both pages |
| `*-rules.mjs` | Officer tiles and loot rules, shared by the page, the fetch and the tests |
| `config.json` | Which guild, realm and raids to track |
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
  99s and 100s) in `data/roster.json` and posts it to Discord.
- **Officer data** is encrypted with `OFFICER_PASSWORD` (`data/*.enc.json`).
- **Loot Council edits** live in Upstash Redis (via Vercel), with a daily keep-alive and an
  encrypted backup in `data/loot-edits.enc.json`. To restore it, follow the comment at the top of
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

Switch once Blizzard's API has Forever characters.

1. **Check the new values first:** Actions → *Check guild* → Run workflow, with the new
   namespace, realm, guild and Warcraft Logs site. It changes nothing; a red run says what's wrong.
2. **Edit `config.json`:**

   | Key | Now | Forever |
   |---|---|---|
   | `namespace` | `profile-classic1x-eu` | Forever's profile namespace |
   | `realm` / `guild` | `living-flame` / `selskap` | Slugs from the armory URL |
   | `gearMinLevel` | `60` | `1` |
   | `warcraftlogs` | `https://sod.warcraftlogs.com` | Forever's Warcraft Logs site |
   | `raidZones` | Scarlet Enclave, Naxxramas | Remove it until a raid is logged, then `[{ "name": "Hyjal Summit", "size": 20 }, { "name": "Barrow Deeps", "size": 10, "current": true }]` |
   | `wowsims` | `wowsims/sod` | Forever's WoWSims repo, plus its specs in `loot-specs.mjs` |

   Ranks 0–2 (GM, officer, raider) are the raid team, so keep that order in the new guild.
3. **Commit, push, then Actions → *Fetch roster* → Run workflow.** The log should say
   "starting over": nothing from the old guild carries over.
4. **Check the site.** Until 20 raiders are max level, the roster sorts by level and
   "Henger etter" goes by XP instead of gear. Both switch back on their own.
5. **New `assets/preview.jpg`** (a 1200×630 screenshot) once the new roster is up.

To go back, restore `data/history.enc.json` from the last commit before the switch.
