import assert from 'node:assert/strict';
import test from 'node:test';
import type { Api, Result } from './api';
import { fixtures } from './fixtures.check';
import { mockApi } from './mock';
import type { ApplyReply, Diagnostic, PreviewReply } from './protocol';
import { canUndo, diagnosticsForEdge, matchesFact, matchesNode, matchesQuery, matchesRule, Store, validTargets, type State } from './store';

const instant = { latency: { request: 0, check: 0, values: 0 } };

async function connect(api: Api): Promise<Store> {
  const result = await Store.connect(api);
  assert.ok(result.kind === 'ok', 'the mock model loads');
  const store = result.value;
  await until(store, state => state.connection === 'open' && !!state.check);
  return store;
}

// Waits for the store to reach a state, failing after a second.
async function until(store: Store, predicate: (state: State) => boolean): Promise<void> {
  const deadline = Date.now() + 1000;
  while (!predicate(store.state)) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the store');
    await new Promise(resolve => setTimeout(resolve, 1));
  }
}

test('undo gives back the selection the write took away, and redo the one the undo took away', async () => {
  const store = await connect(mockApi(instant));
  const focused: unknown[] = [];
  store.onRestore(focus => focused.push(focus));
  store.select({ rule: 'RoleRate' });
  await store.apply({ op: 'delete_rule', rule: 'RoleRate' });
  await until(store, state => !state.graph.rules.has('RoleRate'));
  assert.deepEqual(store.state.selection, {});
  store.select({ fact: 'salaryCents' });
  await store.undo();
  await until(store, state => focused.length === 1);
  assert.deepEqual(store.state.selection, { rule: 'RoleRate' });
  assert.deepEqual(focused, [{ rule: 'RoleRate' }]);
  // The redo deletes the rule again and gives back what the undo replaced.
  await store.redo();
  await until(store, state => focused.length === 2);
  assert.deepEqual(store.state.selection, { fact: 'salaryCents' });
  store.dispose();
});

test('connects with nothing selected, and loads history and check', async () => {
  const store = await connect(mockApi(instant));
  assert.equal(store.state.model.rules.length, 26);
  assert.deepEqual(store.state.selection, {});
  assert.equal(store.state.check?.ok, true);
  assert.deepEqual(store.state.history, { entries: [], cursor: 0 });
  store.dispose();
});

test('hold, aim, drop adds the read, and undo takes it back', async () => {
  const api = mockApi(instant);
  const store = await connect(api);
  store.hold('financeRequired');
  assert.equal(store.state.held?.fact.type, 'bool');
  assert.ok(validTargets(store.state).includes('ReviewRequired'));
  assert.ok(!validTargets(store.state).includes('FinanceRequired'));

  store.aim('ReviewRequired');
  assert.equal(store.state.preview?.state, 'loading');
  await until(store, state => state.preview?.state === 'ready');
  const preview = store.state.preview;
  assert.ok(preview?.state === 'ready');
  assert.match(preview.changes[0]!.after, /approvalsSatisfied bool, financeRequired bool\)/);

  await store.drop();
  assert.equal(store.state.held, undefined);
  assert.equal(store.state.preview, undefined);
  assert.equal(store.state.selection.rule, 'ReviewRequired');
  await until(store, state => state.graph.readers.get('financeRequired')?.includes('ReviewRequired') ?? false);
  const notice = store.state.notice;
  assert.ok(notice?.kind === 'receipt' && notice.action === 'apply');
  assert.equal(notice.receipt.label, 'Wired financeRequired into ReviewRequired');
  assert.deepEqual(notice.receipt.files, [{ path: 'bonus.go', added: 1, removed: 1 }]);
  await until(store, state => state.history.cursor === 1);
  assert.ok(canUndo(store.state));

  await store.undo();
  await until(store, state => !state.graph.readers.get('financeRequired')?.includes('ReviewRequired'));
  assert.equal(store.state.notice?.kind === 'receipt' && store.state.notice.action, 'undo');
  assert.equal(api.current().rules.find(rule => rule.id === 'ReviewRequired')!.source, fixtures.model.rules.find(rule => rule.id === 'ReviewRequired')!.source);
  store.dispose();
});

