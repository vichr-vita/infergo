// Wiring by pointer and by keyboard: pull a wire from a fact or a rule, and the
// Go file gains the parameter or the result. Every test checks the file on
// disk as well as the page.
const {
  test, expect, changedLines, commentLines, ruleNode, factNode, readWire, produceWire, toast, centre, emptySpot, toCanvas, positions,
  showNodes, pullFrom, wirePoint, nameField, typeField, settled, fit, tier,
} = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 60_000 });

const reviewBefore = 'func ReviewRequired(cappedBonusCents uint64, approvalsSatisfied bool) (reviewRequired *string) {';
const reviewAfter = 'func ReviewRequired(cappedBonusCents uint64, approvalsSatisfied bool, financeRequired bool) (reviewRequired *string) {';
const problems = page => page.locator('[data-action="problems"]');

test('pulling a fact\'s out port onto a rule adds the parameter, draws the wire, and offers Undo', async ({ app: page, editor }) => {
  const before = editor.read();
  await showNodes(page, ['fact:financeRequired', 'rule:ReviewRequired']);
  await expect(readWire(page, 'financeRequired', 'ReviewRequired')).toHaveCount(0);

  // While the wire is pulled over the rule nothing is written yet.
  await pullFrom(page, 'fact:financeRequired', await centre(ruleNode(page, 'ReviewRequired')));
  expect(editor.read()).toBe(before);
  await page.mouse.up();

  await expect(toast(page)).toContainText('Added read financeRequired bool to ReviewRequired');
  await expect(toast(page).locator('[data-action="toast-action"]')).toHaveText('Undo');
  const after = editor.read();
  expect(changedLines(before, after)).toEqual([{ line: editor.lineOf('func ReviewRequired('), before: reviewBefore, after: reviewAfter }]);
  expect(editor.gofmtList('bonus.go')).toBe('');
  expect(commentLines(after)).toEqual(commentLines(before));
  await expect(readWire(page, 'financeRequired', 'ReviewRequired')).toHaveCount(1);
  await expect(problems(page)).toHaveAttribute('data-errors', '0');
  await settled(page);
});

test('at Fit, in the overview, pulling a fact\'s out port onto a rule adds the parameter and the fact stays where it is', async ({ app: page, editor }) => {
  const before = editor.read();
  await fit(page);
  expect(await tier(page)).toBe('overview');
  const placed = await positions(page);

  // An input has no rule drawn over it, and ConductClear does not read it yet.
  await pullFrom(page, 'fact:tenureMonths', await centre(ruleNode(page, 'ConductClear')));
  expect(editor.read()).toBe(before);
  await page.mouse.up();

  await expect(toast(page)).toContainText('Added read tenureMonths uint16 to ConductClear');
  expect(changedLines(before, editor.read())).toEqual([{
    line: editor.lineOf('func ConductClear('),
    before: 'func ConductClear(disciplinaryHold bool) (conductClear bool) {',
    after: 'func ConductClear(disciplinaryHold bool, tenureMonths uint16) (conductClear bool) {',
  }]);
  expect(editor.gofmtList('bonus.go')).toBe('');
  await expect(readWire(page, 'tenureMonths', 'ConductClear')).toHaveCount(1);
  expect(await positions(page)).toEqual(placed);
  await settled(page);
});

test('the toast\'s Undo takes the new parameter back out', async ({ app: page, editor }) => {
  const before = editor.read();
  await showNodes(page, ['fact:financeRequired', 'rule:ReviewRequired']);
  await pullFrom(page, 'fact:financeRequired', await centre(ruleNode(page, 'ReviewRequired')));
  await page.mouse.up();
  await expect(readWire(page, 'financeRequired', 'ReviewRequired')).toHaveCount(1);

  await toast(page).locator('[data-action="toast-action"]').click();
  await expect.poll(() => editor.read()).toBe(before);
  await expect(readWire(page, 'financeRequired', 'ReviewRequired')).toHaveCount(0);
});

