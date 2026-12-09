import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveGraph, factKey, nodeKeys, ruleKey, type Graph } from '../derive';
import { fixtures } from '../fixtures.check';
import type { Model } from '../protocol';
import { besideNeighbours, metrics, nodeSize, organize, overlaps, reconcile, rectAt, type Measure, type Point, type Size } from './layout';

// Seven units per character stands in for canvas measurement.
const measure: Measure = text => Array.from(text).length * 7;
const graph = deriveGraph(fixtures.model);

function sizesOf(of: Graph): Map<string, Size> {
  const sizes = new Map<string, Size>();
  for (const id of of.rules.keys()) sizes.set(ruleKey(id), nodeSize({ kind: 'rule', name: id, problems: 0 }, measure));
  for (const info of of.facts.values()) sizes.set(factKey(info.name), nodeSize({ kind: 'fact', name: info.name, type: info.type, problems: 0 }, measure));
  return sizes;
}
const sizes = sizesOf(graph);

function assertNoOverlap(positions: ReadonlyMap<string, Point>, sizeOf: ReadonlyMap<string, Size>) {
  const rects = [...positions].map(([key, at]) => [key, rectAt(at, sizeOf.get(key)!)] as const);
  for (const [index, [a, first]] of rects.entries()) {
    for (const [b, second] of rects.slice(index + 1)) assert.ok(!overlaps(first, second), `${a} overlaps ${b}`);
  }
}

test('node size is fixed in height and fits the name within the width bounds', () => {
  assert.deepEqual(nodeSize({ kind: 'rule', name: 'Cap', problems: 0 }, measure), { width: 160, height: 36 });
  const long = nodeSize({ kind: 'rule', name: 'EligibleBonusAfterReview', problems: 0 }, measure);
  assert.equal(long.width, metrics.rule.lead + 24 * 7 + metrics.rule.trail);
  // A badge widens the node; a very long name stops at the maximum.
  assert.ok(nodeSize({ kind: 'rule', name: 'EligibleBonusAfterReview', problems: 3 }, measure).width > long.width);
  assert.equal(nodeSize({ kind: 'rule', name: 'X'.repeat(80), problems: 0 }, measure).width, 280);
  assert.deepEqual(nodeSize({ kind: 'fact', name: 'on', type: 'bool', problems: 0 }, measure), { width: 96, height: 26 });
  assert.equal(nodeSize({ kind: 'fact', name: 'salaryCents', type: 'uint64', problems: 0 }, measure).width,
    metrics.fact.lead + 11 * 7 + metrics.fact.gap + 6 * 7 + metrics.fact.trail);
});

test('organize lays the bonus ruleset out left to right with no overlaps', () => {
  const positions = organize(graph, sizes);
  assert.equal(positions.size, nodeKeys(graph).length);
  assert.equal(positions.size, 66);
  assertNoOverlap(positions, sizes);
  // Every wire runs left to right: a producer ends before its fact starts, a fact before its reader.
  for (const edge of graph.edges) {
    const [from, to] = edge.kind === 'produce' ? [ruleKey(edge.rule), factKey(edge.fact)] : [factKey(edge.fact), ruleKey(edge.rule)];
    assert.ok(positions.get(from)!.x + sizes.get(from)!.width < positions.get(to)!.x, `${from} left of ${to}`);
  }
  // Whole units, with the drawing's top-left corner at the origin.
  assert.ok([...positions.values()].every(at => Number.isInteger(at.x) && Number.isInteger(at.y)));
  assert.equal(Math.min(...[...positions.values()].map(at => at.x)), 0);
  assert.equal(Math.min(...[...positions.values()].map(at => at.y)), 0);
});

// The bonus model with one more rule, RetentionBonus, that reads cappedBonusCents and produces retentionCents.
function withNewRule(): Model {
  const model: Model = structuredClone(fixtures.model);
  model.rules.push({
    id: 'RetentionBonus', file: 'bonus.go', line: 900, requirement: '', source: '', sourceHash: '', usesContext: false, returnsError: false, stub: true,
    reads: [{ name: 'cappedBonusCents', type: 'uint64' }], produces: [{ name: 'retentionCents', type: 'uint64' }],
  });
  return model;
}

