// Diagnostics: a deliberately broken file is written from outside, as an IDE
// would, and each problem must show on the node it is about, in the inspector,
// and in the problems popover, with a fix button where the editor can repair
// it. The evaluator on disk follows the compiler's verdict.
const { test, expect, node, ruleNode, factNode, wire, readWire, toast, inspect, settled, showNode } = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 60_000 });

const problems = page => page.locator('[data-action="problems"]');
const popover = page => page.locator('#problems-popover');
const evaluator = page => page.locator('#evaluator');
/**
 * The problem count of a rule: its errors, or its warnings when it has no
 * errors, in the badge on the card's top-left corner (`.node-count`). The
 * badge shows in the detail tier, from zoom 0.8 up, so the view zooms in on the
 * rule first.
 */
const count = async (page, key) => {
  await showNode(page, key, 0.85);
  return node(page, key).locator('.node-count');
};
const inspectorProblems = page => page.locator('#inspector .inspector-view:not([hidden]) .inspector-problem');

async function openProblems(page) {
  await problems(page).click();
  await expect(popover(page)).toBeVisible();
}

/** The ruleset with every use of a name inside one function replaced, so it type-checks but no longer matches the graph. */
const renameWithin = (source, rule, from, to) => source.replace(new RegExp(`func ${rule}\\([\\s\\S]*?\\n}\\n`), body => body.replaceAll(from, to));

test('a missing producer shows on the rule, the inspector, and the popover, and one fix button repairs it', async ({ app: page, editor }) => {
  const good = editor.read();
  editor.writeOutside('bonus.go', renameWithin(good, 'FinalBonus', 'cappedBonusCents', 'cappedBonusCent'));

  await expect(problems(page)).toHaveAttribute('data-errors', '1');
  await expect(problems(page)).toHaveAttribute('data-warnings', '0');
  await expect(ruleNode(page, 'FinalBonus')).toHaveClass(/has-error/);
  const finalBonus = await count(page, 'rule:FinalBonus');
  await expect(finalBonus).toBeVisible();
  await expect(finalBonus).toHaveText('1');
  await expect(finalBonus).toHaveClass(/badge-error/);
  // The misspelt read is a fact nobody produces.
  await expect(factNode(page, 'cappedBonusCent')).toHaveClass(/no-producer/);
  await expect(node(page, 'rule:ExceptionalPerformance')).not.toHaveClass(/has-error/);

  await inspect(page, 'rule:FinalBonus');
  await expect(inspectorProblems(page)).toHaveCount(1);
  await expect(inspectorProblems(page)).toContainText('did you mean "cappedBonusCents"?');
  await expect(inspectorProblems(page).locator('.fix')).toHaveText([
    'Rename to cappedBonusCents', 'Add input cappedBonusCent', 'Create a rule that produces cappedBonusCent',
  ]);

  await openProblems(page);
  await expect(popover(page).locator('.problem-row')).toHaveCount(1);
  await expect(popover(page).locator('.problem-row')).toContainText('did you mean "cappedBonusCents"?');
  await expect(popover(page).locator('.problem-row')).toContainText('FinalBonus');
  await popover(page).locator('.fix', { hasText: 'Rename to cappedBonusCents' }).click();

  await expect(toast(page)).toContainText('Renamed fact cappedBonusCent to cappedBonusCents in 1 rule');
  await expect(problems(page)).toHaveAttribute('data-errors', '0');
  await expect(ruleNode(page, 'FinalBonus')).not.toHaveClass(/has-error/);
  expect(editor.read()).toBe(good);
  editor.run('go', ['build', './...']);
});

