import assert from 'node:assert/strict';
import test from 'node:test';
import { model as fixture } from '../../fixtures/typed';
import { deriveGraph } from '../derive';
import type { Model } from '../protocol';
import type { State } from '../store';
import type { MenuItem } from '../widgets/menu';
import { canvasItems, edgeItems, factItems, ruleItems, type CanvasCommands } from './menu';

/** A state holding `model` and nothing else. */
function stateOf(model: Model): State {
  return {
    model, graph: deriveGraph(model), valuesEnabled: false, history: { entries: [], cursor: 0 },
    selection: {}, connection: 'open', backend: 'mock', writing: 0, query: '', isolated: false, fileFilter: new Set(), foldedHubs: new Set(),
    compactResults: false, collapsedFiles: new Set(),
  };
}

/** The fixture with `change` applied to a deep copy of it. */
function changed(change: (model: Model) => void): State {
  const model = structuredClone(fixture);
  change(model);
  return stateOf(model);
}

/** Commands that record every call as [name, ...arguments]. */
function recorder(): { commands: CanvasCommands; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const commands = new Proxy({}, { get: (_, name) => (...args: unknown[]) => { calls.push([name, ...args]); } }) as CanvasCommands;
  return { commands, calls };
}

/** Row ids in order, with '-' for a separator. */
const ids = (items: MenuItem[]) => items.map(item => item.kind === 'item' ? item.id : '-');
const row = (items: MenuItem[], id: string) => {
  const found = items.find(item => item.kind === 'item' && item.id === id);
  assert.ok(found && found.kind === 'item', `no row ${id}`);
  return found;
};

const state = stateOf(fixture);
const { commands } = recorder();

test('Each menu lists its rows in order', () => {
  assert.deepEqual(ids(canvasItems(state, commands)), ['new-rule', 'new-input', '-', 'organize', 'fit']);
  assert.deepEqual(ids(ruleItems(state, 'TenureAward', commands)), ['edit', '-', 'add-read', 'add-result', '-', 'rename', 'copy-name', '-', 'delete']);
  assert.deepEqual(ids(factItems(state, 'goodPerformance', commands)), ['edit', 'select-producer', '-', 'wire', 'request-output', '-', 'rename', 'copy-name', '-', 'remove']);
  assert.deepEqual(ids(edgeItems(state, { kind: 'read', rule: 'TenureAward', fact: 'tenureMonths' }, commands)), ['select-fact', 'select-rule', '-', 'remove']);
});

test('Rows show the key that does the same, and only the last row is destructive', () => {
  const rule = ruleItems(state, 'TenureAward', commands);
  assert.equal(row(rule, 'edit').keys, 'Enter');
  assert.equal(row(rule, 'add-read').keys, 'A');
  assert.equal(row(rule, 'rename').keys, 'F2');
  assert.equal(row(rule, 'delete').keys, 'Delete');
  assert.deepEqual(rule.filter(item => item.kind === 'item' && item.danger), [rule[rule.length - 1]]);
  assert.equal(row(canvasItems(state, commands), 'fit').keys, '0');
  assert.equal(row(factItems(state, 'goodPerformance', commands), 'wire').keys, 'W');
});

test('An empty canvas disables Organize and Fit', () => {
  const empty = changed(model => { model.rules = []; model.inputs.fields = []; model.outputs.fields = []; });
  const items = canvasItems(empty, commands);
  assert.ok(row(items, 'organize').disabled);
  assert.ok(row(items, 'fit').disabled);
  assert.equal(row(items, 'new-rule').disabled, undefined);
});

test('Inputs declared elsewhere disable New input and Remove input', () => {
  const locked = changed(model => { model.inputs.editable = false; });
  assert.equal(row(canvasItems(locked, commands), 'new-input').disabled, 'Inputs is declared outside this package');
  assert.equal(row(factItems(locked, 'tenureMonths', commands), 'remove').disabled, 'Inputs is declared outside this package');
});

test('An unsupported rule disables Add read, Add result, and its wires with its reason', () => {
  const reason = 'TenureAward has a body this editor cannot change';
  const odd = changed(model => { model.rules.find(rule => rule.id === 'TenureAward')!.unsupported = reason; });
  const items = ruleItems(odd, 'TenureAward', commands);
  assert.equal(row(items, 'add-read').disabled, reason);
  assert.equal(row(items, 'add-result').disabled, reason);
  assert.equal(row(items, 'rename').disabled, undefined);
  assert.equal(row(edgeItems(odd, { kind: 'read', rule: 'TenureAward', fact: 'tenureMonths' }, commands), 'remove').disabled, reason);
});

test('An input ends in Remove input and has no Request output row', () => {
  const items = factItems(state, 'tenureMonths', commands);
  assert.equal(items.some(item => item.kind === 'item' && item.id === 'request-output'), false);
  const last = items[items.length - 1]!;
  assert.ok(last.kind === 'item' && last.id === 'remove' && last.label === 'Remove input' && last.danger);
});

test('A derived fact ends in Remove result; a requested one reads Stop requesting', () => {
  assert.equal(row(factItems(state, 'goodPerformance', commands), 'remove').label, 'Remove result');
  assert.equal(row(factItems(state, 'goodPerformance', commands), 'request-output').label, 'Request output');
  assert.equal(row(factItems(state, 'finalBonusCents', commands), 'request-output').label, 'Stop requesting');
});

test('Outputs declared elsewhere disable Request output', () => {
  const locked = changed(model => { model.outputs.editable = false; });
  assert.equal(row(factItems(locked, 'goodPerformance', commands), 'request-output').disabled, 'Outputs is declared outside this package');
});