test('a model change keeps every position and places new nodes beside their neighbours, clear of others', () => {
  const positions = organize(graph, sizes);
  const after = deriveGraph(withNewRule());
  const afterSizes = sizesOf(after);
  const result = reconcile({ before: graph, after, positions, memory: new Map(), pending: new Map(), sizes: afterSizes });
  assert.ok(result.changed);
  for (const [key, at] of positions) assert.deepEqual(result.positions.get(key), at, `${key} stays`);
  const fact = result.positions.get('fact:cappedBonusCents')!;
  const rule = result.positions.get('rule:RetentionBonus')!;
  const made = result.positions.get('fact:retentionCents')!;
  // The rule goes right of the fact it reads, its result right of the rule.
  assert.ok(rule.x >= fact.x + afterSizes.get('fact:cappedBonusCents')!.width);
  assert.ok(made.x >= rule.x + afterSizes.get('rule:RetentionBonus')!.width);
  assertNoOverlap(result.positions, afterSizes);
});

test('an input is placed left of the rule that reads it', () => {
  const model: Model = structuredClone(fixtures.model);
  model.inputs.fields.push({ field: 'Region', fact: 'region', type: 'string', line: 1 });
  model.rules[0]!.reads.push({ name: 'region', type: 'string' });
  const g = deriveGraph(model);
  const s = sizesOf(g);
  const placed = new Map([[ruleKey(model.rules[0]!.id), { x: 400, y: 100 }]]);
  const at = besideNeighbours(g, 'fact:region', s.get('fact:region')!, placed, s)!;
  assert.ok(at.x + s.get('fact:region')!.width <= 400);
});

test('a rename keeps the position, a pending position wins, and undoing a delete restores the old spot', () => {
  const positions = organize(graph, sizes);
  // Rule rename: same file and line, new id.
  const renamedRuleModel: Model = structuredClone(fixtures.model);
  renamedRuleModel.rules.find(rule => rule.id === 'CappedBonus')!.id = 'LimitedBonus';
  const afterRule = deriveGraph(renamedRuleModel);
  const ruleResult = reconcile({ before: graph, after: afterRule, positions, memory: new Map(), pending: new Map(), sizes: sizesOf(afterRule) });
  assert.deepEqual(ruleResult.positions.get('rule:LimitedBonus'), positions.get('rule:CappedBonus'));
  // Fact rename: one fact leaves, one arrives.
  const renamedFactModel: Model = JSON.parse(JSON.stringify(fixtures.model).replaceAll('"cappedBonusCents"', '"limitedBonusCents"'));
  const afterFact = deriveGraph(renamedFactModel);
  const factResult = reconcile({ before: graph, after: afterFact, positions, memory: new Map(), pending: new Map(), sizes: sizesOf(afterFact) });
  assert.deepEqual(factResult.positions.get('fact:limitedBonusCents'), positions.get('fact:cappedBonusCents'));
  assert.ok(!factResult.positions.has('fact:cappedBonusCents'));

  // A node created from the toolbar goes exactly where it was dropped.
  const added = deriveGraph(withNewRule());
  const dropped = { x: 1234, y: 567 };
  const created = reconcile({ before: graph, after: added, positions, memory: new Map(), pending: new Map([['rule:RetentionBonus', dropped]]), sizes: sizesOf(added) });
  assert.deepEqual(created.positions.get('rule:RetentionBonus'), dropped);

  // Delete it, then undo: it comes back to the same spot from memory.
  const deleted = reconcile({ before: added, after: graph, positions: created.positions, memory: created.memory, pending: new Map(), sizes });
  assert.ok(!deleted.positions.has('rule:RetentionBonus'));
  const restored = reconcile({ before: graph, after: added, positions: deleted.positions, memory: deleted.memory, pending: new Map(), sizes: sizesOf(added) });
  assert.deepEqual(restored.positions.get('rule:RetentionBonus'), dropped);
  assert.deepEqual(restored.positions.get('fact:retentionCents'), created.positions.get('fact:retentionCents'));
});

test('a model change that adds and removes nothing reports no change', () => {
  const positions = organize(graph, sizes);
  const same = deriveGraph(structuredClone(fixtures.model));
  const result = reconcile({ before: graph, after: same, positions, memory: new Map(), pending: new Map(), sizes });
  assert.equal(result.changed, false);
  assert.deepEqual([...result.positions], [...positions]);
});
