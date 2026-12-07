// Tests for the 3D character's gear rules (scripts/model.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeGuildTabard } from '../scripts/model.mjs';

test('the guild tabard is left off the 3D character, worn or as a transmog', () => {
  const tabard = (id, transmog) => ({ item: { id }, inventory_type: { type: 'TABARD' }, ...(transmog && { transmog: { item: { id: transmog } } }) });
  assert.equal(looksLikeGuildTabard(tabard(5976)), true);
  assert.equal(looksLikeGuildTabard(tabard(23192)), false);
  assert.equal(looksLikeGuildTabard(tabard(23192, 5976)), true);
  assert.equal(looksLikeGuildTabard(tabard(5976, 23192)), false);
});
