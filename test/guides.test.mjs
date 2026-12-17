// Tests for reading Wowhead's BiS guides (scripts/guides.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guideSet } from '../scripts/guides.mjs';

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
