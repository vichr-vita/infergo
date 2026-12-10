import assert from 'node:assert/strict';
import test from 'node:test';
import { addRuleOp, clusterForNode, compactableFacts, compactOwnerOf, deleteNote, deriveGraph, edgeKey, factKey, factKind, fileClusterMembers, fileScope, hubDegree, hubFoldThreshold, isFoldableHub, lineageOf, nodeKeys, renamedFact, ruleKey, verdict, verdictMessage, verdicts, wirePath } from './derive';
import { fixtures } from './fixtures.check';
import { largeModel } from './mock';
import type { Model } from './protocol';

const graph = deriveGraph(fixtures.model);

test('derives rules, facts, and wires from the bonus model', () => {
  assert.equal(graph.rules.size, 26);
  assert.equal([...graph.facts.values()].filter(fact => fact.input).length, 14);
  assert.equal([...graph.facts.values()].filter(fact => fact.requested).length, 5);
  assert.deepEqual(graph.producers.get('cappedBonusCents'), ['CappedBonus']);
  assert.deepEqual(graph.readers.get('cappedBonusCents'), ['FinanceRequired', 'FinalBonus', 'ReviewRequired']);
  assert.ok(graph.wires.some(wire => wire.from === 'CappedBonus' && wire.to === 'FinalBonus' && wire.fact === 'cappedBonusCents'));
  // Inputs make no wires: every wire starts at a rule.
  assert.ok(graph.wires.every(wire => graph.rules.has(wire.from)));
});

test('orders every rule after the rules it reads from', () => {
  const position = new Map(graph.order.map((id, index) => [id, index]));
  assert.equal(graph.order.length, 26);
  for (const wire of graph.wires) assert.ok(position.get(wire.from)! < position.get(wire.to)!, `${wire.from} before ${wire.to}`);
});

test('gives each verdict reason for the cases in the mockups', () => {
  assert.deepEqual(verdict(graph, 'financeRequired', 'ReviewRequired'), { ok: true });
  assert.deepEqual(verdict(graph, 'cappedBonusCents', 'ReviewRequired'), { ok: false, reason: 'reads' });
  assert.deepEqual(verdict(graph, 'finalBonusCents', 'FinalBonus'), { ok: false, reason: 'produces' });
  const cycle = verdict(graph, 'approvalsSatisfied', 'CappedBonus');
  assert.ok(!cycle.ok && cycle.reason === 'cycle');
  assert.deepEqual(cycle.path, ['CappedBonus', 'FinanceRequired', 'ApprovalsSatisfied']);
  assert.deepEqual(cycle.wires.map(wire => wire.fact), ['cappedBonusCents', 'financeRequired']);
  assert.equal(verdictMessage(cycle, 'approvalsSatisfied', 'CappedBonus'), 'It would create a cycle through FinanceRequired and ApprovalsSatisfied');
});

test('refuses every target for an unsupported rule', () => {
  const model: Model = structuredClone(fixtures.model);
  model.rules[0]!.unsupported = 'every result needs a name';
  const result = verdict(deriveGraph(model), 'salaryCents', model.rules[0]!.id);
  assert.deepEqual(result, { ok: false, reason: 'unsupported' });
  assert.equal(verdictMessage(result, 'salaryCents', model.rules[0]!.id, deriveGraph(model)), 'every result needs a name');
});

test('an input can go anywhere it is not already read', () => {
  const all = verdicts(graph, 'salaryCents');
  assert.equal(all.size, 26);
  const refused = [...all].filter(([, result]) => !result.ok).map(([id]) => id);
  assert.deepEqual(refused, graph.readers.get('salaryCents'));
});