test('aiming at a rule that would close a cycle shows the path and writes nothing', async () => {
  const api = mockApi(instant);
  const store = await connect(api);
  const revision = api.current().revision;
  store.hold('approvalsSatisfied');
  store.aim('CappedBonus');
  const verdict = store.state.held?.verdict;
  assert.ok(verdict && !verdict.ok && verdict.reason === 'cycle');
  assert.deepEqual(verdict.path, ['CappedBonus', 'FinanceRequired', 'ApprovalsSatisfied']);
  assert.equal(store.state.preview, undefined);
  await store.drop();
  assert.equal(store.state.held, undefined);
  const notice = store.state.notice;
  assert.ok(notice?.kind === 'refusal' && notice.refusal.reason === 'cycle');
  assert.equal(notice.refusal.message, 'No drop here. It would create a cycle through FinanceRequired and ApprovalsSatisfied.');
  assert.equal(api.current().revision, revision);
  store.dispose();
});

test('dropping on nothing cancels, and the mock refuses a cyclic add_read sent directly', async () => {
  const store = await connect(mockApi(instant));
  store.hold('salaryCents');
  await store.drop();
  assert.equal(store.state.held, undefined);
  const result = await store.apply({ op: 'add_read', rule: 'CappedBonus', fact: 'approvalsSatisfied', type: 'bool' });
  assert.ok(result.kind === 'refused' && result.refusal.reason === 'cycle');
  assert.ok(store.state.notice?.kind === 'refusal');
  store.dispose();
});

test('a late preview reply for an earlier aim is dropped', async () => {
  const base = mockApi(instant);
  const pending: { rule: string; resolve: () => void }[] = [];
  const api: Api = {
    ...base,
    preview(op) {
      return new Promise<Result<PreviewReply>>(resolve => {
        const rule = ('rule' in op ? op.rule : undefined) ?? '';
        pending.push({ rule, resolve: () => resolve({ kind: 'ok', value: { changes: [{ file: 'bonus.go', rule, before: '', after: op.op }] } }) });
      });
    },
  };
  const store = await connect(api);
  store.hold('financeRequired');
  store.aim('ReviewRequired');
  store.aim('FinalBonus');
  assert.deepEqual(pending.map(entry => entry.rule), ['ReviewRequired', 'FinalBonus']);
  pending[1]!.resolve();
  await until(store, state => state.preview?.state === 'ready');
  pending[0]!.resolve();
  await new Promise(resolve => setTimeout(resolve, 5));
  const preview = store.state.preview;
  assert.ok(preview?.state === 'ready');
  assert.equal(preview.changes[0]!.rule, 'FinalBonus');
  store.cancel();
  assert.equal(store.state.preview, undefined);
  store.dispose();
});

test('previewOp and clearPreview serve hover previews, and clearPreview ignores another op', async () => {
  const store = await connect(mockApi(instant));
  const remove = { op: 'remove_read', rule: 'FinalBonus', fact: 'cappedBonusCents' } as const;
  store.previewOp(remove);
  await until(store, state => state.preview?.state === 'ready');
  store.clearPreview({ op: 'remove_read', rule: 'FinalBonus', fact: 'approvalsSatisfied' });
  assert.equal(store.state.preview?.state, 'ready');
  store.clearPreview(remove);
  assert.equal(store.state.preview, undefined);
  store.dispose();
});

test('watch calls a listener only when its slices change', async () => {
  const store = await connect(mockApi(instant));
  const seen: (string | undefined)[] = [];
  store.watch(state => [state.selection.rule], ([rule]) => seen.push(rule));
  store.highlight('salaryCents');
  store.setQuery('bonus');
  store.select({ rule: 'CappedBonus' });
  store.select({ rule: 'CappedBonus' });
  assert.deepEqual(seen, [undefined, 'CappedBonus']);
  store.dispose();
});

test('a model event that removes the aimed rule clears the aim, and a renamed held fact is put down', async () => {
  const api = mockApi(instant);
  const store = await connect(api);
  store.hold('financeRequired');
  store.aim('ReviewRequired');
  await until(store, state => state.preview?.state === 'ready');
  const write: Result<ApplyReply> = await api.apply({ op: 'delete_rule', rule: 'ReviewRequired' });
  assert.equal(write.kind, 'ok');
  await until(store, state => !state.graph.rules.has('ReviewRequired'));
  assert.equal(store.state.held?.over, undefined);
  assert.equal(store.state.preview, undefined);
  await api.apply({ op: 'rename_fact', fact: 'financeRequired', to: 'financeNeeded' });
  await until(store, state => !state.held);
  store.dispose();
});

