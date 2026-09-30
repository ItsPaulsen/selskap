# Guild roster

Roster and gear overview for a WoW guild, using the Battle.net API.

- `config.json`: which guild to track (region, realm, guild, namespace, rank names)
- `scripts/fetch.mjs`: fetches roster + gear, writes `data/roster.json`
- `.github/workflows/fetch.yml`: runs the script every hour and commits new data
- `index.html`, `styles.css`, `app.js`: the dashboard (static, no build step)

## Switching to WoW Forever

When Forever gets API support, update `config.json`:
`namespace`, `realm` and `guild`. Nothing else should need to change.

## Changing the officer password

Add the old one as the secret `OFFICER_PASSWORD_PREVIOUS`, then set the new
`OFFICER_PASSWORD`. After the next run has re-encrypted the officer data, the
previous one can be deleted. Without it, the run fails and leaves the history as it is.

## Run locally

    CLIENT_ID=xxx CLIENT_SECRET=yyy node scripts/fetch.mjs
    python3 -m http.server

Then open http://localhost:8000