test('a drop that would close a cycle writes nothing and says why', async ({ app: page, editor }) => {
  const before = editor.read();
  // CappedBonus feeds FinanceRequired, which feeds ApprovalsSatisfied: reading approvalsSatisfied in CappedBonus closes the loop.
  await showNodes(page, ['fact:approvalsSatisfied', 'rule:CappedBonus']);
  await pullFrom(page, 'fact:approvalsSatisfied', await centre(ruleNode(page, 'CappedBonus')));
  expect(editor.read()).toBe(before);
  await page.mouse.up();

  await expect(toast(page)).toHaveAttribute('data-kind', 'refusal');
  await expect(toast(page)).toContainText('cycle');
  expect(editor.read()).toBe(before);
  await expect(readWire(page, 'approvalsSatisfied', 'CappedBonus')).toHaveCount(0);
  await expect(page.locator('#undo')).toBeDisabled();
  await expect(problems(page)).toHaveAttribute('data-errors', '0');
});

test('Esc while a wire is pulled cancels it without writing', async ({ app: page, editor }) => {
  const before = editor.read();
  await showNodes(page, ['fact:financeRequired', 'rule:ReviewRequired']);
  await pullFrom(page, 'fact:financeRequired', await centre(ruleNode(page, 'ReviewRequired')));
  // Esc puts the fact down: letting go afterwards drops nothing.
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(readWire(page, 'financeRequired', 'ReviewRequired')).toHaveCount(0);
  expect(editor.read()).toBe(before);
  expect(editor.exists('infergo.layout.json')).toBe(false);
  await expect(page.locator('#undo')).toBeDisabled();
});

test('pulling a fact\'s out port onto empty canvas starts a new rule that reads it', async ({ app: page, editor }) => {
  const before = editor.read();
  await showNodes(page, ['fact:cappedBonusCents', 'rule:FinanceRequired']);
  const drop = await emptySpot(page);
  const at = await toCanvas(page, drop);
  await pullFrom(page, 'fact:cappedBonusCents', drop);
  await page.mouse.up();

  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type('LoyaltyTopUp');
  expect(editor.read()).toBe(before);
  await page.keyboard.press('Enter');

  await expect(ruleNode(page, 'LoyaltyTopUp')).toBeVisible();
  expect(editor.read()).toContain('func LoyaltyTopUp(cappedBonusCents uint64) (loyaltyTopUp bool, err error) {');
  expect(editor.gofmtList('bonus.go')).toBe('');
  await expect(readWire(page, 'cappedBonusCents', 'LoyaltyTopUp')).toHaveCount(1);
  const saved = (await positions(page))['rule:LoyaltyTopUp'];
  expect(Math.abs(saved.x - at.x)).toBeLessThan(60);
  expect(Math.abs(saved.y - at.y)).toBeLessThan(40);
});

test('pulling a rule\'s out port onto empty canvas adds a result with the name and type typed there', async ({ app: page, editor }) => {
  const before = editor.read();
  await showNodes(page, ['rule:TenureEligible', 'fact:tenureEligible']);
  const drop = await emptySpot(page);
  await pullFrom(page, 'rule:TenureEligible', drop);
  await page.mouse.up();

  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type('tenureBand');
  await typeField(page).fill('string');
  expect(editor.read()).toBe(before);
  await page.keyboard.press('Enter');

  await expect(factNode(page, 'tenureBand')).toBeVisible();
  await expect(produceWire(page, 'TenureEligible', 'tenureBand')).toHaveCount(1);
  await expect(toast(page)).toContainText('tenureBand');
  const signature = editor.read().split('\n').find(line => line.startsWith('func TenureEligible('));
  expect(signature).toContain('tenureBand string');
  expect(editor.gofmtList('bonus.go')).toBe('');
});

