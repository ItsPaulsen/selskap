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
    const body = await res.text();
    console.log(`\n=== ${name}${path || ' (profile)'}: ${res.status}\n${body.replace(/"_links":\{[^}]*\}\},?/g, '').slice(0, 2500)}`);
  }
}
