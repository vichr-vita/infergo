import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveGraph, nodeKeys } from '../derive';
import { largeModel } from '../mock';
import { matchesNode, type State } from '../store';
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

test('Find queries match rule files, rule requirements, and fact types', () => {
  const model = largeModel();
  const graph = deriveGraph(model);
  const stateOf = (query: string) => ({ model, graph, query } as unknown as State);
  const keys = nodeKeys(graph);

  const byFile = keys.filter(key => matchesNode(stateOf('collateral.go'), key));
  assert.deepEqual(byFile, ['rule:HaircutPropertyValue', 'rule:LoanToValueRatio', 'rule:CollateralMargin', 'rule:CollateralAdequate']);

  const byType = keys.filter(key => matchesNode(stateOf('uint16'), key));
  assert.ok(byType.includes('fact:applicantAge'));
  assert.ok(byType.includes('fact:latePaymentsCount'));
  assert.ok(!byType.includes('fact:applicantRegion'));

  const byRequirement = keys.filter(key => matchesNode(stateOf('volatility'), key));
  assert.deepEqual(byRequirement, ['rule:HaircutPropertyValue']);
});
