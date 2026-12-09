import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveGraph } from '../derive';
import type { Model } from '../protocol';
import { nearestRemaining, neighbour, stepTarget, wiredTo } from './keys';
import type { Rect } from './layout';

// in → Make → made → Use → used, and Other reads in too.
const rule = (id: string, reads: string[], produces: string[]) => ({
  id, file: 'x.go', line: 1, requirement: '', source: '', usesContext: false, returnsError: false, stub: false,
  reads: reads.map(name => ({ name, type: 'bool' })), produces: produces.map(name => ({ name, type: 'bool' })),
});
const model: Model = {
  revision: 1, package: 'x', files: [],
  inputs: { type: 'Inputs', file: 'x.go', editable: true, fields: [{ field: 'In', fact: 'in', type: 'bool', line: 1 }] },
  outputs: { type: 'Outputs', file: 'x.go', editable: true, fields: [] },
  rules: [rule('Make', ['in'], ['made']), rule('Use', ['made'], ['used']), rule('Other', ['in'], ['other'])],
};
const graph = deriveGraph(model);
const at = (x: number, y: number): Rect => ({ x, y, width: 100, height: 30 });
const rects = new Map<string, Rect>([
  ['fact:in', at(0, 100)],
  ['rule:Make', at(200, 60)], ['rule:Other', at(200, 160)],
  ['fact:made', at(400, 60)], ['fact:other', at(400, 160)],
  ['rule:Use', at(600, 60)], ['fact:used', at(800, 60)],
]);

test('Right follows wires: a fact to its nearest reader, a rule to its result', () => {
  assert.equal(neighbour(graph, rects, 'fact:in', 'right'), 'rule:Make');
  assert.equal(neighbour(graph, rects, 'rule:Make', 'right'), 'fact:made');
  assert.equal(neighbour(graph, rects, 'fact:made', 'right'), 'rule:Use');
  assert.equal(neighbour(graph, rects, 'fact:used', 'right'), undefined);
});

test('Left follows wires back: a rule to what it reads, a fact to its producer', () => {
  assert.equal(neighbour(graph, rects, 'rule:Use', 'left'), 'fact:made');
  assert.equal(neighbour(graph, rects, 'fact:other', 'left'), 'rule:Other');
  assert.equal(neighbour(graph, rects, 'rule:Other', 'left'), 'fact:in');
});

test('Up and Down go to the nearest node in that direction', () => {
  assert.equal(neighbour(graph, rects, 'rule:Make', 'down'), 'rule:Other');
  assert.equal(neighbour(graph, rects, 'fact:other', 'up'), 'fact:made');
  assert.equal(neighbour(graph, rects, 'rule:Make', 'up'), undefined);
});

test('a held fact steps through valid targets in reading order and wraps', () => {
  const targets = ['Use', 'Other', 'Make'];
  assert.equal(stepTarget(rects, targets, undefined, 'down'), 'Make');
  assert.equal(stepTarget(rects, targets, 'Make', 'down'), 'Other');
  assert.equal(stepTarget(rects, targets, 'Other', 'right'), 'Use');
  assert.equal(stepTarget(rects, targets, 'Use', 'down'), 'Make');
  assert.equal(stepTarget(rects, targets, 'Make', 'up'), 'Use');
  assert.equal(stepTarget(rects, [], 'Make', 'down'), undefined);
});

test('after a delete, focus goes to the nearest node the deleted one was wired to, else the nearest node', () => {
  assert.deepEqual(wiredTo(graph, 'rule:Make'), ['fact:in', 'fact:made']);
  // Make is gone: of its wired nodes, made is nearer than in.
  const left = new Map(rects);
  left.delete('rule:Make');
  assert.equal(nearestRemaining(rects.get('rule:Make')!, ['fact:in', 'fact:made'], left), 'fact:made');
  // Nothing it was wired to is left: the nearest node.
  left.delete('fact:in');
  left.delete('fact:made');
  assert.equal(nearestRemaining(rects.get('rule:Make')!, ['fact:in', 'fact:made'], left), 'rule:Other');
  assert.equal(nearestRemaining(rects.get('rule:Make')!, [], new Map()), undefined);
});
