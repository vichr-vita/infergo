import assert from 'node:assert/strict';
import test from 'node:test';
import { compactableFacts, deriveGraph, factKey, nodeKeys, ruleKey, type Graph } from '../derive';
import { fixtures } from '../fixtures.check';
import { largeModel } from '../mock';
import type { Model } from '../protocol';
import {
  arrow, avoidSpacing, bentPath, besideNeighbours, bus, busTrunks, busWireRoute, detourAround, fileFrames, heldRoute, looseRoute, nearestFree, wireRoute, trunks, boundsOf, branchPoints, detour, dockedResults, elbow, elbowPoints, forwardCurve, metrics, nameLines, nodeSize, organize, overlaps, reconcile, rectAt,
  spacing, spread, stacked, wirePath, type Measure, type Point, type Rect, type Size,
} from './layout';
import { fitZoom } from './view';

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

// The target for the bonus layout: room to breathe in both dimensions while staying comfortably in the overview tier (>= 0.38 plain Fit on 1440 x 900).
const BONUS_WIDTH = 3450, BONUS_HEIGHT = 1000;

function assertNoOverlap(positions: ReadonlyMap<string, Point>, sizeOf: ReadonlyMap<string, Size>) {
  const rects = [...positions].map(([key, at]) => [key, rectAt(at, sizeOf.get(key)!)] as const);
  for (const [index, [a, first]] of rects.entries()) {
    for (const [b, second] of rects.slice(index + 1)) assert.ok(!overlaps(first, second), `${a} overlaps ${b}`);
  }
}

test('node size fits the whole name within the width bounds, and problems or the pointer never change a rule\'s width', () => {
  assert.deepEqual(nodeSize({ kind: 'rule', name: 'X', problems: 0 }, measure), { width: 120, height: 36 });
  const long = nodeSize({ kind: 'rule', name: 'EligibleBonusAfterReview', problems: 0 }, measure);
  assert.equal(long.width, metrics.rule.lead + 24 * 7 + metrics.rule.trail + metrics.slack);
  // The count is a badge on the card's corner, so no count widens it; a very long name stops at the maximum.
  assert.equal(nodeSize({ kind: 'rule', name: 'EligibleBonusAfterReview', problems: 12 }, measure).width, long.width);
  assert.equal(nodeSize({ kind: 'rule', name: 'EligibleBonusAfterReview', problems: 120 }, measure).width, long.width);
  assert.equal(nodeSize({ kind: 'rule', name: 'X'.repeat(80), problems: 0 }, measure).width, 320);
  // A fact fits its name alone: the type is not drawn.
  assert.deepEqual(nodeSize({ kind: 'fact', name: 'on', problems: 0 }, measure), { width: 72, height: 26 });
  const salary = nodeSize({ kind: 'fact', name: 'salaryCents', problems: 0 }, measure).width;
  assert.equal(salary, metrics.fact.lead + 11 * 7 + metrics.fact.trail + metrics.slack);
  assert.equal(nodeSize({ kind: 'fact', name: 'salaryCents', problems: 2 }, measure).width, salary + metrics.badge.minWidth + metrics.badge.gap);
});

test('organize keeps the bonus ruleset compact', () => {
  // Measured with results stacked under their rules (layout.ts lists the numbers): 3,337 x 956 at 7.2 units per
  // character, as Chromium draws the names. Fit on a 1440 x 900 window stays comfortably in the overview tier.
  const wide: Measure = (text, font) => Array.from(text).length * (font === 'badge' ? 6.5 : 7.2);
  const real = new Map<string, Size>();
  for (const id of graph.rules.keys()) real.set(ruleKey(id), nodeSize({ kind: 'rule', name: id, problems: 0 }, wide));
  for (const info of graph.facts.values()) real.set(factKey(info.name), nodeSize({ kind: 'fact', name: info.name, problems: 0 }, wide));
  const box = boundsOf([...organize(graph, real)].map(([key, at]) => rectAt(at, real.get(key)!)))!;
  assert.ok(box.width <= BONUS_WIDTH, `width ${box.width}`);
  assert.ok(box.height <= BONUS_HEIGHT, `height ${box.height}`);
  assert.ok(fitZoom(box, 1440, 856, { top: 24, right: 24, bottom: 24, left: 86 }) >= 0.38);
});

test('organize lays the bonus ruleset out left to right with no overlaps', () => {
  const positions = organize(graph, sizes);
  assert.equal(positions.size, nodeKeys(graph).length);
  assert.equal(positions.size, 66);
  assertNoOverlap(positions, sizes);
  const rect = (key: string) => rectAt(positions.get(key)!, sizes.get(key)!);
  // Every read runs left to right: a fact ends before the rule that reads it starts. Every result sits
  // under its rule, indented, the first one the stack's gap below the card, each next one below that.
  for (const edge of graph.edges) {
    if (edge.kind === 'read') {
      assert.ok(rect(factKey(edge.fact)).x + rect(factKey(edge.fact)).width < rect(ruleKey(edge.rule)).x, `${edge.fact} left of ${edge.rule}`);
      continue;
    }
    const rule = rect(ruleKey(edge.rule)), result = rect(factKey(edge.fact));
    assert.equal(result.x, rule.x + spacing.stack.indent, `${edge.fact} indented under ${edge.rule}`);
    assert.ok(stacked(rule, result), `${edge.fact} stacked under ${edge.rule}`);
  }
  const rule = rect('rule:CappedBonus'), result = rect('fact:cappedBonusCents');
  assert.equal(result.y, rule.y + rule.height + spacing.stack.gap);
  // An input sits just before its first reader, not at the far left.
  const reader = positions.get('rule:CappedBonus')!, budget = positions.get('fact:employeeBudgetCents')!;
  assert.equal(budget.x + sizes.get('fact:employeeBudgetCents')!.width + spacing.read, reader.x);
  // Whole units, with the drawing's top-left corner at the origin.
  assert.ok([...positions.values()].every(at => Number.isInteger(at.x) && Number.isInteger(at.y)));
  assert.equal(Math.min(...[...positions.values()].map(at => at.x)), 0);
  assert.equal(Math.min(...[...positions.values()].map(at => at.y)), 0);
});