test('a cyclic model still derives, with each rule on the cycle its own ancestor', () => {
  const model: Model = structuredClone(fixtures.model);
  model.rules.find(rule => rule.id === 'CappedBonus')!.reads.push({ name: 'finalBonusCents', type: 'uint64' });
  const cyclic = deriveGraph(model);
  assert.equal(cyclic.order.length, 26);
  assert.ok(cyclic.ancestors.get('CappedBonus')!.has('CappedBonus'));
  assert.ok(cyclic.ancestors.get('FinalBonus')!.has('FinalBonus'));
  assert.ok(!cyclic.ancestors.get('TenureAward')!.has('TenureAward'));
  assert.deepEqual(wirePath(cyclic, 'CappedBonus', 'FinalBonus')?.map(wire => wire.to), ['FinalBonus']);
});

test('a new rule from a dropped fact goes after its producer', () => {
  const read = { name: 'cappedBonusCents', type: 'uint64' };
  assert.deepEqual(addRuleOp(graph, 'LoyaltyTopUp', [{ name: 'loyaltyTopUpCents', type: 'uint64' }], read), {
    op: 'add_rule', name: 'LoyaltyTopUp', reads: [read], produces: [{ name: 'loyaltyTopUpCents', type: 'uint64' }], after: 'CappedBonus',
  });
});

test('derives the canvas edges: a read per parameter and a produce per named result', () => {
  const capped = graph.edges.filter(edge => edge.rule === 'CappedBonus');
  assert.deepEqual(capped.map(edgeKey), [
    'read:eligibleBonusCents>CappedBonus', 'read:employeeBudgetCents>CappedBonus', 'produce:CappedBonus>cappedBonusCents',
  ]);
  assert.equal(nodeKeys(graph).length, 66);
  assert.equal(factKind(graph.facts.get('salaryCents')!), 'input');
  assert.equal(factKind(graph.facts.get('cappedBonusCents')!), 'derived');
  assert.equal(factKind(graph.facts.get('finalBonusCents')!), 'output');
});

test('renamedFact follows one fact that left to the one that arrived', () => {
  const renamed: Model = JSON.parse(JSON.stringify(fixtures.model).replaceAll('"cappedBonusCents"', '"limitedBonusCents"'));
  const after = deriveGraph(renamed);
  assert.equal(renamedFact(graph, after, 'cappedBonusCents'), 'limitedBonusCents');
  assert.equal(renamedFact(graph, after, 'salaryCents'), 'salaryCents');
  assert.equal(renamedFact(graph, after, 'nothing'), undefined);
  // A removed fact with nothing arriving is not a rename.
  const extra: Model = structuredClone(fixtures.model);
  extra.rules[0]!.produces.push({ name: 'extraCents', type: 'uint64' });
  assert.equal(renamedFact(deriveGraph(extra), graph, 'extraCents'), undefined);
});

test('deleteNote names what a delete takes beyond the node, and nothing when it takes nothing else', () => {
  assert.equal(deleteNote(graph, { rule: 'CappedBonus' }), '3 rules read its result.');
  assert.equal(deleteNote(graph, { rule: 'FinalBonus' }), '2 rules read its result. finalBonusCents is requested.');
  assert.equal(deleteNote(graph, { input: 'active' }), 'EmploymentEligible reads it.');
  assert.equal(deleteNote(graph, { result: { rule: 'FinanceRequired', fact: 'financeRequired' } }), 'ApprovalsSatisfied reads it.');
  const inputs = { ...fixtures.model.inputs, fields: [...fixtures.model.inputs.fields, { field: 'BonusCode', fact: 'bonusCode', type: 'string', line: 99 }] };
  assert.equal(deleteNote(deriveGraph({ ...fixtures.model, inputs }), { input: 'bonusCode' }), undefined);
  // A second producer keeps the fact produced, so removing one is safe.
  const twice = deriveGraph({ ...fixtures.model, rules: fixtures.model.rules.map(rule => rule.id === 'FinanceRequired' ? rule : rule.id === 'ReviewRequired'
    ? { ...rule, produces: [...rule.produces, { name: 'financeRequired', type: 'bool' }] } : rule) });
  assert.equal(deleteNote(twice, { result: { rule: 'FinanceRequired', fact: 'financeRequired' } }), undefined);
});

