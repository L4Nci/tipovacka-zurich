import assert from 'node:assert/strict';
import test from 'node:test';
import { isFootballTournament, isHockeyTournament } from './matchRules.ts';

test('every hockey tournament is recognised by id alone (server scoring only has the match)', () => {
  for (const id of ['ms-hockey-2026', 'iihf-wc-2027', 'nhl-2026-27', 'czech-extraliga-2026-27']) {
    assert.equal(isHockeyTournament(id), true, id);
    assert.equal(isFootballTournament(id), false, id);
  }
});

test('football tournaments are not hockey', () => {
  assert.equal(isHockeyTournament('fifa-world-cup-2026'), false);
  assert.equal(isHockeyTournament('premier-league-2026-27'), false);
});

test('an explicit sport id wins over the id list', () => {
  assert.equal(isHockeyTournament('anything', 'hockey'), true);
  assert.equal(isHockeyTournament('iihf-wc-2027', 'football'), false);
});