test('organize puts a rule nothing reads one step after what it reads, not in the last column', () => {
  // LoyaltyTopUp reads companyBonusCents, and nothing reads its result, as when it was just added from the toolbar.
  const model: Model = structuredClone(fixtures.model);
  model.rules.push({
    id: 'LoyaltyTopUp', file: 'bonus.go', line: 900, requirement: '', source: '', usesContext: false, returnsError: false, stub: true,
    reads: [{ name: 'companyBonusCents', type: 'uint64' }], produces: [{ name: 'loyaltyTopUp', type: 'uint64' }],
  });
  const extended = deriveGraph(model);
  const extendedSizes = sizesOf(extended);
  const positions = organize(extended, extendedSizes);
  assertNoOverlap(positions, extendedSizes);
  const unitEnd = (key: string) => rectAt(positions.get(key)!, extendedSizes.get(key)!);
  const company = unitEnd('rule:CompanyBonus'), result = unitEnd('fact:companyBonusCents');
  const right = Math.max(company.x + company.width, result.x + result.width);
  const loyalty = positions.get('rule:LoyaltyTopUp')!;
  // Within one step: right of the unit, closer than the widest rule plus the gaps of a hand-over each side.
  assert.ok(loyalty.x > right, `${loyalty.x} after ${right}`);
  assert.ok(loyalty.x - right <= spacing.read + metrics.rule.maxWidth + spacing.read, `${loyalty.x - right} units after CompanyBonus`);
  // The requested outputs still end the flow together.
  const end = (key: string) => unitEnd(key).x + unitEnd(key).width;
  assert.equal(Math.max(end('rule:PaymentReference'), end('fact:paymentReference')), Math.max(...[...positions.keys()].map(end)));
});

