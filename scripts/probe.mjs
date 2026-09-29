// Temporary: checks what the appearance endpoint returns for Classic
const { CLIENT_ID, CLIENT_SECRET } = process.env;
const tok = (await (await fetch('https://oauth.battle.net/token', {
  method: 'POST',
  headers: { Authorization: 'Basic ' + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
  body: 'grant_type=client_credentials',
})).json()).access_token;
for (const name of ['fezeles', 'amatonk']) {
  for (const path of ['/appearance', '']) {
    const url = `https://eu.api.blizzard.com/profile/wow/character/living-flame/${name}${path}?namespace=profile-classic1x-eu&locale=en_GB`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${tok}` } });
    if (!path) continue;
    const j = await res.json();
    const rest = Object.fromEntries(Object.entries(j).filter(([k]) => !['_links', 'character', 'items', 'guild_crest', 'playable_race', 'playable_class', 'faction'].includes(k)));
    console.log(`=== ${name}: keys ${Object.keys(j).join(',')}`);
    console.log(JSON.stringify(rest).slice(0, 3000));
  }
}
