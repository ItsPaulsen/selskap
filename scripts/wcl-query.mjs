// Ask Warcraft Logs one GraphQL query and print the answer (Actions → WCL query), for
// looking at logs and the API's shapes without the client keys on a local machine.
// The site's Warcraft Logs host from config.json unless WARCRAFTLOGS is given.
import fs from 'node:fs/promises';
import { getToken, query } from './parses.mjs';

const cfg = JSON.parse(await fs.readFile(new URL('../site/config.json', import.meta.url), 'utf8'));
const host = process.env.WARCRAFTLOGS || cfg.warcraftlogs || 'https://forever.warcraftlogs.com';
const token = await getToken(process.env.WCL_CLIENT_ID, process.env.WCL_CLIENT_SECRET);
const data = await query(`${host}/api/v2/client`, token, process.env.QUERY);
console.log(JSON.stringify(data, null, 1));