test('selecting a read wire and pressing Delete removes the parameter, and the leftover use shows as an error', async ({ app: page, editor }) => {
  const before = editor.read();
  await showNodes(page, ['fact:approvalsSatisfied', 'rule:ReviewRequired']);
  const wire = readWire(page, 'approvalsSatisfied', 'ReviewRequired');
  const at = await wirePoint(page, 'read:approvalsSatisfied>ReviewRequired');
  await page.mouse.click(at.x, at.y);
  await expect(wire).toHaveClass(/selected/);
  await expect(page.locator('#inspector')).toHaveAttribute('data-kind', 'edge');
  await page.keyboard.press('Delete');

  await expect(wire).toHaveCount(0);
  await expect(toast(page)).toContainText('Removed read approvalsSatisfied from ReviewRequired');
  expect(changedLines(before, editor.read())).toEqual([{
    line: editor.lineOf('func ReviewRequired('), before: reviewBefore, after: 'func ReviewRequired(cappedBonusCents uint64) (reviewRequired *string) {',
  }]);
  expect(editor.gofmtList('bonus.go')).toBe('');
  // The body still uses the parameter, so the compiler reports it on the rule.
  await expect(problems(page)).toHaveAttribute('data-errors', '1');
  await expect(ruleNode(page, 'ReviewRequired')).toHaveClass(/has-error/);
});

test('selecting a result wire and pressing Delete removes the result', async ({ app: page, editor }) => {
  const before = editor.read();
  // Give the rule a second result first, so removing one leaves the function valid.
  await showNodes(page, ['rule:TenureEligible', 'fact:tenureEligible']);
  await pullFrom(page, 'rule:TenureEligible', await emptySpot(page));
  await page.mouse.up();
  await nameField(page).fill('tenureBand');
  await typeField(page).fill('string');
  await page.keyboard.press('Enter');
  await expect(produceWire(page, 'TenureEligible', 'tenureBand')).toHaveCount(1);
  await expect(toast(page)).toContainText('tenureBand');
  const withResult = editor.read();
  expect(withResult).not.toBe(before);

  const at = await wirePoint(page, 'produce:TenureEligible>tenureBand');
  await page.mouse.click(at.x, at.y);
  await expect(produceWire(page, 'TenureEligible', 'tenureBand')).toHaveClass(/selected/);
  await page.keyboard.press('Delete');

  await expect(produceWire(page, 'TenureEligible', 'tenureBand')).toHaveCount(0);
  await expect(toast(page)).toContainText('Removed result tenureBand');
  expect(editor.read().split('\n').find(line => line.startsWith('func TenureEligible('))).not.toContain('tenureBand');
});

test('W, the arrow keys, and Enter wire a fact into a rule without the pointer', async ({ app: page, editor }) => {
  const before = editor.read();
  await factNode(page, 'financeRequired').focus();
  await page.keyboard.press('w');
  // Arrow keys step through the rules that can take the fact; the announcement names the one aimed at.
  const announced = page.locator('#announcer');
  for (let step = 0; step < 24; step++) {
    if ((await announced.textContent()).includes('ReviewRequired. Enter adds financeRequired')) break;
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(40);
  }
  await expect(announced).toContainText('ReviewRequired. Enter adds financeRequired');
  expect(editor.read()).toBe(before);
  await page.keyboard.press('Enter');

  await expect(toast(page)).toContainText('Added read financeRequired bool to ReviewRequired');
  expect(editor.read().replace(reviewAfter, reviewBefore)).toBe(before);
  await expect(readWire(page, 'financeRequired', 'ReviewRequired')).toHaveCount(1);
});

test('Esc puts a held fact down without writing', async ({ app: page, editor }) => {
  const before = editor.read();
  await factNode(page, 'financeRequired').focus();
  await page.keyboard.press('w');
  await expect(page.locator('#announcer')).toContainText('Holding financeRequired');
  await page.keyboard.press('Escape');
  // Putting the fact down hands focus back to it, so the next key lands there.
  await expect(factNode(page, 'financeRequired')).toBeFocused();
  await page.keyboard.press('Enter');
  expect(editor.read()).toBe(before);
  await expect(page.locator('#undo')).toBeDisabled();
});