test('a rule with a finding keeps its kind icon and shows the count on its corner, and one without shows none', async ({ app: page, editor }) => {
  editor.editOutside('bonus.go', 'return performanceScore >= 90', 'return "oops"');
  await expect(problems(page)).toHaveAttribute('data-errors', '1');

  const badge = await count(page, 'rule:ExceptionalPerformance');
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText('1');
  await expect(badge).toHaveClass(/badge-error/);
  // The count no longer replaces the icon: the tile keeps its function icon, and the badge sits on the card's top-left corner.
  const card = node(page, 'rule:ExceptionalPerformance');
  await expect(card.locator('.node-tile svg')).toBeVisible();
  await expect(card.locator('.node-tile.has-count')).toHaveCount(0);
  const [cardBox, badgeBox] = [await card.boundingBox(), await badge.boundingBox()];
  expect(Math.abs(badgeBox.x - cardBox.x)).toBeLessThan(12);
  expect(Math.abs(badgeBox.y - cardBox.y)).toBeLessThan(12);
  await expect(node(page, 'rule:GoodPerformance').locator('.node-count')).toBeHidden();
});

test('a type mismatch shows on the wire and the reader, and the inspector\'s fix button repairs it', async ({ app: page, editor }) => {
  const good = editor.read();
  editor.editOutside('bonus.go', 'func FinanceRequired(cappedBonusCents uint64)', 'func FinanceRequired(cappedBonusCents uint32)');

  await expect(problems(page)).toHaveAttribute('data-errors', '1');
  await expect(ruleNode(page, 'FinanceRequired')).toHaveClass(/has-error/);
  await expect(readWire(page, 'cappedBonusCents', 'FinanceRequired')).toHaveClass(/error/);

  await inspect(page, 'rule:FinanceRequired');
  await expect(inspectorProblems(page)).toContainText('has type uint64, expected uint32');
  await inspectorProblems(page).locator('.fix', { hasText: 'Use uint64 in FinanceRequired' }).click();
  await expect(problems(page)).toHaveAttribute('data-errors', '0');
  await expect(readWire(page, 'cappedBonusCents', 'FinanceRequired')).not.toHaveClass(/error/);
  expect(editor.read()).toBe(good);
  editor.run('go', ['build', './...']);
});

test('a cycle written by hand shows on every rule and wire on it, and a fix button removes one wire', async ({ app: page, editor }) => {
  const good = editor.read();
  editor.editOutside('bonus.go', 'func CappedBonus(eligibleBonusCents uint64, employeeBudgetCents uint64)', 'func CappedBonus(eligibleBonusCents uint64, employeeBudgetCents uint64, approvalsSatisfied bool)');

  await expect(problems(page)).toHaveAttribute('data-errors', '1');
  for (const rule of ['CappedBonus', 'FinanceRequired', 'ApprovalsSatisfied']) {
    await expect(ruleNode(page, rule)).toHaveClass(/has-error/);
    await expect(await count(page, `rule:${rule}`)).toHaveText('1');
  }
  await expect(ruleNode(page, 'FinalBonus')).not.toHaveClass(/has-error/);
  // Every wire around the loop turns red.
  for (const id of ['produce:CappedBonus>cappedBonusCents', 'read:cappedBonusCents>FinanceRequired', 'produce:FinanceRequired>financeRequired',
    'read:financeRequired>ApprovalsSatisfied', 'produce:ApprovalsSatisfied>approvalsSatisfied', 'read:approvalsSatisfied>CappedBonus']) {
    await expect(wire(page, id)).toHaveClass(/error/);
  }
  await expect(wire(page, 'read:salaryCents>TotalCompensation')).not.toHaveClass(/error/);

  await openProblems(page);
  await expect(popover(page)).toContainText('cycle');
  // The popover offers the three ways to cut the loop, one wire each; they are named for the read they remove.
  const fixes = popover(page).locator('.fix');
  await expect.poll(() => fixes.allTextContents().then(labels => labels.sort())).toEqual([
    'Remove approvalsSatisfied from CappedBonus', 'Remove cappedBonusCents from FinanceRequired', 'Remove financeRequired from ApprovalsSatisfied',
  ]);
  await fixes.filter({ hasText: 'Remove approvalsSatisfied from CappedBonus' }).click();
  await expect(problems(page)).toHaveAttribute('data-errors', '0');
  expect(editor.read()).toBe(good);
});

