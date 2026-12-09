import assert from 'node:assert/strict';
import test from 'node:test';
import { matchCount, orderMatches, stepMatch } from './find';

const rect = (x: number, y: number) => ({ x, y, width: 10, height: 10 });

test('matches read by column, then top to bottom', () => {
  const rects = new Map([['a', rect(200, 0)], ['b', rect(0, 50)], ['c', rect(0, 10)]]);
  assert.deepEqual(orderMatches(rects, ['a', 'b', 'c']), ['c', 'b', 'a']);
});

test('stepping wraps both ways and starts at an end', () => {
  const matches = ['a', 'b', 'c'];
  assert.equal(stepMatch(matches, 'c', 1), 'a');
  assert.equal(stepMatch(matches, 'a', -1), 'c');
  assert.equal(stepMatch(matches, undefined, 1), 'a');
  assert.equal(stepMatch(matches, 'gone', -1), 'c');
  assert.equal(stepMatch([], 'a', 1), undefined);
});

test('the count names the current match, or 0 when nothing matches', () => {
  assert.equal(matchCount('perf', ['a', 'b', 'c'], 'b'), '2/3');
  assert.equal(matchCount('perf', [], undefined), '0');
  assert.equal(matchCount('', ['a'], 'a'), '');
});
