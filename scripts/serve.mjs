// The site locally, as Vercel serves it: the files as they are, and a character's path
// (/ekta) as the page with their link preview (api/_preview.mjs, as vercel.json routes it).
// Run: node scripts/serve.mjs [port], then open http://localhost:4321

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { characterPreview } from '../api/_preview.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.argv[2]) || 4321;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};
const read = (file) => fs.readFile(path.join(root, file), 'utf8');

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const file = path.join(root, decodeURIComponent(url.pathname));
  // Nothing outside the repo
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
  const page = characterPreview(html, roster, config, slug, `${url.origin}/${slug}`);
  res.writeHead(page ? 200 : 404, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache' });
  res.end(page || html);
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