test('organize spreads wide, high-fan-out layers in both depth and breadth while keeping small graphs at base spacing', () => {
  // Small 3-rule graph stays at base spacing.
  const smallModel: Model = {
    revision: 1,
    package: 'small',
    files: [{ path: 'rules.go', hash: '', state: 'ok' }],
    inputs: { type: 'In', file: 'facts.go', editable: true, fields: [{ field: 'A', fact: 'a', type: 'int', line: 1 }, { field: 'B', fact: 'b', type: 'int', line: 2 }] },
    outputs: { type: 'Out', file: 'facts.go', editable: true, fields: [{ field: 'Out', fact: 'out', type: 'int', line: 11 }] },
    rules: [
      { id: 'StepOne', file: 'rules.go', line: 1, requirement: '', source: '', usesContext: false, returnsError: false, stub: false, reads: [{ name: 'a', type: 'int' }], produces: [{ name: 'x', type: 'int' }] },
      { id: 'StepTwo', file: 'rules.go', line: 10, requirement: '', source: '', usesContext: false, returnsError: false, stub: false, reads: [{ name: 'b', type: 'int' }], produces: [{ name: 'y', type: 'int' }] },
      { id: 'Combine', file: 'rules.go', line: 20, requirement: '', source: '', usesContext: false, returnsError: false, stub: false, reads: [{ name: 'x', type: 'int' }, { name: 'y', type: 'int' }], produces: [{ name: 'out', type: 'int' }] },
    ],
  };
  const smallGraph = deriveGraph(smallModel);
  const smallSizes = sizesOf(smallGraph);
  const smallPos = organize(smallGraph, smallSizes);
  assertNoOverlap(smallPos, smallSizes);
  const smallA = rectAt(smallPos.get('fact:a')!, smallSizes.get('fact:a')!);
  const smallStepOne = rectAt(smallPos.get('rule:StepOne')!, smallSizes.get('rule:StepOne')!);
  assert.equal(smallStepOne.x - (smallA.x + smallA.width), spacing.read);
  const smallX = rectAt(smallPos.get('fact:x')!, smallSizes.get('fact:x')!);
  const smallStepTwo = rectAt(smallPos.get('rule:StepTwo')!, smallSizes.get('rule:StepTwo')!);
  const smallYGap = smallStepTwo.y > smallStepOne.y
    ? smallStepTwo.y - (smallX.y + smallX.height)
    : smallStepOne.y - (rectAt(smallPos.get('fact:y')!, smallSizes.get('fact:y')!).y + smallSizes.get('fact:y')!.height);
  assert.ok(smallYGap >= spacing.node, `small vertical gap ${smallYGap}`);

  // Wide, high-fan-out graph: 3 shared inputs -> 12 layer-1 rules -> 10 layer-2 rules -> 1 final sink.
  const inputs = ['documentData', 'euroclear', 'sixFlex'];
  const layer1 = Array.from({ length: 12 }, (_, i) => ({
    id: `ResolveField${i}`, file: 'rules.go', line: i * 10 + 1, requirement: '', source: '', usesContext: false, returnsError: false, stub: false,
    reads: inputs.map(name => ({ name, type: 'string' })),
    produces: [{ name: `resolved${i}`, type: 'string' }, { name: `resolvedErr${i}`, type: 'string' }],
  }));
  const layer2 = Array.from({ length: 10 }, (_, i) => ({
    id: `ValidateField${i}`, file: 'rules.go', line: 200 + i * 10, requirement: '', source: '', usesContext: false, returnsError: false, stub: false,
    reads: [{ name: `resolved${i}`, type: 'string' }, { name: `resolved${(i + 1) % 12}`, type: 'string' }, { name: `resolvedErr${i}`, type: 'string' }],
    produces: [{ name: `validated${i}`, type: 'bool' }],
  }));
  const sink = {
    id: 'AssembleResult', file: 'rules.go', line: 400, requirement: '', source: '', usesContext: false, returnsError: false, stub: false,
    reads: [...Array.from({ length: 10 }, (_, i) => ({ name: `validated${i}`, type: 'bool' })), ...Array.from({ length: 6 }, (_, i) => ({ name: `resolved${i}`, type: 'string' }))],
    produces: [{ name: 'goldenCopy', type: 'string' }],
  };
  const wideModel: Model = {
    revision: 1,
    package: 'wide',
    files: [{ path: 'rules.go', hash: '', state: 'ok' }],
    inputs: { type: 'In', file: 'facts.go', editable: true, fields: inputs.map((fact, i) => ({ field: fact, fact, type: 'string', line: i + 1 })) },
    outputs: { type: 'Out', file: 'facts.go', editable: true, fields: [{ field: 'GoldenCopy', fact: 'goldenCopy', type: 'string', line: 21 }] },
    rules: [...layer1, ...layer2, sink],
  };
  const wideGraph = deriveGraph(wideModel);
  const wideSizes = sizesOf(wideGraph);
  const widePos = organize(wideGraph, wideSizes);
  assertNoOverlap(widePos, wideSizes);
  const wRect = (key: string) => rectAt(widePos.get(key)!, wideSizes.get(key)!);

  // Horizontal separation between dense layers exceeds base spacing.read and stays capped.
  const inputMaxRight = Math.max(...inputs.map(name => wRect(factKey(name)).x + wRect(factKey(name)).width));
  const layer1MinLeft = Math.min(...layer1.map(rule => wRect(ruleKey(rule.id)).x));
  const gap01 = layer1MinLeft - inputMaxRight;
  assert.ok(gap01 > spacing.read + 40, `dense input->layer1 gap ${gap01} should exceed base ${spacing.read}`);
  assert.ok(gap01 <= spacing.read + spread.maxExtraRead, `dense gap ${gap01} stays capped`);

  const layer1MaxRight = Math.max(...layer1.flatMap(rule => [ruleKey(rule.id), ...rule.produces.map(p => factKey(p.name))]).map(k => wRect(k).x + wRect(k).width));
  const layer2MinLeft = Math.min(...layer2.map(rule => wRect(ruleKey(rule.id)).x));
  const gap12 = layer2MinLeft - layer1MaxRight;
  assert.ok(gap12 > spacing.read + 40, `dense layer1->layer2 gap ${gap12} should exceed base ${spacing.read}`);

  // Vertical separation between stacked rule+fact units in layer 1 exceeds base spacing.node.
  const layer1Spans = layer1.map(rule => {
    const boxes = [ruleKey(rule.id), ...rule.produces.map(p => factKey(p.name))].map(wRect);
    return { top: Math.min(...boxes.map(b => b.y)), bottom: Math.max(...boxes.map(b => b.y + b.height)) };
  }).sort((a, b) => a.top - b.top);
  const minVerticalGap = Math.min(...layer1Spans.slice(1).map((span, i) => span.top - layer1Spans[i]!.bottom));
  assert.ok(minVerticalGap > spacing.node, `dense vertical gap ${minVerticalGap} should exceed base ${spacing.node}`);
});

test('organize separates disconnected components vertically by at least spacing.component', () => {
  const model: Model = {
    revision: 1,
    package: 'split',
    files: [{ path: 'rules.go', hash: '', state: 'ok' }],
    inputs: { type: 'In', file: 'facts.go', editable: true, fields: [{ field: 'A', fact: 'a', type: 'int', line: 1 }, { field: 'B', fact: 'b', type: 'int', line: 2 }] },
    outputs: { type: 'Out', file: 'facts.go', editable: true, fields: [{ field: 'OutA', fact: 'outA', type: 'int', line: 11 }, { field: 'OutB', fact: 'outB', type: 'int', line: 12 }] },
    rules: [
      { id: 'AlphaOne', file: 'rules.go', line: 1, requirement: '', source: '', usesContext: false, returnsError: false, stub: false, reads: [{ name: 'a', type: 'int' }], produces: [{ name: 'midA', type: 'int' }] },
      { id: 'AlphaTwo', file: 'rules.go', line: 10, requirement: '', source: '', usesContext: false, returnsError: false, stub: false, reads: [{ name: 'midA', type: 'int' }], produces: [{ name: 'outA', type: 'int' }] },
      { id: 'BetaOne', file: 'rules.go', line: 20, requirement: '', source: '', usesContext: false, returnsError: false, stub: false, reads: [{ name: 'b', type: 'int' }], produces: [{ name: 'midB', type: 'int' }] },
      { id: 'BetaTwo', file: 'rules.go', line: 30, requirement: '', source: '', usesContext: false, returnsError: false, stub: false, reads: [{ name: 'midB', type: 'int' }], produces: [{ name: 'outB', type: 'int' }] },
    ],
  };
  const g = deriveGraph(model);
  const s = sizesOf(g);
  const pos = organize(g, s);
  assertNoOverlap(pos, s);
  const alphaBounds = boundsOf(['fact:a', 'rule:AlphaOne', 'fact:midA', 'rule:AlphaTwo', 'fact:outA'].map(k => rectAt(pos.get(k)!, s.get(k)!)))!;
  const betaBounds = boundsOf(['fact:b', 'rule:BetaOne', 'fact:midB', 'rule:BetaTwo', 'fact:outB'].map(k => rectAt(pos.get(k)!, s.get(k)!)))!;
  const verticalGap = Math.max(betaBounds.y - (alphaBounds.y + alphaBounds.height), alphaBounds.y - (betaBounds.y + betaBounds.height));
  assert.ok(verticalGap >= spacing.component, `component gap ${verticalGap} should be at least ${spacing.component}`);
});