test('derives transitive descendants alongside ancestors, cycle-safely', () => {
  assert.ok(graph.descendants.get('TenureAward')!.has('ProposedBonus'));
  assert.ok(graph.descendants.get('TenureAward')!.has('FinalBonus'));
  assert.ok(graph.descendants.get('TenureAward')!.has('TotalCompensation'));
  assert.ok(!graph.descendants.get('TenureAward')!.has('TenureAward'));
  assert.ok(!graph.descendants.get('FinalBonus')!.has('TenureAward'));

  const model: Model = structuredClone(fixtures.model);
  model.rules.find(rule => rule.id === 'CappedBonus')!.reads.push({ name: 'finalBonusCents', type: 'uint64' });
  const cyclic = deriveGraph(model);
  assert.ok(cyclic.descendants.get('CappedBonus')!.has('CappedBonus'));
  assert.ok(cyclic.descendants.get('FinalBonus')!.has('FinalBonus'));
  assert.ok(!cyclic.descendants.get('TenureAward')!.has('TenureAward'));
});

test('lineageOf computes direct and transitive upstream + downstream causal paths for rule, fact, and edge', () => {
  assert.equal(lineageOf(graph, {}).lineageNodes.size, 0);

  // Rule selection: TenureAward sits upstream of ProposedBonus -> ... -> FinalBonus, and reads tenureMonths.
  const ruleLin = lineageOf(graph, { rule: 'TenureAward' });
  assert.ok(ruleLin.directNodes.has(ruleKey('TenureAward')));
  assert.ok(ruleLin.directNodes.has(factKey('tenureMonths')));
  assert.ok(ruleLin.directNodes.has(factKey('tenureAwardCents')));
  assert.ok(ruleLin.directEdges.has('read:tenureMonths>TenureAward'));
  assert.ok(ruleLin.directEdges.has('produce:TenureAward>tenureAwardCents'));
  // Transitive downstream reaches FinalBonus and finalBonusCents, without pulling in unrelated sibling inputs like disciplinaryHold.
  assert.ok(ruleLin.lineageNodes.has(ruleKey('FinalBonus')));
  assert.ok(ruleLin.lineageNodes.has(factKey('finalBonusCents')));
  assert.ok(ruleLin.lineageEdges.has('produce:FinalBonus>finalBonusCents'));
  assert.ok(!ruleLin.lineageNodes.has(factKey('disciplinaryHold')));
  assert.ok(!ruleLin.lineageNodes.has(ruleKey('ConductClear')));

  // Fact selection: cappedBonusCents has upstream CappedBonus and downstream FinalBonus, FinanceRequired, ReviewRequired.
  const factLin = lineageOf(graph, { fact: 'cappedBonusCents' });
  assert.ok(factLin.directNodes.has(factKey('cappedBonusCents')));
  assert.ok(factLin.directNodes.has(ruleKey('CappedBonus')));
  assert.ok(factLin.directNodes.has(ruleKey('FinalBonus')));
  assert.ok(factLin.directEdges.has('produce:CappedBonus>cappedBonusCents'));
  assert.ok(factLin.directEdges.has('read:cappedBonusCents>FinalBonus'));
  assert.ok(factLin.lineageNodes.has(factKey('tenureMonths')));
  assert.ok(factLin.lineageNodes.has(factKey('finalBonusCents')));

  // Edge selection: read:cappedBonusCents>FinalBonus traces upstream of cappedBonusCents and downstream of FinalBonus.
  const edge = { kind: 'read' as const, rule: 'FinalBonus', fact: 'cappedBonusCents' };
  const edgeLin = lineageOf(graph, { edge });
  assert.deepEqual([...edgeLin.directEdges], ['read:cappedBonusCents>FinalBonus']);
  assert.ok(edgeLin.lineageNodes.has(ruleKey('CappedBonus')));
  assert.ok(edgeLin.lineageNodes.has(factKey('finalBonusCents')));
  assert.ok(edgeLin.lineageNodes.has(ruleKey('TotalCompensation')));
  assert.ok(!edgeLin.lineageNodes.has(ruleKey('ReviewRequired')));

  // Cycle safety on lineageOf.
  const model: Model = structuredClone(fixtures.model);
  model.rules.find(rule => rule.id === 'CappedBonus')!.reads.push({ name: 'finalBonusCents', type: 'uint64' });
  const cyclicLin = lineageOf(deriveGraph(model), { rule: 'CappedBonus' });
  assert.ok(cyclicLin.lineageNodes.has(ruleKey('FinalBonus')));
  assert.ok(cyclicLin.lineageEdges.has('read:finalBonusCents>CappedBonus'));
});

