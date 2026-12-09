import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveGraph } from '../derive';
import { fixtures } from '../fixtures.check';
import { newResultProblem, newRuleProblem, placeholderOp } from './forms';

const graph = deriveGraph(fixtures.model);

test('a new rule needs a free exported name whose bool result nobody produces', () => {
  assert.equal(newRuleProblem('LoyaltyTopUp', graph), undefined);
  assert.equal(newRuleProblem('CappedBonus', graph), 'A rule named CappedBonus already exists.');
  assert.equal(newRuleProblem('loyalty', graph), 'A rule name starts with a capital letter.');
  // The result would be cappedBonusCents, which CappedBonus already produces.
  assert.equal(newRuleProblem('CappedBonusCents', graph), 'CappedBonus already produces cappedBonusCents.');
  assert.equal(newRuleProblem('SalaryCents', graph), 'salaryCents is an input.');
  assert.equal(newRuleProblem('Flag', graph, { name: 'flag', type: 'bool' }), 'It would read and produce flag.');
});

test('a new result may give a dangling read its producer, but not take an input or a produced fact', () => {
  assert.equal(newResultProblem('loyaltyTopUpCents', graph), undefined);
  assert.equal(newResultProblem('salaryCents', graph), 'salaryCents is an input.');
  assert.equal(newResultProblem('cappedBonusCents', graph), 'CappedBonus already produces cappedBonusCents.');
  assert.match(newResultProblem('range', graph)!, /keyword/);
});

test('each placeholder creates its operation and names the node it makes', () => {
  assert.deepEqual(placeholderOp('rule', graph, 'LoyaltyTopUp', '', {}), {
    op: { op: 'add_rule', name: 'LoyaltyTopUp', reads: [], produces: [{ name: 'loyaltyTopUp', type: 'bool' }] }, key: 'rule:LoyaltyTopUp',
  });
  assert.deepEqual(placeholderOp('input', graph, 'region', 'string', {}), { op: { op: 'add_input', fact: 'region', type: 'string' }, key: 'fact:region' });
  assert.deepEqual(placeholderOp('result', graph, 'capped', 'bool', { rule: 'CappedBonus' }), {
    op: { op: 'add_produce', rule: 'CappedBonus', fact: 'capped', type: 'bool' }, key: 'fact:capped',
  });
});
