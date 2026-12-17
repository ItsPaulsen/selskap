// Ask Warcraft Logs one GraphQL query and print the answer (Actions → WCL query), for
// looking at logs and the API's shapes without the client keys on a local machine.
// The site's Warcraft Logs host from config.json unless WARCRAFTLOGS is given.
import fs from 'node:fs/promises';
import { getToken } from './parses.mjs';

const cfg = JSON.parse(await fs.readFile(new URL('../site/config.json', import.meta.url), 'utf8'));
const host = process.env.WARCRAFTLOGS || cfg.warcraftlogs || 'https://forever.warcraftlogs.com';
const token = await getToken(process.env.WCL_CLIENT_ID, process.env.WCL_CLIENT_SECRET);
// The whole answer, errors too (a field Warcraft Logs refuses is null in data, why in errors)
const res = await fetch(`${host}/api/v2/client`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: process.env.QUERY }),
});
console.log(JSON.stringify(await res.json(), null, 1));