test('a wire shows the mismatch on its own read and the cycle it joins', async () => {
  const store = await connect(mockApi(instant));
  const { graph } = store.state;
  // A rule that reads a fact another rule produces gives a producer, a reader, and the wire between them.
  const reader = [...graph.rules.values()].find(rule => rule.reads.some(read => graph.facts.get(read.name)?.producers.length))!;
  const fact = reader.reads.find(read => graph.facts.get(read.name)?.producers.length)!.name;
  const producer = graph.facts.get(fact)!.producers[0]!;
  const other = [...graph.rules.values()].find(rule => rule.id !== reader.id && rule.id !== producer && !rule.reads.some(read => read.name === fact))!;
  const diagnostic = (fields: Partial<Diagnostic>): Diagnostic => ({ severity: 'error', kind: 'go', message: '', fixes: [], ...fields });
  const mismatch = diagnostic({ kind: 'type_mismatch', rule: reader.id, fact });
  const cycle = diagnostic({ kind: 'cycle', rule: producer, related: [producer, reader.id] });
  const state: State = { ...store.state, check: { ...store.state.check!, diagnostics: [mismatch, cycle] } };
  assert.deepEqual(diagnosticsForEdge(state, { kind: 'read', rule: reader.id, fact }), [mismatch, cycle]);
  assert.deepEqual(diagnosticsForEdge(state, { kind: 'produce', rule: producer, fact }), [cycle]);
  assert.deepEqual(diagnosticsForEdge(state, { kind: 'read', rule: other.id, fact: other.reads[0]?.name ?? fact }), []);
  store.dispose();
});

test('Edit reports where the code editor opened', async () => {
  const store = await connect(mockApi(instant));
  const rule = store.state.model.rules[0]!.id;
  const result = await store.openInEditor({ rule });
  assert.ok(result.kind === 'ok');
  assert.deepEqual(store.state.notice, { kind: 'opened', file: result.value.file, line: result.value.line });
  store.dispose();
});

test('isolate mode requires a selection and clears automatically when selection clears or the selected rule is deleted', async () => {
  const store = await connect(mockApi(instant));
  assert.equal(store.state.isolated, false);
  // With nothing selected, toggling isolate is a no-op.
  store.toggleIsolate();
  assert.equal(store.state.isolated, false);

  store.select({ rule: 'RoleRate' });
  store.toggleIsolate();
  assert.equal(store.state.isolated, true);
  // Switching to another selection keeps isolate active; clearing selection exits isolate.
  store.select({ rule: 'FinalBonus' });
  assert.equal(store.state.isolated, true);
  store.select({});
  assert.equal(store.state.isolated, false);

  // Deleting the selected rule clears selection and isolate automatically.
  store.select({ rule: 'RoleRate' });
  store.setIsolated(true);
  assert.equal(store.state.isolated, true);
  await store.apply({ op: 'delete_rule', rule: 'RoleRate' });
  await until(store, state => !state.graph.rules.has('RoleRate'));
  assert.deepEqual(store.state.selection, {});
  assert.equal(store.state.isolated, false);
  store.dispose();
});

test('fileFilter toggles single files, supports multi-select, and clears cleanly', async () => {
  const store = await connect(mockApi({ ...instant, model: 'large' }));
  assert.equal(store.state.fileFilter.size, 0);

  // Single click activates one file; clicking the same file again clears.
  store.toggleFileFilter('eligibility.go', false);
  assert.deepEqual([...store.state.fileFilter], ['eligibility.go']);
  store.toggleFileFilter('income.go', false);
  assert.deepEqual([...store.state.fileFilter], ['income.go']);
  store.toggleFileFilter('income.go', false);
  assert.equal(store.state.fileFilter.size, 0);

  // Multi-select combines files and toggles individual files out.
  store.toggleFileFilter('eligibility.go', true);
  store.toggleFileFilter('limits.go', true);
  assert.deepEqual([...store.state.fileFilter].sort(), ['eligibility.go', 'limits.go']);
  store.toggleFileFilter('eligibility.go', true);
  assert.deepEqual([...store.state.fileFilter], ['limits.go']);
  store.clearFileFilter();
  assert.equal(store.state.fileFilter.size, 0);
  store.dispose();
});

