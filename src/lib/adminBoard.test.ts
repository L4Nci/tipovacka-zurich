import assert from 'node:assert/strict';
import test from 'node:test';
import { groupByStatus, neighbourStatus, sortLane, type BoardTask } from './adminBoardModel.ts';

const task = (id: string, status: BoardTask['status'], priority: 1 | 2 | 3, updated_at: string): BoardTask => ({
  id, title: id, description: '', status, area: '', waiting_on: '', priority,
  created_by: 'owner', created_at: updated_at, updated_at, done_at: null
});

test('neighbourStatus stops at both ends', () => {
  assert.equal(neighbourStatus('idea', -1), null);
  assert.equal(neighbourStatus('idea', 1), 'parked');
  assert.equal(neighbourStatus('doing', 1), 'done');
  assert.equal(neighbourStatus('done', 1), null);
});

test('lane sorts by priority then recency', () => {
  const lane = sortLane([
    task('old-p1', 'next', 1, '2026-12-01T00:00:00Z'),
    task('new-p2', 'next', 2, '2026-12-07T00:00:00Z'),
    task('new-p1', 'next', 1, '2026-12-06T00:00:00Z')
  ]);
  assert.deepEqual(lane.map(item => item.id), ['new-p1', 'old-p1', 'new-p2']);
});

test('groupByStatus keeps empty lanes', () => {
  const grouped = groupByStatus([task('a', 'done', 2, '2026-12-01T00:00:00Z')]);
  assert.equal(grouped.done.length, 1);
  assert.equal(grouped.idea.length, 0);
  assert.deepEqual(Object.keys(grouped), ['idea', 'parked', 'waiting', 'next', 'doing', 'done']);
});
