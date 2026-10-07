// Tests for the Discord post of what's new (scripts/discord.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discordMessages, SITE } from '../scripts/discord.mjs';

const at = '2026-11-10T18:17:00.000Z';
const members = [
  { name: 'Ekta', slug: 'ekta', classId: 1, avatar: 'https://render.example/ekta.jpg' },
  { name: 'Kuåå', slug: 'ku%C3%A5%C3%A5', classId: 8 },
];

test('nothing new, no message', () => {
  assert.deepEqual(discordMessages([], members, 60), []);
});

test('one embed per event: the wording, class colour, portrait and link', () => {
  const [message] = discordMessages([
    { at, type: 'max', slug: 'ekta', name: 'Ekta' },
    { at, type: 'boss', slug: 'ku%C3%A5%C3%A5', name: 'Kuåå', bossName: 'Balnazzar', raidName: 'Scarlet Enclave', value: 100 },
  ], members, 60);
  assert.deepEqual(message.allowed_mentions, { parse: [] });
  // A 100 before a ding, as on the page
  assert.deepEqual(message.embeds, [
    { author: { name: 'Kuåå', url: `${SITE}/ku%C3%A5%C3%A5` }, description: 'parset **100** på Balnazzar i Scarlet Enclave', color: 0x3FC7EB },
    { author: { name: 'Ekta', url: `${SITE}/ekta`, icon_url: 'https://render.example/ekta.jpg' }, description: 'dinget **60**', color: 0xC69B6D },
  ]);
});

test('the other wordings', () => {
  const [message] = discordMessages([
    { at, type: 'avg', slug: 'ekta', name: 'Ekta', value: 96, step: 96, raidName: 'Barrow Deeps' },
    { at, type: 'max', slug: 'ekta', name: 'Ekta', first: true },
    { at, type: 'first', slug: 'ekta', name: 'Ekta', level: 20 },
  ], members, 60);
  assert.deepEqual(message.embeds.map((e) => e.description), ['har **96.0** i snitt i Barrow Deeps', 'dinget **60** først', 'dinget **20** først']);
});

test('a 99 comes after a 100 and before an average', () => {
  const [message] = discordMessages([
    { at, type: 'avg', slug: 'ekta', name: 'Ekta', value: 97, step: 97, raidName: 'Hyjal Summit' },
    { at, type: 'boss', slug: 'ekta', name: 'Ekta', bossName: 'Archimonde', raidName: 'Hyjal Summit', value: 99 },
    { at, type: 'boss', slug: 'ekta', name: 'Ekta', bossName: 'Azgalor', raidName: 'Hyjal Summit', value: 100 },
  ], members, 60);
  assert.deepEqual(message.embeds.map((e) => e.description), [
    'parset **100** på Azgalor i Hyjal Summit', 'parset **99** på Archimonde i Hyjal Summit', 'har **97.0** i snitt i Hyjal Summit',
  ]);
});

test('more than ten events: a second message, nothing left out', () => {
  const events = Array.from({ length: 13 }, () => ({ at, type: 'max', slug: 'ekta', name: 'Ekta' }));
  assert.deepEqual(discordMessages(events, members, 60).map((m) => m.embeds.length), [10, 3]);
});

test('someone no longer on the roster: still posted, without colour or portrait', () => {
  const [message] = discordMessages([{ at, type: 'max', slug: 'gone', name: 'Gone' }], members, 60);
  assert.deepEqual(message.embeds, [{ author: { name: 'Gone', url: `${SITE}/gone` }, description: 'dinget **60**' }]);
});