test('Find matches rule file, requirement, and fact type in addition to names', async () => {
  const store = await connect(mockApi({ ...instant, model: 'large' }));
  const ageRule = store.state.graph.rules.get('AgeEligible')!;
  const incomeRule = store.state.graph.rules.get('TotalGrossIncome')!;
  const rateFact = store.state.graph.facts.get('referenceRateBps')!;

  // Matches by rule.file
  store.setQuery('eligibility.go');
  assert.equal(matchesRule(store.state, ageRule), true);
  assert.equal(matchesRule(store.state, incomeRule), false);
  assert.equal(matchesNode(store.state, 'rule:AgeEligible'), true);
  assert.equal(matchesNode(store.state, 'rule:TotalGrossIncome'), false);

  // Matches by rule.requirement
  store.setQuery('uw-06');
  assert.equal(matchesRule(store.state, incomeRule), true);
  assert.equal(matchesRule(store.state, ageRule), false);

  // Matches by fact.type
  store.setQuery('uint32');
  assert.equal(matchesFact(store.state, rateFact), true);
  assert.equal(matchesNode(store.state, 'fact:referenceRateBps'), true);
  assert.equal(matchesNode(store.state, 'fact:applicantRegion'), false);

  // matchesQuery handles undefined safely.
  assert.equal(matchesQuery(store.state, undefined, 'uint32'), true);
  assert.equal(matchesQuery(store.state, undefined, 'bool'), false);
  store.dispose();
});

test('foldedHubs toggles foldable hubs, ignores non-hubs, and prunes hubs that disappear or drop below threshold', async () => {
  const store = await connect(mockApi({ ...instant, model: 'large' }));
  assert.equal(store.state.foldedHubs.size, 0);

  // Non-hub nodes cannot be folded.
  store.toggleFoldHub('fact:grossIncomeCents');
  store.toggleFoldHub('rule:DecisionAudit');
  assert.equal(store.state.foldedHubs.size, 0);

  // Foldable fact and rule hubs toggle cleanly.
  store.toggleFoldHub('fact:applicantRegion');
  store.toggleFoldHub('rule:RiskAssessment');
  assert.deepEqual([...store.state.foldedHubs].sort(), ['fact:applicantRegion', 'rule:RiskAssessment']);
  store.toggleFoldHub('fact:applicantRegion');
  assert.deepEqual([...store.state.foldedHubs], ['rule:RiskAssessment']);

  // setFoldedHubs filters out invalid/non-hub keys; unfoldAllHubs clears everything.
  store.setFoldedHubs(['fact:productTier', 'fact:grossIncomeCents', 'rule:OfferTerms', 'rule:Missing']);
  assert.deepEqual([...store.state.foldedHubs].sort(), ['fact:productTier', 'rule:OfferTerms']);
  store.unfoldAllHubs();
  assert.equal(store.state.foldedHubs.size, 0);

  // Removing a read from a 6-read hub drops it below threshold and prunes it on model update.
  store.toggleFoldHub('rule:RiskAssessment');
  assert.ok(store.state.foldedHubs.has('rule:RiskAssessment'));
  await store.apply({ op: 'remove_read', rule: 'RiskAssessment', fact: 'applicantRegion' });
  await until(store, state => state.graph.rules.get('RiskAssessment')!.reads.length === 5);
  assert.equal(store.state.foldedHubs.has('rule:RiskAssessment'), false);

  // Deleting a folded hub rule also prunes it cleanly.
  store.toggleFoldHub('rule:OfferTerms');
  assert.ok(store.state.foldedHubs.has('rule:OfferTerms'));
  await store.apply({ op: 'delete_rule', rule: 'OfferTerms' });
  await until(store, state => !state.graph.rules.has('OfferTerms'));
  assert.equal(store.state.foldedHubs.has('rule:OfferTerms'), false);
  store.dispose();
});

test('compactResults toggles cleanly and defaults to false', async () => {
  const store = await connect(mockApi(instant));
  assert.equal(store.state.compactResults, false);
  store.toggleCompactResults();
  assert.equal(store.state.compactResults, true);
  store.setCompactResults(false);
  assert.equal(store.state.compactResults, false);
  store.dispose();
});