test('A fact with two producers, or none, cannot be removed from its menu', () => {
  const twice = changed(model => {
    model.rules.find(rule => rule.id === 'RetentionAward')!.produces.push({ name: 'tenureAwardCents', type: 'int64' });
  });
  assert.equal(row(factItems(twice, 'tenureAwardCents', commands), 'remove').disabled, 'Has 2 producers. Remove a wire instead.');
  // With two producers neither is the one to go to, so there is no Select row.
  assert.equal(factItems(twice, 'tenureAwardCents', commands).some(item => item.kind === 'item' && item.id === 'select-producer'), false);
  const dangling = changed(model => { model.rules.find(rule => rule.id === 'TenureAward')!.reads.push({ name: 'ghost', type: 'bool' }); });
  const items = factItems(dangling, 'ghost', commands);
  assert.equal(row(items, 'remove').disabled, 'No producer. Remove its reads instead.');
  assert.equal(items.some(item => item.kind === 'item' && item.id === 'request-output'), false);
});

test('A derived fact selects its one producer, and an input has no such row', () => {
  const { commands, calls } = recorder();
  const select = row(factItems(state, 'goodPerformance', commands), 'select-producer');
  assert.equal(select.label, 'Select GoodPerformance');
  assert.equal(select.icon, 'square-function');
  select.run();
  assert.deepEqual(calls, [['select', { rule: 'GoodPerformance' }]]);
  assert.equal(factItems(state, 'tenureMonths', commands).some(item => item.kind === 'item' && item.id === 'select-producer'), false);
});

test('Wire to rule is disabled when no rule can take the fact', () => {
  // The only rule left already reads it.
  const single = changed(model => {
    model.rules = [model.rules.find(rule => rule.id === 'TenureAward')!];
    model.outputs.fields = [];
  });
  assert.equal(row(factItems(single, 'tenureMonths', commands), 'wire').disabled, 'No rule can take it');
  assert.equal(row(factItems(state, 'goodPerformance', commands), 'wire').disabled, undefined);
});

test('A read wire lists the fact first, a result wire the rule first', () => {
  const read = edgeItems(state, { kind: 'read', rule: 'TenureAward', fact: 'tenureMonths' }, commands);
  assert.deepEqual(read.slice(0, 2).map(item => item.kind === 'item' && [item.label, item.icon]), [['Select tenureMonths', 'log-in'], ['Select TenureAward', 'square-function']]);
  const result = edgeItems(state, { kind: 'produce', rule: 'TenureAward', fact: 'tenureAwardCents' }, commands);
  assert.deepEqual(result.slice(0, 2).map(item => item.kind === 'item' && item.label), ['Select TenureAward', 'Select tenureAwardCents']);
});

test('Each row calls its command once with the right arguments', () => {
  const point = { x: 120, y: 80 };
  const edge = { kind: 'read', rule: 'TenureAward', fact: 'tenureMonths' } as const;
  const cases: [(commands: CanvasCommands) => MenuItem[], string, unknown[]][] = [
    [c => canvasItems(state, c, point), 'new-rule', ['newNode', 'rule', point]],
    [c => canvasItems(state, c), 'new-input', ['newNode', 'input', undefined]],
    [c => canvasItems(state, c), 'organize', ['organize']],
    [c => canvasItems(state, c), 'fit', ['fit']],
    [c => ruleItems(state, 'TenureAward', c), 'edit', ['edit', { rule: 'TenureAward' }]],
    [c => ruleItems(state, 'TenureAward', c), 'add-read', ['addRead', 'TenureAward']],
    [c => ruleItems(state, 'TenureAward', c), 'add-result', ['addResult', 'TenureAward']],
    [c => ruleItems(state, 'TenureAward', c), 'rename', ['rename', 'rule:TenureAward']],
    [c => ruleItems(state, 'TenureAward', c), 'copy-name', ['copy', 'TenureAward']],
    [c => ruleItems(state, 'TenureAward', c), 'delete', ['remove', 'rule:TenureAward']],
    [c => factItems(state, 'goodPerformance', c), 'edit', ['edit', { fact: 'goodPerformance' }]],
    [c => factItems(state, 'goodPerformance', c), 'wire', ['hold', 'goodPerformance']],
    [c => factItems(state, 'goodPerformance', c), 'request-output', ['setRequested', 'goodPerformance', true]],
    [c => factItems(state, 'finalBonusCents', c), 'request-output', ['setRequested', 'finalBonusCents', false]],
    [c => factItems(state, 'goodPerformance', c), 'rename', ['rename', 'fact:goodPerformance']],
    [c => factItems(state, 'goodPerformance', c), 'copy-name', ['copy', 'goodPerformance']],
    [c => factItems(state, 'goodPerformance', c), 'remove', ['remove', 'fact:goodPerformance']],
    [c => edgeItems(state, edge, c), 'select-fact', ['select', { fact: 'tenureMonths' }]],
    [c => edgeItems(state, edge, c), 'select-rule', ['select', { rule: 'TenureAward' }]],
    [c => edgeItems(state, edge, c), 'remove', ['removeEdge', edge]],
  ];
  for (const [build, id, expected] of cases) {
    const { commands, calls } = recorder();
    row(build(commands), id).run();
    assert.deepEqual(calls, [expected], id);
  }
});

test('A target the graph does not have has no rows', () => {
  assert.deepEqual(ruleItems(state, 'Nope', commands), []);
  assert.deepEqual(factItems(state, 'nope', commands), []);
});
