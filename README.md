# Guild roster

Roster and gear overview for a WoW guild, using the Battle.net API.

- `config.json`: which guild to track (region, realm, guild, namespace, rank names)
- `scripts/fetch.mjs`: fetches roster + gear, writes `data/roster.json`
- `.github/workflows/fetch.yml`: runs the script every hour and commits new data
- `index.html`, `styles.css`, `app.js`: the dashboard (static, no build step)

## Switching to WoW Forever

When Forever gets API support, update `config.json`:
`namespace`, `realm` and `guild`. Nothing else should need to change.

## Run locally

    CLIENT_ID=xxx CLIENT_SECRET=yyy node scripts/fetch.mjs
    python3 -m http.server

Then open http://localhost:8000