test('fileScope matches rules + produced facts for rule files, contract facts for ruleless files, and 1-hop boundary', () => {
  // Ruleless contract file facts.go: matches inputs and requested outputs, with their direct rules as boundary.
  const factsOnly = fileScope(fixtures.model, graph, new Set(['facts.go']));
  assert.ok(factsOnly.primaryNodes.has(factKey('salaryCents')));
  assert.ok(factsOnly.primaryNodes.has(factKey('finalBonusCents')));
  assert.ok(!factsOnly.primaryNodes.has(factKey('cappedBonusCents')));
  assert.ok(!factsOnly.primaryNodes.has(ruleKey('FinalBonus')));
  assert.ok(factsOnly.boundaryNodes.has(ruleKey('FinalBonus')));
  assert.ok(factsOnly.boundaryEdges.has('produce:FinalBonus>finalBonusCents'));

  // Rule file bonus.go: matches all rules in bonus.go and their produced facts, with inputs as boundary.
  const bonusOnly = fileScope(fixtures.model, graph, new Set(['bonus.go']));
  assert.ok(bonusOnly.primaryNodes.has(ruleKey('FinalBonus')));
  assert.ok(bonusOnly.primaryNodes.has(factKey('finalBonusCents')));
  assert.ok(!bonusOnly.primaryNodes.has(factKey('salaryCents')));
  assert.ok(bonusOnly.boundaryNodes.has(factKey('salaryCents')));
});

test('hubDegree and isFoldableHub identify high-fan-out facts and high-fan-in rules at hubFoldThreshold', () => {
  assert.equal(hubFoldThreshold, 6);
  // Bonus ruleset has no node at or above threshold 6.
  assert.equal(hubDegree(graph, factKey('cappedBonusCents')), 3);
  assert.equal(hubDegree(graph, ruleKey('IsBonusEligible')), 4);
  assert.equal(hubDegree(graph, 'unknown:foo'), 0);
  assert.equal(isFoldableHub(graph, factKey('cappedBonusCents')), false);
  assert.equal(isFoldableHub(graph, ruleKey('IsBonusEligible')), false);

  // largeModel has 3 broadcast fact hubs and 3 aggregator rule hubs at >= 6, plus a 5-read rule just below.
  const large = deriveGraph(largeModel());
  assert.ok(hubDegree(large, factKey('productTier')) >= 6);
  assert.ok(hubDegree(large, factKey('applicantRegion')) >= 6);
  assert.equal(hubDegree(large, factKey('referenceRateBps')), 6);
  assert.equal(isFoldableHub(large, factKey('productTier')), true);
  assert.equal(isFoldableHub(large, factKey('applicantRegion')), true);
  assert.equal(isFoldableHub(large, factKey('referenceRateBps')), true);
  assert.equal(isFoldableHub(large, factKey('grossIncomeCents')), false);

  assert.equal(hubDegree(large, ruleKey('RiskAssessment')), 6);
  assert.equal(hubDegree(large, ruleKey('OfferTerms')), 6);
  assert.equal(hubDegree(large, ruleKey('FinalDecision')), 6);
  assert.equal(hubDegree(large, ruleKey('DecisionAudit')), 5);
  assert.equal(isFoldableHub(large, ruleKey('RiskAssessment')), true);
  assert.equal(isFoldableHub(large, ruleKey('OfferTerms')), true);
  assert.equal(isFoldableHub(large, ruleKey('FinalDecision')), true);
  assert.equal(isFoldableHub(large, ruleKey('DecisionAudit')), false);
});

