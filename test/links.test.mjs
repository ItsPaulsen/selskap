// Tests for who a character's link points to (links.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkedMember } from '../site/links.mjs';

const ekta = { name: 'Ekta Stormblade', slug: 'ekta-stormblade' };
const kuaa = { name: 'Kuåå', slug: 'ku%C3%A5%C3%A5' };

test('the full slug, in any case, encoded or not', () => {
  for (const link of ['ekta-stormblade', 'EKTA-Stormblade']) assert.equal(linkedMember([ekta, kuaa], link), ekta);
  for (const link of ['ku%C3%A5%C3%A5', 'KUÅÅ', 'kuåå']) assert.equal(linkedMember([ekta, kuaa], link), kuaa);
});

test('the first name alone while no one else has it', () => {
  assert.equal(linkedMember([ekta, kuaa], 'ekta'), ekta);
  assert.equal(linkedMember([ekta, kuaa], 'Ekta'), ekta);
});

test('a shared first name points to no one, so an old link never becomes someone else', () => {
  const other = { name: 'Ekta Moonfall', slug: 'ekta-moonfall' };
  assert.equal(linkedMember([ekta, other], 'ekta'), null);
  assert.equal(linkedMember([ekta, other], 'ekta-moonfall'), other);
});

test('a slug wins over someone else\'s first name', () => {
  const short = { name: 'Ekta', slug: 'ekta' };
  assert.equal(linkedMember([ekta, short], 'ekta'), short);
});

test('nothing, a typo or a broken escape: no one', () => {
  assert.equal(linkedMember([ekta], ''), null);
  assert.equal(linkedMember([ekta], 'ekt'), null);
  assert.equal(linkedMember([ekta], '%E0%A4%A'), null);
  assert.equal(linkedMember(undefined, 'ekta'), null);
});