test('a Go type error shows on the rule with the compiler\'s message and no fix', async ({ app: page, editor }) => {
  editor.editOutside('bonus.go', 'return performanceScore >= 90', 'return "oops"');

  await expect(problems(page)).toHaveAttribute('data-errors', '1');
  await expect(ruleNode(page, 'ExceptionalPerformance')).toHaveClass(/has-error/);
  for (const other of ['GoodPerformance', 'PerformanceFactor']) await expect(ruleNode(page, other)).not.toHaveClass(/has-error/);
  await inspect(page, 'rule:ExceptionalPerformance');
  await expect(inspectorProblems(page)).toContainText('"oops"');
  await expect(inspectorProblems(page).locator('.fix')).toHaveCount(0);
  await openProblems(page);
  await expect(popover(page).locator('.problem-row')).toContainText('"oops"');
});

test('a rule no requested output needs is a warning, with fixes to request its result or delete it', async ({ app: page, editor }) => {
  const good = editor.read();
  editor.writeOutside('bonus.go', `${good}\n// Spare holds a fact nothing reads. BR-99.\nfunc Spare(active bool) (spare bool) {\n\treturn active\n}\n`);

  await expect(problems(page)).toHaveAttribute('data-warnings', '1');
  await expect(problems(page)).toHaveAttribute('data-errors', '0');
  await expect(ruleNode(page, 'Spare')).toHaveClass(/has-warning/);
  await expect(await count(page, 'rule:Spare')).toHaveClass(/badge-warning/);
  await openProblems(page);
  await expect(popover(page).locator('.fix')).toHaveText(['Request spare as an output', 'Delete Spare']);
  await popover(page).locator('.fix', { hasText: 'Delete Spare' }).click();
  await expect(ruleNode(page, 'Spare')).toHaveCount(0);
  await expect(problems(page)).toHaveAttribute('data-warnings', '0');
  expect(editor.read().trimEnd()).toBe(good.trimEnd());
});

test('the evaluator on disk is regenerated when the ruleset is valid', async ({ app: page, editor }) => {
  const before = editor.read('zz_infergo_gen.go');
  expect(before).toContain('finalBonusCents');
  await factNode(page, 'finalBonusCents').focus();
  await page.keyboard.press('F2');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('finalPayoutCents');
  await page.keyboard.press('Enter');

  await expect(toast(page)).toContainText('Renamed fact finalBonusCents to finalPayoutCents');
  await expect(evaluator(page)).toHaveAttribute('data-state', 'updated');
  const after = editor.read('zz_infergo_gen.go');
  expect(after).not.toBe(before);
  expect(after).toContain('finalPayoutCents');
  expect(after).not.toContain('finalBonusCents');
  editor.run('go', ['vet', './...']);
  editor.run('go', ['build', './...']);
});

test('the evaluator on disk is kept while the ruleset has an error, and is current again once it is fixed', async ({ app: page, editor }) => {
  const good = editor.read();
  const before = editor.read('zz_infergo_gen.go');

  // A Go type error.
  editor.editOutside('bonus.go', 'return performanceScore >= 90', 'return "oops"');
  await expect(evaluator(page)).toHaveAttribute('data-state', 'kept');
  expect(editor.read('zz_infergo_gen.go')).toBe(before);

  // A graph error that Go accepts: a missing producer.
  editor.writeOutside('bonus.go', renameWithin(good, 'FinalBonus', 'cappedBonusCents', 'cappedBonusCent'));
  await expect(problems(page)).toHaveAttribute('data-errors', '1');
  await expect(ruleNode(page, 'ExceptionalPerformance')).not.toHaveClass(/has-error/);
  await expect(evaluator(page)).toHaveAttribute('data-state', 'kept');
  expect(editor.read('zz_infergo_gen.go')).toBe(before);

  // Fixing the file brings the evaluator back in step. Nothing changed, so it stays byte for byte.
  editor.writeOutside('bonus.go', good);
  await expect(problems(page)).toHaveAttribute('data-errors', '0');
  await expect(evaluator(page)).toHaveAttribute('data-state', 'current');
  expect(editor.read('zz_infergo_gen.go')).toBe(before);
  await settled(page);
});
