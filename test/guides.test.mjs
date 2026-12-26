// Tests for reading Wowhead's BiS guides (scripts/guides.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { guideSet, addGuides, GUIDES } from '../scripts/guides.mjs';

// A guide page as Wowhead serves it: the markup in an escaped string
const section = (toc, rows) => `[h3 toc=\\"${toc}\\"]Best in Slot ${toc}[\\/h3]\\r\\n[table]${rows.map(([rank, id]) => `[tr][td]${rank}[\\/td][td][item=${id}][\\/td][td]Drop[\\/td][\\/tr]`).join('')}[\\/table]\\r\\n`;
const page = (sections) => `<script>var markup = "${sections.join('')}";</script>`;
const ARMOUR = ['Head', 'Neck', 'Shoulders', 'Back', 'Chest', 'Wrists', 'Hands', 'Waist', 'Legs', 'Feet'].map((s, i) => section(s, [['BiS', 100 + i], ['Great', 200 + i]]));

test('the BiS row per slot, a pair filled from the next ranked, one-hander and off hand when listed first', () => {
  const items = guideSet(page([
    ...ARMOUR,
    section('Rings', [['BiS', 300], ['Great', 301], ['Good', 302]]),
    section('Trinkets', [['BiS - HP', 400], ['BiS- MP5', 401]]),
    section('1H Weapons', [['BiS', 500]]),
    section('2H Weapons', [['BiS', 600]]),
    section('Offhands', [['Pre-BiS', 700], ['BiS', 701]]),
    section('Idols', [['BiS', 800]]),
  ]));
  assert.deepEqual(items, [100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 300, 301, 400, 401, 500, 701, 800]);
});

test('a two-hander when its section comes first; nothing when the layout is gone', () => {
  const items = guideSet(page([...ARMOUR, section('2H Weapons', [['BiS', 600]]), section('1H Weapons', [['BiS', 500]])]));
  assert.deepEqual([items[14], items[15]], [600, 0]);
  assert.equal(guideSet('<html>no guide here</html>'), null);
});

test('a guide\'s gear table (its first set tab) wins over the per-slot sections', () => {
  const rows = ['Head', 'Neck', 'Shoulders', 'Back', 'Chest', 'Wrist', 'Hands', 'Waist', 'Legs', 'Feet']
    .map((slot, i) => `[tr][td]${slot}[\\/td][td][item=${500 + i}][\\/td][td]x[\\/td][\\/tr]`).join('\\r\\n');
  const html = `[tabs name=gear-sets]\\r\\n[tab name=\\"Phase 1 BiS\\"]\\r\\n[tabs name=x-sources-raid]\\r\\n[tab name=Gear]\\r\\n${rows}`
    + '[tr][td]Alternative[\\/td][td][item=999][\\/td][\\/tr][tab name=Enchants][tr][td]Head[\\/td][td][item=888][\\/td][\\/tr]'
    + '[h3 toc=\\"Head\\"][table][tr][td]BiS[\\/td][td][item=111][\\/td][\\/tr][\\/table]';
  const set = guideSet(html);
  assert.deepEqual(set.slice(0, 10), [500, 501, 502, 503, 504, 505, 506, 507, 508, 509]);
  assert.ok(!set.includes(999) && !set.includes(888) && !set.includes(111));
});

test("wowtbc.gg's list: a card per slot, matched by name (the highest item level)", async () => {
  const { wowtbcSet } = await import('../scripts/guides.mjs');
  const card = (slot, name) => `<div class="bis__card" id="${slot}"><div class="item__name epic" role="button">${name}</div></div>`;
  const slots = ['head', 'neck', 'shoulder', 'back', 'chest', 'wrist', 'hands', 'waist'];
  const items = Object.fromEntries(slots.map((s, i) => [100 + i, { name: `${s} item`, ilvl: 70 }]));
  items[200] = { name: 'head item', ilvl: 60 };
  items[300] = { name: "Blackhand's Breadth", ilvl: 63 };
  const html = slots.map((s) => card(s, `${s} item`)).join('') + card('trinket_1', 'Blackhand&#x27;s Breadth');
  const set = wowtbcSet(html, { items });
  assert.equal(set[0], 100);
  assert.equal(set[7], 107);
  assert.equal(set[12], 300);
});

