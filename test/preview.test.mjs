// Tests for a character's link preview (api/_preview.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { characterPreview } from '../api/_preview.mjs';
import { isShown } from '../site/officer-rules.mjs';
import { pageConfig } from '../site/loot-rules.mjs';

const html = await fs.readFile(new URL('../site/index.html', import.meta.url), 'utf8');
const config = { maxLevel: 60 };
const member = (extra) => ({ name: 'Kuåå', slug: 'ku%C3%A5%C3%A5', level: 60, classId: 11, rank: 2, gear: [], ilvl: 73,
  spec: { name: 'Balance' }, avatar: 'https://render.example/avatar.jpg', ...extra });
const roster = (m) => ({ guild: { name: 'Selskap' }, gearMinLevel: 60, members: [m] });
const meta = (page, key) => page.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)">`))?.[1];

test('a raider: their name, spec, parse and item level, and their portrait small', () => {
  const page = characterPreview(html, roster(member({ parses: { avg: 96.14 } })), config, 'ku%C3%A5%C3%A5', 'https://x');
  assert.equal(meta(page, 'og:title'), 'Kuåå');
  assert.equal(meta(page, 'og:site_name'), 'Selskap');
  assert.equal(meta(page, 'og:description'), 'Balance · 96.1 parse · 73 ilvl');
  assert.equal(meta(page, 'og:image'), 'https://render.example/avatar.jpg');
  assert.equal(meta(page, 'twitter:card'), 'summary');
  assert.equal(meta(page, 'og:image:width'), undefined);
  assert.equal(meta(page, 'og:url'), 'https://x/ku%C3%A5%C3%A5');
});

test('a first name alone, with their full address as the preview\'s', () => {
  const page = characterPreview(html, roster(member({ name: 'Ekta Stormblade', slug: 'ekta-stormblade' })), config, 'Ekta', 'https://x');
  assert.equal(meta(page, 'og:title'), 'Ekta Stormblade');
  assert.equal(meta(page, 'og:url'), 'https://x/ekta-stormblade');
});

test('the slug in any case, encoded or not; levelling characters lead with their level', () => {
  const m = member({ level: 34, spec: { name: 'Feral Combat' } });
  for (const slug of ['ku%C3%A5%C3%A5', 'KUÅÅ', 'kuåå']) {
    assert.equal(meta(characterPreview(html, { ...roster(m), gearMinLevel: 1 }, config, slug, 'u'), 'og:description'), 'Level 34 · Feral');
  }
});

test('the class when the spec is unknown', () => {
  const page = characterPreview(html, roster(member({ spec: null })), config, 'kuåå', 'u');
  assert.equal(meta(page, 'og:description'), 'Druid · 73 ilvl');
});

test('anyone the page does not list gets null (the front page as it is)', () => {
  assert.equal(characterPreview(html, roster(member()), config, 'nobody', 'u'), null);
  assert.equal(characterPreview(html, roster(member({ rank: 4 })), config, 'kuåå', 'u'), null);
  assert.equal(characterPreview(html, roster(member()), config, '%E0%A4%A', 'u'), null);
});

test('names are escaped in the tags', () => {
  const page = characterPreview(html, roster(member({ name: 'A"<b>' })), config, 'kuåå', 'u');
  assert.equal(meta(page, 'og:title'), 'A&quot;&lt;b&gt;');
});

test("config.json's notShown: a raider the page doesn't list has no preview either, by name only", () => {
  const hide = { ...config, notShown: ['Brus Pulver'] };
  const brus = member({ name: 'Brus Pulver', slug: 'brus-pulver' });
  assert.equal(isShown(brus, { ...hide, gearMinLevel: 60 }), false);
  assert.equal(isShown(member(), { ...hide, gearMinLevel: 60 }), true);
  assert.equal(characterPreview(html, roster(brus), hide, 'brus-pulver', 'u'), null);
  assert.ok(characterPreview(html, roster(brus), config, 'brus-pulver', 'u'));
});

test('on the raid team: listed whatever their rank; others need a raider rank', () => {
  const low = member({ name: 'Shrouded Vanish', slug: 'shrouded-vanish', rank: 4 });
  const team = { ...config, gearMinLevel: 60, raidTeam: ['Shrouded Vanish'] };
  assert.equal(isShown(low, team), true);
  assert.equal(isShown(low, pageConfig(team)), true);
  assert.equal(isShown(low, { ...team, raidTeam: [] }), false);
  assert.equal(isShown(member(), team), true);
  assert.ok(characterPreview(html, roster(low), team, 'shrouded-vanish', 'u'));
});
