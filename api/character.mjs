// A character's page (/ekta, routed here by vercel.json): the site's index.html with that
// character's link preview (api/_preview.mjs). Anyone the page doesn't list gets the front
// page as it is, with a 404, so a typo or someone who left isn't indexed as a page.

import fs from 'node:fs/promises';
import path from 'node:path';
import { characterPreview } from './_preview.mjs';

// The deployment's files (vercel.json includes them in the function)
const read = (file) => fs.readFile(path.join(process.cwd(), file), 'utf8');

export async function GET(request) {
  const url = new URL(request.url);
  const slug = url.searchParams.get('slug') || '';
  const [html, roster, config] = await Promise.all([read('index.html'), read('data/roster.json').then(JSON.parse), read('config.json').then(JSON.parse)]);
  // The address as shared, without the routing's query
  const page = characterPreview(html, roster, config, slug, `${url.origin}/${slug}`);
  return new Response(page || html, {
    status: page ? 200 : 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // A new roster comes with a new deployment, which starts a fresh cache
      'Cache-Control': 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
