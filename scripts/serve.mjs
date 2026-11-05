// The site locally, as Vercel serves it: the files as they are, a page's own path (vercel.json's
// rewrites to a file, /loot for loot.html), and a character's path (/ekta) as the page with
// their link preview (api/_preview.mjs, as vercel.json routes it), the API's functions
// (/api/loot runs api/loot.mjs), and Wowhead's model viewer files under /modelviewer. The Loot Council's edits go to .loot-store.json here, and
// without OFFICER_PASSWORD set anyone on this computer may make them.
// Run: node scripts/serve.mjs [port] [folder], then open http://localhost:4321. The folder (site/
// by default) can be a copy with other data, for a preview

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { characterPreview } from '../api/_preview.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
// What Vercel serves (vercel.json's outputDirectory)
const root = process.argv[3] ? path.resolve(process.argv[3]) + path.sep : path.join(repo, 'site/');
const port = Number(process.argv[2]) || 4321;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};
const read = (file, dir = root) => fs.readFile(path.join(dir, file), 'utf8');
// vercel.json's rewrites to a page, by path ({ '/loot': '/loot.html' }); the character route is below
process.env.LOOT_STORE_FILE ||= path.join(repo, '.loot-store.json');
process.env.LOOT_DEV_OPEN = '1';
const pages = Object.fromEntries(JSON.parse(await read('vercel.json', repo)).rewrites
  .filter((r) => !r.source.includes(':') && !r.destination.startsWith('/api/')).map((r) => [r.source, r.destination]));

// A function in api/ (not _-prefixed, as Vercel), called the way Vercel does: a web Request
// in, a Response out
async function runApi(req, res, name) {
  let mod;
  try {
    mod = await import(`../api/${name}.mjs`);
  } catch {
    return res.writeHead(404).end('Not found');
  }
  const handler = mod[req.method];
  if (!handler) return res.writeHead(405).end();
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
  const response = await handler(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body }));
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}

// vercel.json's rewrites to another site ({ source: '/modelviewer/:path*', destination: 'https://…/:path*' }),
// passed through as Vercel does
const proxies = JSON.parse(await read('vercel.json', repo)).rewrites
  .filter((r) => /^https?:/.test(r.destination) && r.source.endsWith('/:path*'))
  .map((r) => [r.source.slice(0, -'/:path*'.length) + '/', r.destination.slice(0, -':path*'.length)]);
async function proxy(res, target) {
  const upstream = await fetch(target);
  res.writeHead(upstream.status, {
    'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
    // Wowhead's cache rule, as Vercel passes it on
    ...(upstream.headers.has('cache-control') && { 'Cache-Control': upstream.headers.get('cache-control') }),
  });
  res.end(Buffer.from(await upstream.arrayBuffer()));
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const passed = proxies.find(([prefix]) => url.pathname.startsWith(prefix));
  if (passed) return proxy(res, passed[1] + url.pathname.slice(passed[0].length) + url.search);
  const api = /^\/api\/([a-z-]+)$/.exec(url.pathname);
  if (api && !api[1].startsWith('_')) return runApi(req, res, api[1]);
  const file = path.join(root, decodeURIComponent(pages[url.pathname] || url.pathname));
  // Nothing outside the site
  if (!file.startsWith(root)) return res.writeHead(403).end();
  try {
    const target = (await fs.stat(file)).isDirectory() ? path.join(file, 'index.html') : file;
    // no-cache, as Vercel's: the page always checks for a newer roster
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(target)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    return res.end(await fs.readFile(target));
  } catch {
    // Not a file: a character's path, as vercel.json's rewrite (one segment, no dot)
  }
  const slug = url.pathname.slice(1);
  if (!/^[^/.]+$/.test(slug)) return res.writeHead(404).end('Not found');
  const [html, roster, config] = await Promise.all([read('index.html'), read('data/roster.json').then(JSON.parse), read('config.json').then(JSON.parse)]);
  const page = characterPreview(html, roster, config, slug, url.origin);
  res.writeHead(page ? 200 : 404, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache' });
  res.end(page || html);
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