// The bonus model with one more rule, RetentionBonus, that reads cappedBonusCents and produces retentionCents.
function withNewRule(): Model {
  const model: Model = structuredClone(fixtures.model);
  model.rules.push({
    id: 'RetentionBonus', file: 'bonus.go', line: 900, requirement: '', source: '', usesContext: false, returnsError: false, stub: true,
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
  // The rule goes right of the fact it reads, its result under the rule as Organize stacks it.
  assert.ok(rule.x >= fact.x + afterSizes.get('fact:cappedBonusCents')!.width);
  // Under it, indented; lower when another node is in the way.
  assert.equal(made.x, rule.x + spacing.stack.indent);
  assert.ok(made.y >= rule.y + metrics.rule.height + spacing.stack.gap);
  assert.ok(stacked(rectAt(rule, afterSizes.get('rule:RetentionBonus')!), rectAt(made, afterSizes.get('fact:retentionCents')!)));
  assertNoOverlap(result.positions, afterSizes);
});

test('a second result arriving goes under the rule, below the results already there', () => {
  const positions = organize(graph, sizes);
  const model: Model = structuredClone(fixtures.model);
  model.rules.find(rule => rule.id === 'CappedBonus')!.produces.push({ name: 'capApplied', type: 'bool' });
  const after = deriveGraph(model);
  const afterSizes = sizesOf(after);
  const result = reconcile({ before: graph, after, positions, memory: new Map(), pending: new Map(), sizes: afterSizes });
  const first = rectAt(result.positions.get('fact:cappedBonusCents')!, afterSizes.get('fact:cappedBonusCents')!);
  const second = result.positions.get('fact:capApplied')!;
  assert.equal(second.x, first.x);
  assert.ok(second.y >= first.y + first.height + spacing.stack.gap);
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

test('a result stacked under its rule gets a short elbow from the rule\'s bottom edge into its in port', () => {
  const rule = { x: 0, y: 0, width: 160, height: 36 }, result = { x: 16, y: 42, width: 180, height: 26 };
  const [trunk, corner, end] = elbowPoints(rule, { x: result.x - 6, y: result.y + 13 });
  // Down the trunk near the rule's left end, starting inside the card, then right into the port.
  assert.deepEqual(trunk, { x: elbow.trunk, y: 35 });
  assert.deepEqual(corner, { x: elbow.trunk, y: 55 });
  assert.deepEqual(end, { x: 10, y: 55 });
  assert.equal(wirePath(rule, result, true), 'M6,35 L6,53 Q6,55 8,55 L10,55');
  // A result over its rule: the trunk leaves the top edge.
  assert.match(wirePath({ ...rule, y: 100 }, result, true), /^M6,101 /);
  // The same rects as a read, or a result moved right of the rule's out port, keep the usual paths.
  assert.ok(!wirePath(rule, result).startsWith('M6,'));
  assert.ok(wirePath(rule, { ...result, x: 200 }, true).startsWith('M160,18 C'));
  // Too close to the trunk for the corner and the arrowhead: the backward detour, as before.
  assert.ok(!stacked(rule, { ...result, x: 8 }));
});

test('a result that cannot dock leaves the rule\'s bottom or top edge and never crosses either node', () => {
  const rule = { x: 200, y: 100, width: 160, height: 36 };
  const legs = (to: Rect) => {
    const points = branchPoints(rule, to, { x: to.x - 6, y: to.y + to.height / 2 })!;
    assert.ok(points, 'routed');
    // Every leg but the first (inside the card's edge) and the last (into the port) stays off both nodes.
    for (let index = 1; index < points.length - 2; index++) {
      for (const rect of [rule, to]) assert.ok(!crosses(points[index]!, points[index + 1]!, rect), `leg ${index} crosses a node`);
    }
    assert.ok(points.at(-1)!.x > points.at(-2)!.x, 'enters the in port from the left');
    assert.equal(points[0]!.x, rule.x + elbow.trunk, 'leaves at the trunk');
    return points;
  };
  // Below, its left end left of the rule's: down out of the bottom edge, along the gap, into the port. No loop round the card.
  const below = legs({ x: 150, y: 180, width: 140, height: 26 });
  assert.equal(below[0]!.y, rule.y + rule.height - 1);
  assert.equal(below[1]!.y, (136 + 180) / 2);
  assert.match(wirePath(rule, { x: 150, y: 180, width: 140, height: 26 }, true), /^M206,135 /);
  // Above: out of the top edge.
  const above = legs({ x: 150, y: 20, width: 140, height: 26 });
  assert.equal(above[0]!.y, rule.y + 1);
  // Docked too close to the trunk for the corner: the same short path, not the backward detour.
  legs({ x: 204, y: 142, width: 140, height: 26 });
  // Below and just right of the card, its in port still left of the out port.
  legs({ x: 362, y: 160, width: 100, height: 26 });
  // Beside it on the left: under (or over) both, out of the bottom edge.
  const beside = legs({ x: 0, y: 105, width: 140, height: 26 });
  assert.ok(beside[1]!.y > 136 || beside[1]!.y < 100);
  // Overlapping the rule's height on its right: left to the backward detour. Read wires keep it too.
  assert.equal(branchPoints(rule, { x: 362, y: 110, width: 100, height: 26 }, { x: 356, y: 123 }), undefined);
  assert.match(wirePath({ x: 150, y: 180, width: 140, height: 26 }, rule), /^M290,193 L298,193 Q306,193 /);
});

test('the results docked under a rule are those it alone produces, drawn as the elbow', () => {
  const positions = organize(graph, sizes);
  const rects = new Map([...positions].map(([key, at]) => [key, rectAt(at, sizes.get(key)!)] as const));
  assert.deepEqual(dockedResults(graph, 'CappedBonus', rects), ['fact:cappedBonusCents']);
  // Moved off the rule, a result is no longer docked.
  rects.set('fact:cappedBonusCents', { ...rects.get('fact:cappedBonusCents')!, x: rects.get('rule:CappedBonus')!.x - 200 });
  assert.deepEqual(dockedResults(graph, 'CappedBonus', rects), []);
  // A result two rules produce follows neither.
  const model: Model = structuredClone(fixtures.model);
  model.rules.find(rule => rule.id === 'FinalBonus')!.produces.push({ name: 'cappedBonusCents', type: 'uint64' });
  const shared = deriveGraph(model);
  const sharedRects = new Map([...organize(shared, sizesOf(shared))].map(([key, at]) => [key, rectAt(at, sizesOf(shared).get(key)!)] as const));
  assert.deepEqual(dockedResults(shared, 'CappedBonus', sharedRects), []);
});

test('a forward wire bends above or below the nodes in its way, and keeps the plain curve when nothing is', () => {
  const start = { x: 100, y: 100 }, end = { x: 700, y: 100 };
  assert.equal(forwardCurve(start, end, [{ x: 300, y: 300, width: 100, height: 36 }]).segments.length, 1);
  // A card straddling the straight line: the wire takes a lane just above it, the shorter way round.
  const card = { x: 350, y: 90, width: 120, height: 36 };
  const around = forwardCurve(start, end, [card]);
  assert.equal(around.segments.length, 3);
  const lane = around.segments[1]![2].y;
  assert.equal(lane, card.y - avoidSpacing.lane);
  assert.equal(around.segments.at(-1)![2].x, end.x);
  // A second card where the upper lane would run pushes that lane up past it; the lower lane is then shorter.
  const above = { x: 330, y: 40, width: 120, height: 36 };
  const lower = forwardCurve(start, end, [card, above]);
  assert.equal(lower.segments[1]![2].y, card.y + card.height + avoidSpacing.lane);
  // Nothing to gain: a node right at the port leaves no room to bend, so the plain curve stays.
  assert.equal(forwardCurve(start, end, [{ x: 95, y: 80, width: 30, height: 40 }]).segments.length, 1);
});

test('a detour is taken only when it stays clear of every node and trunk and is not much longer', () => {
  const start = { x: 100, y: 100 }, end = { x: 700, y: 100 };
  const card = { x: 350, y: 90, width: 120, height: 36 };
  // A node just above where the upper lane's climb runs, and one below where the lower lane's descent runs: no clean
  // way round, so the plain curve stays and runs under the card.
  const nearUp = { x: 180, y: 50, width: 120, height: 26 }, nearDown = { x: 180, y: 140, width: 120, height: 26 };
  assert.equal(forwardCurve(start, end, [card, nearUp, nearDown]).segments.length, 1);
  // A tall card in the way of a short wire: going round would be far longer than the plain curve.
  const tall = { x: 300, y: -200, width: 60, height: 600 };
  assert.equal(forwardCurve(start, { x: 500, y: 100 }, [tall]).segments.length, 1);
  // A rule's trunk counts as an obstacle: the lane it would run along is refused, the other side taken.
  const trunk = { x: 405, y: 40, width: 2, height: 44 };
  const taken = forwardCurve(start, end, [card, trunk]);
  assert.equal(taken.segments.length, 3);
  assert.ok(taken.segments[1]![2].y > card.y + card.height);
});

test('the trunk of a rule runs from its edge to its farthest docked result', () => {
  const positions = organize(graph, sizes);
  const rects = new Map([...positions].map(([key, at]) => [key, rectAt(at, sizes.get(key)!)] as const));
  const rule = rects.get('rule:CappedBonus')!, result = rects.get('fact:cappedBonusCents')!;
  assert.deepEqual(trunks(graph, rects).get('rule:CappedBonus'),
    { x: rule.x + elbow.trunk - 1, y: rule.y + rule.height, width: 2, height: result.y + result.height / 2 - rule.y - rule.height });
});

test('a backward wire goes around a node in its way when the way round is short', () => {
  const from = { x: 600, y: 0, width: 120, height: 36 }, to = { x: 0, y: 200, width: 120, height: 26 };
  const start = { x: 720, y: 18 }, end = { x: -6, y: 213 };
  const plain = corners(from, to);
  // A node sits on the plain lane, between the two.
  const block = { x: 300, y: plain[2]!.y - 20, width: 120, height: 40 };
  const around = detourAround(start, end, from, to, [block]);
  for (let index = 0; index < around.length - 1; index++) assert.ok(!crosses(around[index]!, around[index + 1]!, block), `leg ${index} crosses the node`);
  assert.ok(!wireRoute(from, to, false, [block]).crosses);
  // A node over the leg out of the source: the leg moves right of it, and the route stays clear.
  const source = { x: 600, y: 300, width: 100, height: 26 }, target = { x: 0, y: 100, width: 120, height: 36 };
  // Over the leg up out of the source, with a wide node under the source so going below is too long.
  const onLeg = { x: 705, y: 200, width: 55, height: 90 }, under = { x: 300, y: 335, width: 600, height: 400 };
  const legs = detourAround({ x: 700, y: 313 }, { x: -6, y: 118 }, source, target, [onLeg, under]);
  assert.ok(legs[1]!.x >= onLeg.x + onLeg.width, 'the out leg passes right of the node');
  for (let index = 0; index < legs.length - 1; index++) assert.ok(!crosses(legs[index]!, legs[index + 1]!, onLeg), `leg ${index} crosses the node`);
  // A wall too tall to go round within the stretch: the plain detour stays, and it runs under the node.
  const wall = { x: 300, y: -2000, width: 120, height: 4000 };
  assert.deepEqual(detourAround(start, end, from, to, [wall]), plain);
  assert.ok(wireRoute(from, to, false, [wall]).crosses);
});

test('a rule name splits at the camel-case hump that balances the two lines', () => {
  assert.deepEqual(nameLines('PerformanceFactor'), ['Performance', 'Factor']);
  assert.deepEqual(nameLines('IsBonusEligible'), ['IsBonus', 'Eligible']);
  assert.deepEqual(nameLines('HTTPServerTimeout'), ['HTTPServer', 'Timeout']);
  assert.deepEqual(nameLines('Rule'), ['Rule']);
  assert.deepEqual(nameLines('snake_case_name'), ['snake_', 'case_name']);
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

test('a bent wire moves with its two ends and keeps its first and last stretch level', () => {
  const still = { x: 0, y: 0 };
  const curve = { curve: { start: { x: 0, y: 0 }, segments: [[{ x: 40, y: 0 }, { x: 60, y: 50 }, { x: 100, y: 50 }]] as [Point, Point, Point][] } };
  assert.equal(bentPath(curve, still, still), 'M0,0 C40,0 60,50 100,50');
  assert.equal(bentPath(curve, { x: 0, y: 10 }, { x: 4, y: -20 }), 'M0,10 C40,10 64,30 104,30');
  // A detour of six corners: the two in the middle move by a third and two thirds of the way between the ends' shifts,
  // and each corner is rounded where it lands, so its radius does not stretch with the wire.
  const detour = { corners: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 60 }, { x: 90, y: 60 }, { x: 90, y: 120 }, { x: 150, y: 120 }], radius: 10 };
  assert.equal(bentPath(detour, still, still), 'M0,0 L20,0 Q30,0 30,10 L30,50 Q30,60 40,60 L80,60 Q90,60 90,70 L90,110 Q90,120 100,120 L150,120');
  assert.equal(
    bentPath(detour, still, { x: 0, y: 30 }),
    'M0,0 L20,0 Q30,0 30,10 L30,60 Q30,70 39.9,71.6 L80.1,78.4 Q90,80 90,90 L90,140 Q90,150 100,150 L150,150',
  );
  const from = { x: 0, y: 0, width: 100, height: 36 }, to = { x: 300, y: 80, width: 100, height: 36 };
  const route = wireRoute(from, to);
  assert.equal(bentPath(route.shape, still, still), route.d, 'a route unbent is the route as drawn');
});

test('a loose wire is one curve whichever way it runs; a held one turns round above its two nodes with no corner in it', () => {
  const left = { x: 0, y: 0, width: 100, height: 36 }, right = { x: 300, y: 80, width: 100, height: 36 };
  assert.equal(looseRoute(left, right).d, wireRoute(left, right).d);
  assert.equal(heldRoute(left, right).d, wireRoute(left, right).d);
  assert.match(looseRoute(right, left).d, /^M400,98 C[^CLQ]+$/, 'a backward loose one loops round in a single curve');
  // Level with each other, that curve would be a line through both names.
  const level = { ...right, y: 0 };
  // Held, it leaves by a half turn down to the lane a detour takes, 16 below both, runs back along it, and turns up into its port.
  assert.equal(heldRoute(level, left).d, 'M400,18 C422.7,18 422.7,52 400,52 C264.7,52 129.3,52 -6,52 C-28.7,52 -28.7,18 -6,18');
  // Nothing but its own two nodes shapes it.
  const between = { x: 150, y: 40, width: 100, height: 36 };
  assert.ok(!wireRoute(level, left, false, [between]).d.includes(heldRoute(level, left).d));
});

test('the nearest free spot is the least move up or down out of the way, in its own column however full', () => {
  const box = (x: number, y: number): Rect => ({ x, y, width: 200, height: 36 });
  const gap = spacing.clearance;
  // On one node, a little below its middle: straight down.
  assert.deepEqual(nearestFree(box(0, 10), [box(0, 0)]), { x: 0, y: 36 + gap });
  assert.deepEqual(nearestFree(box(300, 300), [box(0, 0)]), { x: 300, y: 300 }, 'a free spot is kept');
  // In a full column it goes past the end of the column, never out to the side.
  const column = Array.from({ length: 9 }, (_, index) => box(0, (index - 4) * 48));
  const clear = nearestFree(box(150, 10), column);
  assert.deepEqual(clear, { x: 150, y: 4 * 48 + 36 + gap });
  assert.ok(!column.some(rect => overlaps({ ...box(0, 0), ...clear }, rect, gap)));
});

test('C1: organize groups multi-file rulesets into cohesive non-overlapping vertical file bands while keeping downstream files on the right', () => {
  const large = deriveGraph(largeModel());
  const largeSizes = sizesOf(large);
  const pos = organize(large, largeSizes);
  assert.equal(pos.size, nodeKeys(large).length);
  assertNoOverlap(pos, largeSizes);

  // Compute the vertical band of each rule-bearing file (rules + docked produced facts).
  const rects = new Map([...pos].map(([key, at]) => [key, rectAt(at, largeSizes.get(key)!)] as const));
  const spans = new Map<string, { top: number; bottom: number; minX: number; maxX: number }>();
  for (const rule of large.rules.values()) {
    const members = [ruleKey(rule.id), ...dockedResults(large, rule.id, rects)].map(key => rects.get(key)!);
    const box = boundsOf(members)!;
    const prev = spans.get(rule.file);
    spans.set(rule.file, prev
      ? { top: Math.min(prev.top, box.y), bottom: Math.max(prev.bottom, box.y + box.height), minX: Math.min(prev.minX, box.x), maxX: Math.max(prev.maxX, box.x + box.width) }
      : { top: box.y, bottom: box.y + box.height, minX: box.x, maxX: box.x + box.width });
  }
  assert.equal(spans.size, 7);

  // Every pair of rule-bearing files occupies disjoint vertical bands separated by at least spacing.band.
  const orderedBands = [...spans.entries()].sort((a, b) => a[1].top - b[1].top);
  for (let index = 1; index < orderedBands.length; index++) {
    const [prevFile, prev] = orderedBands[index - 1]!;
    const [currFile, curr] = orderedBands[index]!;
    const gap = curr.top - prev.bottom;
    assert.ok(gap >= spacing.band, `band gap between ${prevFile} and ${currFile} is ${gap} (expected >= ${spacing.band})`);
  }

  // Downstream aggregator file decision.go sits cleanly to the right of upstream domain files.
  const decision = spans.get('decision.go')!;
  for (const upstream of ['eligibility.go', 'income.go', 'liabilities.go', 'scoring.go']) {
    assert.ok(decision.minX > spans.get(upstream)!.maxX, `decision.go (${decision.minX}) sits right of ${upstream} (${spans.get(upstream)!.maxX})`);
  }
});

test('C1: fileFrames returns frames for clean multi-file bands, empty for single-file bonus, and auto-hides overlapping or polluted frames', () => {
  // Single rule-bearing file (bonus.go): no frames.
  assert.deepEqual(fileFrames(graph, organize(graph, sizes), sizes), []);

  // Multi-file organized largeModel: all 7 rule-bearing files get clean non-overlapping frames.
  const large = deriveGraph(largeModel());
  const largeSizes = sizesOf(large);
  const pos = organize(large, largeSizes);
  const frames = fileFrames(large, pos, largeSizes);
  assert.equal(frames.length, 7);
  for (let i = 0; i < frames.length; i++) {
    for (let j = i + 1; j < frames.length; j++) {
      assert.ok(!overlaps(frames[i]!.rect, frames[j]!.rect), `${frames[i]!.file} frame overlaps ${frames[j]!.file} frame`);
    }
  }

  // Dragging a rule from eligibility.go right onto income.go's band hides both colliding frames while preserving untouched files.
  const scattered = new Map(pos);
  const incomeSpot = pos.get('rule:TotalGrossIncome')!;
  scattered.set('rule:AgeEligible', { x: incomeSpot.x, y: incomeSpot.y + 4 });
  const afterScatter = fileFrames(large, scattered, largeSizes);
  const shown = new Set(afterScatter.map(frame => frame.file));
  assert.equal(shown.has('eligibility.go'), false, 'scattered eligibility.go frame hides');
  assert.equal(shown.has('income.go'), false, 'invaded income.go frame hides');
  assert.equal(shown.has('decision.go'), true, 'untouched decision.go frame stays visible');
});

test('A2: busTrunks allocates parallel offset broadcast and aggregator trunks and routes whole attached orthogonal wires with obstacle fallback', () => {
  const large = deriveGraph(largeModel());
  const largeSizes = sizesOf(large);
  const pos = organize(large, largeSizes);
  const rects = new Map([...pos].map(([key, at]) => [key, rectAt(at, largeSizes.get(key)!)] as const));
  const buses = busTrunks(large, rects);

  // All 3 high-fan-out broadcast inputs get distinct parallel trunks separated by at least bus.laneGap.
  const broadcastXs = ['fact:productTier', 'fact:applicantRegion', 'fact:referenceRateBps'].map(key => {
    const x = buses.broadcast.get(key);
    assert.ok(x !== undefined, `${key} has a broadcast trunk`);
    return x;
  }).sort((a, b) => a - b);
  assert.ok(broadcastXs[1]! - broadcastXs[0]! >= bus.laneGap, 'first two broadcast trunks offset by laneGap');
  assert.ok(broadcastXs[2]! - broadcastXs[1]! >= bus.laneGap, 'second and third broadcast trunks offset by laneGap');

  // All 4 aggregator sink rules (>= 5 reads) get collector trunks.
  for (const key of ['rule:RiskAssessment', 'rule:OfferTerms', 'rule:FinalDecision', 'rule:DecisionAudit']) {
    assert.ok(buses.aggregator.has(key), `${key} has an aggregator trunk`);
  }

  // Verify port attachment and cornered shape on a broadcast wire and an aggregator wire.
  const fromRect = rects.get('fact:applicantRegion')!;
  const toRect = rects.get('rule:AgeEligible')!;
  const trunkX = buses.broadcast.get('fact:applicantRegion')!;
  const route = busWireRoute(fromRect, toRect, trunkX, [])!;
  assert.ok(route, 'bus route produced');
  assert.ok('corners' in route.shape, 'bus route uses cornered shape');
  assert.equal(route.shape.radius, bus.radius);
  assert.deepEqual(route.shape.corners[0], { x: fromRect.x + fromRect.width, y: fromRect.y + fromRect.height / 2 });
  assert.deepEqual(route.shape.corners.at(-1), { x: toRect.x - arrow.length, y: toRect.y + toRect.height / 2 });
  // Works cleanly with bentPath during Space-mode drags.
  assert.equal(bentPath(route.shape, { x: 0, y: 0 }, { x: 0, y: 0 }), route.d);

  // Graceful fallback to undefined (so caller falls back to wireRoute):
  // 1) Span too narrow.
  assert.equal(busWireRoute({ x: 0, y: 0, width: 100, height: 26 }, { x: 120, y: 80, width: 120, height: 36 }, 110, []), undefined);
  // 2) Backward wire.
  assert.equal(busWireRoute({ x: 400, y: 0, width: 100, height: 26 }, { x: 100, y: 80, width: 120, height: 36 }, 250, []), undefined);
  // 3) Unrelated obstacle intersecting the vertical trunk segment.
  const obstacle: Rect = { x: trunkX - 20, y: Math.min(fromRect.y, toRect.y), width: 40, height: Math.abs(toRect.y - fromRect.y) + 40 };
  assert.equal(busWireRoute(fromRect, toRect, trunkX, [obstacle]), undefined);
});

test('D2: compact mode reduces organized vertical height while preserving valid docked v1 positions for folded facts', () => {
  const normalPositions = organize(graph, sizes);
  const normalBounds = boundsOf([...normalPositions].map(([key, at]) => rectAt(at, sizes.get(key)!)))!;

  const compact = compactableFacts(graph);
  const compactSizes = new Map<string, Size>();
  for (const id of graph.rules.keys()) {
    const folded = compact.byRule.get(id);
    compactSizes.set(ruleKey(id), nodeSize({
      kind: 'rule', name: id, problems: 0,
      ...(folded?.length ? { compactResults: folded.map(name => ({ name })) } : {}),
    }, measure));
  }
  for (const info of graph.facts.values()) {
    compactSizes.set(factKey(info.name), nodeSize({ kind: 'fact', name: info.name, problems: 0 }, measure));
  }

  const compactPositions = organize(graph, compactSizes, undefined, { compact: true });
  // Every node in the graph still gets a valid integer v1 coordinate.
  assert.equal(compactPositions.size, nodeKeys(graph).length);
  assert.ok([...compactPositions.values()].every(at => Number.isInteger(at.x) && Number.isInteger(at.y)));

  // Visible compact nodes do not overlap and total vertical height shrinks substantially.
  const visibleCompact = new Map([...compactPositions].filter(([key]) => !key.startsWith('fact:') || !compact.ownerOf.has(key.slice('fact:'.length))));
  assertNoOverlap(visibleCompact, compactSizes);
  const compactBounds = boundsOf([...visibleCompact].map(([key, at]) => rectAt(at, compactSizes.get(key)!)))!;
  assert.ok(compactBounds.height < normalBounds.height, `compact height ${compactBounds.height} < normal height ${normalBounds.height}`);

  // Folded facts receive valid docked v1 positions indented beneath their rule's standard height.
  const ruleAt = compactPositions.get('rule:CappedBonus')!;
  const foldedAt = compactPositions.get('fact:cappedBonusCents')!;
  assert.equal(foldedAt.x, ruleAt.x + spacing.stack.indent);
  assert.equal(foldedAt.y, ruleAt.y + metrics.rule.height + spacing.stack.gap);

  // Cluster card sizing fits file name, rule count pill, and optional problem badge within bounds.
  const plainCluster = nodeSize({ kind: 'cluster', file: 'eligibility.go', ruleCount: 5, problems: 0 }, measure);
  const errorCluster = nodeSize({ kind: 'cluster', file: 'eligibility.go', ruleCount: 5, problems: 2 }, measure);
  assert.equal(plainCluster.height, metrics.cluster.height);
  assert.ok(plainCluster.width >= metrics.cluster.minWidth && plainCluster.width <= metrics.cluster.maxWidth);
  assert.ok(errorCluster.width > plainCluster.width);
});
