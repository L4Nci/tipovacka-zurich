import assert from 'node:assert/strict';
import test from 'node:test';
import { filterMmaCatalog, filterMmaCompetitions, isMmaUiEnabled } from './mmaVisibility.ts';

const catalog = [
  { id: 'uefa-champions-league-2026-27', sport_id: 'football' },
  { id: 'iihf-wc-2027', sport_id: 'hockey' },
  { id: 'ufc-2026', sport_id: 'mma' },
  { id: 'ufcal-event-42', sport_id: 'mma' },
  { id: 'ufcal-event-43', sport_id: undefined }
];

test('flag fails closed', () => {
  assert.equal(isMmaUiEnabled(undefined), false);
  assert.equal(isMmaUiEnabled(null), false);
  assert.equal(isMmaUiEnabled({}), false);
  assert.equal(isMmaUiEnabled({ mma_ui_enabled: { enabled: false } } as never), false);
  assert.equal(isMmaUiEnabled({ mma_ui_enabled: { enabled: true } } as never), true);
});

test('catalog hides every MMA shape while the flag is off', () => {
  assert.deepEqual(filterMmaCatalog(catalog, false).map(item => item.id), [
    'uefa-champions-league-2026-27',
    'iihf-wc-2027'
  ]);
});

test('catalog is untouched when the flag is on', () => {
  assert.equal(filterMmaCatalog(catalog, true).length, catalog.length);
});

test('public competitions hide mma format only', () => {
  const items = [{ format: 'score', slug: 'a' }, { format: 'mma', slug: 'b' }];
  assert.deepEqual(filterMmaCompetitions(items, false).map(item => item.slug), ['a']);
  assert.equal(filterMmaCompetitions(items, true).length, 2);
});