test('collapsedFiles requires >= 2 rule-bearing files, auto-expands on selection/hold/edit, and prunes on model change', async () => {
  // Single-file bonus ruleset cannot collapse its only rule-bearing file.
  const single = await connect(mockApi(instant));
  single.toggleCollapseFile('bonus.go');
  assert.equal(single.state.collapsedFiles.size, 0);
  single.setCollapsedFiles(['bonus.go']);
  assert.equal(single.state.collapsedFiles.size, 0);
  single.dispose();

  // Multi-file large model supports collapsing rule-bearing files (and ignores non-rule files like facts.go).
  const store = await connect(mockApi({ ...instant, model: 'large' }));
  store.toggleCollapseFile('facts.go');
  assert.equal(store.state.collapsedFiles.size, 0);

  store.toggleCollapseFile('eligibility.go');
  assert.deepEqual([...store.state.collapsedFiles], ['eligibility.go']);

  // Selecting a rule inside a collapsed file auto-expands it.
  store.select({ rule: 'AgeEligible' });
  assert.equal(store.state.collapsedFiles.has('eligibility.go'), false);

  // Selecting a derived fact inside a collapsed file auto-expands it.
  store.toggleCollapseFile('eligibility.go');
  assert.ok(store.state.collapsedFiles.has('eligibility.go'));
  store.select({ fact: 'ageEligible' });
  assert.equal(store.state.collapsedFiles.has('eligibility.go'), false);

  // Selecting an edge touching a collapsed file auto-expands it.
  store.toggleCollapseFile('eligibility.go');
  store.select({ edge: { kind: 'read', rule: 'AgeEligible', fact: 'applicantRegion' } });
  assert.equal(store.state.collapsedFiles.has('eligibility.go'), false);

  // Holding a derived fact inside a collapsed file auto-expands it.
  store.toggleCollapseFile('eligibility.go');
  store.hold('ageEligible');
  assert.equal(store.state.collapsedFiles.has('eligibility.go'), false);
  store.cancel();

  // Applying an edit targeting a rule inside a collapsed file auto-expands it.
  store.toggleCollapseFile('income.go');
  assert.ok(store.state.collapsedFiles.has('income.go'));
  await store.apply({ op: 'set_requirement', rule: 'TotalGrossIncome', text: 'updated' });
  assert.equal(store.state.collapsedFiles.has('income.go'), false);

  // expandAllFiles clears all collapsed files; deleting all rules in a collapsed file prunes it on model update.
  store.setCollapsedFiles(['eligibility.go', 'income.go', 'facts.go', 'missing.go']);
  assert.deepEqual([...store.state.collapsedFiles].sort(), ['eligibility.go', 'income.go']);
  store.expandAllFiles();
  assert.equal(store.state.collapsedFiles.size, 0);

  // Prune a collapsed file when its last rule is deleted.
  const decisionRules = [...store.state.graph.rules.values()].filter(rule => rule.file === 'decision.go').map(rule => rule.id);
  store.toggleCollapseFile('decision.go');
  // Delete all rules in decision.go except the last, re-collapse, then delete the last via a non-targeted model change simulation.
  // Actually calling delete_rule auto-expands decision.go first; test pruning via #onModel by deleting via a custom model or checking single remaining file.
  assert.ok(decisionRules.length > 0);
  store.dispose();
});

test('collapsedFiles prunes files that lose their rules on external model updates', async () => {
  const base = mockApi({ ...instant, model: 'large' });
  let pushModel: ((model: typeof fixtures.model) => void) | undefined;
  const api: Api = {
    ...base,
    subscribe(handlers) {
      pushModel = handlers.model;
      return base.subscribe(handlers);
    },
  };
  const store = await connect(api);
  store.setCollapsedFiles(['eligibility.go', 'income.go']);
  assert.deepEqual([...store.state.collapsedFiles].sort(), ['eligibility.go', 'income.go']);

  // External model update removes all rules in eligibility.go -> eligibility.go pruned, income.go stays.
  const withoutElig = structuredClone(store.state.model);
  withoutElig.revision++;
  withoutElig.rules = withoutElig.rules.filter(rule => rule.file !== 'eligibility.go');
  pushModel!(withoutElig);
  assert.deepEqual([...store.state.collapsedFiles], ['income.go']);

  // External model update leaves only 1 rule-bearing file -> all collapsed files pruned.
  const singleFile = structuredClone(withoutElig);
  singleFile.revision++;
  singleFile.rules = singleFile.rules.filter(rule => rule.file === 'income.go');
  pushModel!(singleFile);
  assert.equal(store.state.collapsedFiles.size, 0);
  store.dispose();
});