test("wowtbc.gg's legendary card: the weapon for a list that takes it, passed over otherwise", async () => {
  const { wowtbcSet } = await import('../scripts/guides.mjs');
  const card = (slot, name) => `<div class="bis__card" id="${slot}"><div class="item__name epic" role="button">${name}</div></div>`;
  const slots = ['head', 'neck', 'shoulder', 'back', 'chest', 'wrist', 'hands', 'waist'];
  const items = Object.fromEntries(slots.map((s, i) => [100 + i, { name: `${s} item` }]));
  Object.assign(items, { 1: { name: 'Staff', quality: 5 }, 2: { name: 'Mace', quality: 4 }, 3: { name: 'Rose', quality: 3 } });
  const html = slots.map((s) => card(s, `${s} item`)).join('') + card('legendary', 'Staff') + card('weapon', 'Mace') + card('off_hand', 'Rose');
  const plain = wowtbcSet(html, { items });
  assert.deepEqual([plain[14], plain[15]], [2, 3]);
  const staff = wowtbcSet(html, { items }, { legendary: true });
  assert.deepEqual([staff[14], staff[15]], [1, 0]);
});

test("a guide's keep picks win over the list's for their slots", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'guides-'));
  const list = Array.from({ length: 17 }, (_, i) => 1000 + i);
  const sets = Object.fromEntries(Object.keys(GUIDES).map((f) => [f, list]));
  await fs.writeFile(path.join(dir, 'guides.json'), JSON.stringify({ at: new Date().toISOString(), format: 5, sets }));
  const items = Object.fromEntries([...list, 280987, 278958].map((id) => [id, { name: `x${id}` }]));
  const loot = { items, specs: {}, phases: [1], gamePhase: 1 };
  await addGuides(loot, { wowhead: 'forever' }, pathToFileURL(`${dir}/`), { get: () => Promise.reject(new Error('offline')) });
  const bear = loot.specs['specs/druid/feralbear'].sets.wowhead.items;
  assert.equal(bear[2], 280987);
  assert.equal(bear[8], 278958);
  assert.equal(bear[3], 1003);
  assert.equal(loot.specs['specs/druid/feralcat'].sets.wowhead.items[2], 1002);
});

test('a second guide for a folder is a set of its own, and an item is the class\'s own version', async () => {
  const { wowtbcSet } = await import('../scripts/guides.mjs');
  const card = (slot, name) => `<div class="bis__card" id="${slot}"><div class="item__name epic" role="button">${name}</div></div>`;
  const slots = ['head', 'neck', 'shoulder', 'back', 'chest', 'wrist', 'hands', 'waist'];
  const items = Object.fromEntries(slots.map((s, i) => [100 + i, { name: `${s} item` }]));
  Object.assign(items, { 18465: { name: 'Royal Seal', classes: [4] }, 18467: { name: 'Royal Seal', classes: [9] } });
  const html = slots.map((s) => card(s, `${s} item`)).join('') + card('trinket_1', 'Royal Seal');
  assert.equal(wowtbcSet(html, { items }, { classId: 9 })[12], 18467);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'guides-'));
  const sets = Object.fromEntries(Object.keys(GUIDES).map((f, n) => [f, Array.from({ length: 17 }, () => 1000 + n)]));
  await fs.writeFile(path.join(dir, 'guides.json'), JSON.stringify({ at: new Date().toISOString(), format: 5, sets }));
  const all = Object.fromEntries(Object.values(sets).map(([id]) => [id, { name: `x${id}` }]));
  const loot = { items: all, specs: { 'specs/warlock/dps': { weights: null, sets: { wowhead_old: { items: [] } } } }, phases: [1], gamePhase: 1 };
  await addGuides(loot, { wowhead: 'forever' }, pathToFileURL(`${dir}/`), { get: () => Promise.reject(new Error('offline')) });
  const warlock = loot.specs['specs/warlock/dps'].sets;
  assert.deepEqual(Object.keys(warlock).sort(), ['wowhead', 'wowhead_destro']);
  assert.deepEqual([warlock.wowhead.variant, warlock.wowhead_destro.variant], ['aff', 'destro']);
  assert.notEqual(warlock.wowhead.items[0], warlock.wowhead_destro.items[0]);
});