test('compactableFacts and compactOwnerOf identify 1:1 derived facts while excluding inputs, requested outputs, and multi-producer facts', () => {
  const compact = compactableFacts(graph);
  // Bonus ruleset has 21 non-requested derived facts, 14 inputs, and 5 requested outputs.
  assert.equal(compact.ownerOf.size, 21);
  assert.equal(compactOwnerOf(graph, 'cappedBonusCents'), 'CappedBonus');
  assert.deepEqual(compact.byRule.get('CappedBonus'), ['cappedBonusCents']);
  // Inputs and requested outputs are never compactable.
  assert.equal(compactOwnerOf(graph, 'salaryCents'), undefined);
  assert.equal(compactOwnerOf(graph, 'finalBonusCents'), undefined);
  assert.equal(compact.byRule.has('FinalBonus'), false);

  // Multi-producer fact is not 1:1 compactable.
  const multiProducer: Model = structuredClone(fixtures.model);
  multiProducer.rules.find(rule => rule.id === 'ReviewRequired')!.produces.push({ name: 'cappedBonusCents', type: 'uint64' });
  const multiGraph = deriveGraph(multiProducer);
  assert.equal(compactOwnerOf(multiGraph, 'cappedBonusCents'), undefined);
  assert.equal(compactableFacts(multiGraph).ownerOf.has('cappedBonusCents'), false);
});

test('fileClusterMembers and clusterForNode group file rules and exclusive derived facts while keeping shared inputs outside', () => {
  const large = deriveGraph(largeModel());
  const eligMembers = fileClusterMembers(large, 'eligibility.go');
  assert.ok(eligMembers.has(ruleKey('AgeEligible')));
  assert.ok(eligMembers.has(factKey('ageEligible')));
  // Shared inputs stay outside clusters so they remain visible on the left.
  assert.equal(eligMembers.has(factKey('applicantRegion')), false);
  assert.equal(eligMembers.has(factKey('productTier')), false);
  // Rules from other files stay outside.
  assert.equal(eligMembers.has(ruleKey('TotalGrossIncome')), false);

  // Non-rule file (facts.go) has no cluster members.
  assert.equal(fileClusterMembers(large, 'facts.go').size, 0);

  // clusterForNode maps collapsed members back to their file path and ignores uncollapsed files and inputs.
  const collapsed = new Set(['eligibility.go']);
  assert.equal(clusterForNode(large, ruleKey('AgeEligible'), collapsed), 'eligibility.go');
  assert.equal(clusterForNode(large, factKey('ageEligible'), collapsed), 'eligibility.go');
  assert.equal(clusterForNode(large, factKey('applicantRegion'), collapsed), undefined);
  assert.equal(clusterForNode(large, ruleKey('TotalGrossIncome'), collapsed), undefined);

  // A fact produced by rules in two different files stays outside either cluster.
  const split: Model = structuredClone(largeModel());
  split.rules.find(rule => rule.id === 'TotalGrossIncome')!.produces.push({ name: 'ageEligible', type: 'bool' });
  const splitGraph = deriveGraph(split);
  assert.equal(fileClusterMembers(splitGraph, 'eligibility.go').has(factKey('ageEligible')), false);
  assert.equal(clusterForNode(splitGraph, factKey('ageEligible'), collapsed), undefined);
});
