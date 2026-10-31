// Tests for the level log behind the level sort's arrows (scripts/levels.mjs). Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateLevelLog } from '../scripts/levels.mjs';

const member = (slug, level) => ({ slug, level });
const hour = (h) => new Date(Date.UTC(2026, 10, 10, h)).toISOString();

test('an entry only when a level changes', () => {
  const first = updateLevelLog(null, [member('ekta', 30)], hour(0));
  assert.deepEqual(first, [{ at: hour(0), levels: { ekta: 30 } }]);
  assert.deepEqual(updateLevelLog({ levelLog: first }, [member('ekta', 30)], hour(1)), first);
  assert.equal(updateLevelLog({ levelLog: first }, [member('ekta', 31)], hour(2)).length, 2);
});

test('keeps the last day and the newest entry before it', () => {
  const levelLog = [hour(0), hour(5), hour(20)].map((at, i) => ({ at, levels: { ekta: 30 + i } }));
  // A day after 06:00: 00:00 goes, 05:00 stays as what a day ago was
  const kept = updateLevelLog({ levelLog }, [member('ekta', 33)], hour(30));
  assert.deepEqual(kept.map((e) => e.at), [hour(5), hour(20), hour(30)]);
  // Nobody levelled for days: the last entry stays
  assert.deepEqual(updateLevelLog({ levelLog: kept }, [member('ekta', 33)], hour(100)).map((e) => e.at), [hour(30)]);
});
