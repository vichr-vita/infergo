import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveGraph, factKey, nodeKeys, ruleKey, type Graph } from '../derive';
import { fixtures } from '../fixtures.check';
import type { Model } from '../protocol';
import { besideNeighbours, boundsOf, detour, metrics, nodeSize, organize, overlaps, reconcile, rectAt, spacing, wirePath, type Measure, type Point, type Rect, type Size } from './layout';

// Seven units per character stands in for canvas measurement.
const measure: Measure = text => Array.from(text).length * 7;
const graph = deriveGraph(fixtures.model);

function sizesOf(of: Graph): Map<string, Size> {
  const sizes = new Map<string, Size>();
  for (const id of of.rules.keys()) sizes.set(ruleKey(id), nodeSize({ kind: 'rule', name: id, problems: 0 }, measure));
  for (const info of of.facts.values()) sizes.set(factKey(info.name), nodeSize({ kind: 'fact', name: info.name, problems: 0 }, measure));
  return sizes;
}
const sizes = sizesOf(graph);

// The bonus layout's box when Organize learned to pack columns, plus a little room. A layout change that widens it fails here.
const BONUS_WIDTH = 6120, BONUS_HEIGHT = 640;

function assertNoOverlap(positions: ReadonlyMap<string, Point>, sizeOf: ReadonlyMap<string, Size>) {
  const rects = [...positions].map(([key, at]) => [key, rectAt(at, sizeOf.get(key)!)] as const);
  for (const [index, [a, first]] of rects.entries()) {
    for (const [b, second] of rects.slice(index + 1)) assert.ok(!overlaps(first, second), `${a} overlaps ${b}`);
  }
}

test('node size fits the whole name, with room for the badge and Edit button, within the width bounds', () => {
  const badge = Math.max(metrics.badge.minWidth, 2 * 7 + metrics.badge.pad) + metrics.badge.gap.rule;
  assert.deepEqual(nodeSize({ kind: 'rule', name: 'X', problems: 0 }, measure), { width: 120, height: 36 });
  const long = nodeSize({ kind: 'rule', name: 'EligibleBonusAfterReview', problems: 0 }, measure);
  assert.equal(long.width, metrics.rule.lead + 24 * 7 + badge + metrics.rule.trail + metrics.slack);
  // A badge of up to two digits fits the room kept for it; a very long name stops at the maximum.
  assert.equal(nodeSize({ kind: 'rule', name: 'EligibleBonusAfterReview', problems: 12 }, measure).width, long.width);
  assert.ok(nodeSize({ kind: 'rule', name: 'EligibleBonusAfterReview', problems: 120 }, measure).width > long.width);
  assert.equal(nodeSize({ kind: 'rule', name: 'X'.repeat(80), problems: 0 }, measure).width, 320);
  // A fact fits its name alone: the type is not drawn.
  assert.deepEqual(nodeSize({ kind: 'fact', name: 'on', problems: 0 }, measure), { width: 72, height: 26 });
  const salary = nodeSize({ kind: 'fact', name: 'salaryCents', problems: 0 }, measure).width;
  assert.equal(salary, metrics.fact.lead + 11 * 7 + metrics.fact.trail + metrics.slack);
  assert.equal(nodeSize({ kind: 'fact', name: 'salaryCents', problems: 2 }, measure).width, salary + metrics.badge.minWidth + metrics.badge.gap.fact);
});

test('organize keeps the bonus ruleset compact', () => {
  // Measured when Organize learned to pack columns (layout.ts lists the numbers): 6,100 x 609 at 7 units per
  // character. The width is the 27-node chain from role to paymentReference end to end, so it cannot shrink much.
  const box = boundsOf([...organize(graph, sizes)].map(([key, at]) => rectAt(at, sizes.get(key)!)))!;
  assert.ok(box.width <= BONUS_WIDTH, `width ${box.width}`);
  assert.ok(box.height <= BONUS_HEIGHT, `height ${box.height}`);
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
  // A result sits just after its rule, level with it when it is the rule's only result.
  const rule = positions.get('rule:CappedBonus')!, result = positions.get('fact:cappedBonusCents')!;
  assert.equal(result.x, rule.x + sizes.get('rule:CappedBonus')!.width + spacing.produce);
  // An input sits just before its first reader, not at the far left.
  const reader = positions.get('rule:CappedBonus')!, budget = positions.get('fact:employeeBudgetCents')!;
  assert.equal(budget.x + sizes.get('fact:employeeBudgetCents')!.width + spacing.read, reader.x);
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

// The corners of a wire from `from` to `to`, as wirePath routes it backwards.
function corners(from: Rect, to: Rect): Point[] {
  return detour({ x: from.x + from.width, y: from.y + from.height / 2 }, { x: to.x - 6, y: to.y + to.height / 2 }, from, to);
}

// Whether an axis-aligned leg from a to b passes through the inside of rect.
function crosses(a: Point, b: Point, rect: Rect): boolean {
  const [left, right] = [Math.min(a.x, b.x), Math.max(a.x, b.x)], [top, bottom] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  return left < rect.x + rect.width && right > rect.x && top < rect.y + rect.height && bottom > rect.y;
}

function assertClearDetour(from: Rect, to: Rect): Point[] {
  const points = corners(from, to);
  assert.ok(points[1]!.x > points[0]!.x, 'leaves the out port to the right');
  assert.ok(points.at(-1)!.x > points.at(-2)!.x, 'enters the in port from the left');
  // The first and last stubs touch the ports; every leg between them stays off both nodes.
  for (let index = 1; index < points.length - 2; index++) {
    for (const rect of [from, to]) assert.ok(!crosses(points[index]!, points[index + 1]!, rect), `leg ${index} crosses a node`);
  }
  return points;
}

test('a forward wire is the plain horizontal curve', () => {
  const d = wirePath({ x: 0, y: 0, width: 100, height: 36 }, { x: 300, y: 100, width: 80, height: 26 });
  assert.equal(d, 'M100,18 C197,18 197,113 294,113');
});

test('a backward wire between nodes side by side detours above or below both', () => {
  const from = { x: 300, y: 0, width: 120, height: 36 }, to = { x: 0, y: 10, width: 120, height: 26 };
  const points = assertClearDetour(from, to);
  assert.equal(points[2]!.y, 36 + 16, 'the lane runs just below both nodes');
  assert.match(wirePath(from, to), /^M420,18 L.* Q.*L-6,23$/);
});

test('a backward wire between stacked nodes runs through the gap between them', () => {
  const from = { x: 100, y: 0, width: 120, height: 36 }, to = { x: 60, y: 100, width: 120, height: 26 };
  assert.equal(assertClearDetour(from, to)[2]!.y, 68);
  const up = assertClearDetour(to, from);
  assert.equal(up[2]!.y, 68);
});

test('a backward wire between nodes too close for corners goes around both', () => {
  const from = { x: 200, y: 0, width: 120, height: 36 }, to = { x: 0, y: 40, width: 120, height: 26 };
  const lane = assertClearDetour(from, to)[2]!.y;
  assert.ok(lane < 0 || lane > 66);
});
