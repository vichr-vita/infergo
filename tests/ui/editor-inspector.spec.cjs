// The inspector: select a rule or a fact and edit it from the panel. Each
// operation is checked against what it writes to the Go files, and against the
// bytes it leaves behind when it is undone or taken back.
const {
  test, expect, changedLines, node, ruleNode, factNode, readWire, produceWire, toast, positions, inspect, inspector, inspectorTitle,
  settled, emptySpot, nameField, showNode, showNodes, wirePoint, fit, nodeBoxes,
} = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 60_000 });

const view = page => page.locator('#inspector .inspector-view:not([hidden])');
const problems = page => page.locator('[data-action="problems"]');
/** The chip of a fact in one of the rule view's lists ("Reads", "Results") or the fact view's. */
const chip = (page, list, fact) => view(page).locator(`[aria-label="${list}"] > li[data-key="${fact}"]`);

test('selecting a rule shows it with its file and line, and clicking empty canvas hides the panel', async ({ app: page, editor }) => {
  await expect(inspector(page)).toBeHidden();
  await inspect(page, 'rule:TenureAward');
  await expect(view(page).locator('.inspector-where')).toHaveText(`bonus.go:${editor.lineOf('func TenureAward(')}`);
  await expect(view(page).locator('.inspector-requirement')).toContainText('TenureAward adds 50,000 cents');
  await expect(chip(page, 'Reads', 'tenureMonths')).toBeVisible();
  await expect(chip(page, 'Results', 'tenureAwardCents')).toBeVisible();
  await expect(node(page, 'rule:TenureAward')).toHaveClass(/selected/);

  await page.mouse.click(...Object.values(await emptySpot(page)));
  await expect(inspector(page)).toBeHidden();
  await expect(node(page, 'rule:TenureAward')).not.toHaveClass(/selected/);
});

test('editing the requirement rewrites the doc comment on disk', async ({ app: page, editor }) => {
  const before = editor.read();
  await inspect(page, 'rule:TenureAward');
  await view(page).locator('.inspector-requirement').click();
  const field = page.getByRole('textbox', { name: 'Requirement of TenureAward' });
  await expect(field).toBeFocused();
  await field.fill('TenureAward adds 60,000 cents for at least 36 months of service, and this sentence is long enough to need wrapping across lines. BR-15.');
  await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText('Rewrote the requirement of TenureAward');

  const after = editor.read();
  expect(after).toContain([
    '// TenureAward adds 60,000 cents for at least 36 months of service, and this',
    '// sentence is long enough to need wrapping across lines. BR-15.',
    'func TenureAward(tenureMonths uint16) (tenureAwardCents uint64) {',
  ].join('\n'));
  expect(after).not.toContain('adds 50,000 cents for at least 36 months');
  // The rewritten comment wraps at 80 columns. Other lines of the file are longer and stay as they were.
  for (const line of after.split('\n').filter(line => line.startsWith('// ') && !before.includes(line))) expect(line.length).toBeLessThanOrEqual(80);
  expect(after.split('\n').length).toBe(before.split('\n').length + 1);
  expect(editor.gofmtList('bonus.go')).toBe('');
  await expect(view(page).locator('.inspector-requirement')).toContainText('adds 60,000 cents');
  await expect(problems(page)).toHaveAttribute('data-errors', '0');
});

test('Esc leaves the requirement alone', async ({ app: page, editor }) => {
  const before = editor.read();
  await inspect(page, 'rule:TenureAward');
  await view(page).locator('.inspector-requirement').click();
  await page.getByRole('textbox', { name: 'Requirement of TenureAward' }).fill('Something else.');
  await page.keyboard.press('Escape');
  await expect(view(page).locator('.inspector-requirement')).toContainText('adds 50,000 cents');
  expect(editor.read()).toBe(before);
  // Esc closed the form, not the inspector.
  await expect(inspector(page)).toBeVisible();
});

test('the Rename button renames the function and its doc comment, and the node keeps its place', async ({ app: page, editor }) => {
  await inspect(page, 'rule:TenureEligible');
  const place = (await positions(page))['rule:TenureEligible'];
  await view(page).locator('[data-action="rename"]').click();
  const field = page.getByRole('textbox', { name: 'Rename rule TenureEligible' });
  await expect(field).toBeFocused();
  await field.fill('TenureOK');
  await page.keyboard.press('Enter');

  await expect(ruleNode(page, 'TenureOK')).toHaveCount(1);
  await expect(ruleNode(page, 'TenureEligible')).toHaveCount(0);
  await expect(toast(page)).toContainText('Renamed rule TenureEligible to TenureOK');
  expect(editor.read()).toContain('// TenureOK requires at least 12 months of service. BR-03.\nfunc TenureOK(');
  expect((await positions(page))['rule:TenureOK']).toEqual(place);
  await expect(inspectorTitle(page)).toHaveText('TenureOK');
  await settled(page);
  await expect(problems(page)).toHaveAttribute('data-errors', '0');
  editor.run('go', ['build', './...']);
});

test('a name the ruleset cannot take is refused beside the field and writes nothing', async ({ app: page, editor }) => {
  const before = editor.read();
  await inspect(page, 'rule:TenureEligible');
  await view(page).locator('[data-action="rename"]').click();
  await page.getByRole('textbox', { name: 'Rename rule TenureEligible' }).fill('FinalBonus');
  await page.keyboard.press('Enter');
  await expect(view(page).locator('.inline-message')).toContainText('already exists');
  expect(editor.read()).toBe(before);
  await page.keyboard.press('Escape');
  await expect(ruleNode(page, 'TenureEligible')).toHaveCount(1);
});

test('F2 on a fact renames it in its producer, its readers, their bodies, and the contract tag', async ({ app: page, editor }) => {
  const before = editor.read();
  expect(before.match(/finalBonusCents/g)).toHaveLength(6);
  await factNode(page, 'finalBonusCents').focus();
  await page.keyboard.press('F2');
  const field = page.getByRole('textbox', { name: 'Rename finalBonusCents' });
  await expect(field).toBeFocused();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('finalPayoutCents');
  await page.keyboard.press('Enter');

  await expect(toast(page)).toContainText('Renamed fact finalBonusCents to finalPayoutCents in 3 rules and the Outputs tag');
  const after = editor.read();
  expect(after).not.toContain('finalBonusCents');
  expect(after.match(/finalPayoutCents/g)).toHaveLength(6);
  expect(after).toContain('func PaymentReady(finalPayoutCents uint64)');
  expect(after).toContain('return sum(salaryCents, finalPayoutCents)');
  expect(after).toContain('// FinalBonus releases the capped bonus only when approvals pass. BR-22.');
  // The contract tag changes, and the Go field name does not.
  const facts = editor.read('facts.go');
  expect(facts).toContain('FinalBonusCents        uint64  `fact:"finalPayoutCents"`');
  expect(facts).not.toContain('fact:"finalBonusCents"');
  expect(editor.gofmtList('bonus.go', 'facts.go')).toBe('');
  await expect(factNode(page, 'finalPayoutCents')).toHaveCount(1);
  await expect(factNode(page, 'finalBonusCents')).toHaveCount(0);
  await expect(problems(page)).toHaveAttribute('data-errors', '0');
  editor.run('go', ['build', './...']);
});

test('Delete rule asks once, Keep leaves the rule alone, and Delete removes the declaration and its comment', async ({ app: page, editor }) => {
  const before = editor.read();
  await inspect(page, 'rule:TenureAward');
  await view(page).locator('[data-action="delete"]').click();
  const ask = view(page).locator('.inline-confirm');
  await expect(ask).toContainText('Delete TenureAward?');
  // It says what else goes with the rule: a rule reads its result.
  await expect(ask).toContainText('reads its result');
  await expect(ask.getByRole('button', { name: 'Keep' })).toBeFocused();
  expect(editor.read()).toBe(before);
  await ask.getByRole('button', { name: 'Keep' }).click();
  expect(editor.read()).toBe(before);
  await expect(ruleNode(page, 'TenureAward')).toHaveCount(1);

  await view(page).locator('[data-action="delete"]').click();
  await ask.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(toast(page)).toContainText('Deleted rule TenureAward');
  const after = editor.read();
  expect(after).not.toContain('TenureAward');
  expect(after.length).toBeLessThan(before.length);
  expect(editor.gofmtList('bonus.go')).toBe('');
  await expect(ruleNode(page, 'TenureAward')).toHaveCount(0);
  await expect(page.locator('[data-node^="rule:"]')).toHaveCount(25);
  await expect(inspector(page)).toBeHidden();
});

test('Add read lists every fact with the reason a refused one is off, and choosing one writes the parameter', async ({ app: page, editor }) => {
  const before = editor.read();
  await inspect(page, 'rule:CappedBonus');
  await view(page).locator('[data-action="add-read"]').click();
  const picker = view(page).getByRole('combobox');
  await expect(picker).toBeFocused();
  // A fact that would close a cycle is listed, off, with its reason.
  await picker.fill('approvalsSatisfied');
  const refused = view(page).getByRole('option').first();
  await expect(refused).toContainText('approvalsSatisfied');
  await expect(refused).toHaveAttribute('aria-disabled', 'true');
  await expect(refused).toContainText('cycle');
  await picker.press('Enter');
  expect(editor.read()).toBe(before);

  await picker.fill('financeApproved');
  await expect(view(page).getByRole('option')).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText('Added read financeApproved bool to CappedBonus');
  expect(changedLines(before, editor.read())).toHaveLength(1);
  expect(editor.read()).toMatch(/func CappedBonus\(.*financeApproved bool\)/);
  await expect(chip(page, 'Reads', 'financeApproved')).toBeVisible();
  await expect(readWire(page, 'financeApproved', 'CappedBonus')).toHaveCount(1);
});

test('a read chip\'s remove button takes the parameter out again', async ({ app: page, editor }) => {
  const before = editor.read();
  await inspect(page, 'rule:ReviewRequired');
  await view(page).locator('[data-action="add-read"]').click();
  await view(page).getByRole('combobox').fill('financeRequired');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(chip(page, 'Reads', 'financeRequired')).toBeVisible();

  await page.getByRole('button', { name: 'Remove read financeRequired' }).click();
  await expect(toast(page)).toContainText('Removed read financeRequired from ReviewRequired');
  expect(editor.read()).toBe(before);
  await expect(chip(page, 'Reads', 'financeRequired')).toHaveCount(0);
});

test('right-clicking a read chip and choosing Remove read takes the parameter out', async ({ app: page, editor }) => {
  const before = editor.read();
  await inspect(page, 'rule:ReviewRequired');
  await view(page).locator('[data-action="add-read"]').click();
  await view(page).getByRole('combobox').fill('financeRequired');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(chip(page, 'Reads', 'financeRequired')).toBeVisible();

  await chip(page, 'Reads', 'financeRequired').click({ button: 'right' });
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#menu')).toHaveAttribute('aria-label', 'financeRequired');
  // The menu holds focus while open, the rule is still the selection, and Esc gives focus back to the chip.
  await expect(page.locator('#menu')).toBeFocused();
  await expect(node(page, 'rule:ReviewRequired')).toHaveClass(/selected/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#menu')).toBeHidden();
  await expect(chip(page, 'Reads', 'financeRequired').locator('.chip-main')).toBeFocused();
  await chip(page, 'Reads', 'financeRequired').click({ button: 'right' });
  await page.locator('#menu [data-menu-item="remove"]').click();

  await expect(toast(page)).toContainText('Removed read financeRequired from ReviewRequired');
  expect(editor.read()).toBe(before);
  await expect(chip(page, 'Reads', 'financeRequired')).toHaveCount(0);
});

test('Add result adds a named, typed result to the rule', async ({ app: page, editor }) => {
  await inspect(page, 'rule:TenureEligible');
  await view(page).locator('[data-action="add-result"]').click();
  await page.getByRole('textbox', { name: 'Result name' }).fill('tenureBand');
  await page.getByLabel('Go type').fill('string');
  await page.keyboard.press('Enter');

  await expect(toast(page)).toContainText('tenureBand');
  await expect(chip(page, 'Results', 'tenureBand')).toBeVisible();
  await expect(produceWire(page, 'TenureEligible', 'tenureBand')).toHaveCount(1);
  expect(editor.read().split('\n').find(line => line.startsWith('func TenureEligible('))).toContain('tenureBand string');
  expect(editor.gofmtList('bonus.go')).toBe('');

  // A fact name that is taken is refused in the form.
  await view(page).locator('[data-action="add-result"]').click();
  await page.getByRole('textbox', { name: 'Result name' }).fill('cappedBonusCents');
  await page.getByLabel('Go type').fill('uint64');
  await page.keyboard.press('Enter');
  await expect(view(page).locator('.inline-message')).toContainText('already exists');
  expect(editor.read().split('\n').find(line => line.startsWith('func TenureEligible('))).not.toContain('cappedBonusCents');
});

test('selecting a fact shows its kind and type', async ({ app: page }) => {
  await inspect(page, 'fact:employeeID');
  await expect(view(page).locator('.inspector-type')).toHaveText('string');
  await expect(view(page).locator('.inspector-glyph')).toHaveAttribute('aria-label', 'Input');
  await expect(view(page).locator('[aria-label="Read by"] > li').first()).toBeVisible();

  await inspect(page, 'fact:cappedBonusCents');
  await expect(view(page).locator('.inspector-type')).toHaveText('uint64');
  await expect(view(page).locator('.inspector-glyph')).toHaveAttribute('aria-label', 'Derived');
  await expect(chip(page, 'Produced by', 'CappedBonus')).toBeVisible();
  await expect(chip(page, 'Read by', 'FinanceRequired')).toBeVisible();

  await inspect(page, 'fact:finalBonusCents');
  await expect(view(page).locator('.inspector-glyph')).toHaveAttribute('aria-label', 'Derived, requested output');
  await expect(view(page).locator('[data-action="request-output"]')).toHaveAttribute('aria-checked', 'true');
});

test('the Requested output switch adds the field to Outputs and takes it out again, byte for byte', async ({ app: page, editor }) => {
  const before = editor.read('facts.go');
  await inspect(page, 'fact:cappedBonusCents');
  const toggle = view(page).locator('[data-action="request-output"]');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(toast(page)).toContainText('Requested output cappedBonusCents uint64');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(factNode(page, 'cappedBonusCents')).toHaveAttribute('data-kind', 'output');
  expect(editor.read('facts.go')).toContain('\tCappedBonusCents       uint64  `fact:"cappedBonusCents"`\n');
  expect(editor.gofmtList('facts.go')).toBe('');

  await toggle.click();
  await expect(toast(page)).toContainText('Stopped requesting output cappedBonusCents');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(factNode(page, 'cappedBonusCents')).toHaveAttribute('data-kind', 'derived');
  expect(editor.read('facts.go')).toBe(before);
});

test('removing an input takes its field out of the Inputs struct', async ({ app: page, editor }) => {
  const before = editor.read('facts.go');
  await page.locator('#graph-root').focus();
  await page.keyboard.press('i');
  await page.keyboard.type('loyaltyYears');
  await page.locator('.placeholder input.placeholder-type').fill('uint8');
  await page.keyboard.press('Enter');
  await expect(factNode(page, 'loyaltyYears')).toHaveAttribute('data-kind', 'input');
  expect(editor.read('facts.go')).toContain('`fact:"loyaltyYears"`');
  await expect(inspectorTitle(page)).toHaveText('loyaltyYears');

  // No rule reads the new input, so nothing but the field goes with it and Delete acts at once, with no question.
  await view(page).locator('[data-action="delete"]').click();
  await expect(factNode(page, 'loyaltyYears')).toHaveCount(0);
  await expect(view(page).locator('.inline-confirm')).toHaveCount(0);
  await expect(toast(page)).toContainText('loyaltyYears');
  expect(editor.read('facts.go')).toBe(before);
  await expect(inspector(page)).toBeHidden();
});

test('Close hides the inspector, and it stays hidden after the next model change', async ({ app: page, editor }) => {
  await inspect(page, 'rule:FinalBonus');
  await view(page).locator('[data-action="close"]').click();
  await expect(inspector(page)).toBeHidden();

  editor.editOutside('bonus.go', 'return tenureMonths >= 12', 'return tenureMonths >= 13');
  await expect(page.locator('#undo')).toBeEnabled();
  await settled(page);
  await expect(inspector(page)).toBeHidden();

  // Esc closes it too, from inside the panel.
  await inspect(page, 'rule:FinalBonus');
  await view(page).locator('.inspector-title').focus();
  await page.keyboard.press('Escape');
  await expect(inspector(page)).toBeHidden();
});

test('Delete on a rule nothing reads deletes it at once, from the canvas and from the inspector', async ({ app: page, editor }) => {
  const before = editor.read();
  const add = async name => {
    await page.locator('#graph-root').focus();
    await page.keyboard.press('n');
    await expect(nameField(page)).toBeFocused();
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
    await expect(ruleNode(page, name)).toBeVisible();
  };

  // From the canvas: focus the rule and press Delete.
  await add('FirstSpare');
  await ruleNode(page, 'FirstSpare').focus();
  await page.keyboard.press('Delete');
  await expect(ruleNode(page, 'FirstSpare')).toHaveCount(0);
  await expect(toast(page)).toContainText('Deleted rule FirstSpare');
  await expect(page.locator('.inline-confirm')).toHaveCount(0);

  // From the inspector: the button deletes without a question too.
  await add('SecondSpare');
  await expect(inspectorTitle(page)).toHaveText('SecondSpare');
  await view(page).locator('[data-action="delete"]').click();
  await expect(ruleNode(page, 'SecondSpare')).toHaveCount(0);
  await expect(toast(page)).toContainText('Deleted rule SecondSpare');
  await expect(page.locator('.inline-confirm')).toHaveCount(0);

  // Undo is what makes the missing question safe: it brings the rule back, and Undo twice leaves the file as it was.
  await page.locator('#undo').click();
  await expect(ruleNode(page, 'SecondSpare')).toHaveCount(1);
  await page.locator('#undo').click();
  await page.locator('#undo').click();
  await page.locator('#undo').click();
  await expect.poll(() => editor.read()).toBe(before);
});

test('Delete on the canvas asks when a rule reads the result, starts on Keep, and Keep keeps while Delete deletes', async ({ app: page, editor }) => {
  const before = editor.read();
  await showNode(page, 'rule:TenureAward', 0.65);
  await ruleNode(page, 'TenureAward').focus();
  await page.keyboard.press('Delete');
  const ask = page.locator('.graph-confirm .inline-confirm');
  await expect(ask).toContainText('Delete TenureAward?');
  await expect(ask).toContainText('reads its result');
  await expect(ask.getByRole('button', { name: 'Keep' })).toBeFocused();
  expect(editor.read()).toBe(before);

  await ask.getByRole('button', { name: 'Keep' }).click();
  await expect(ask).toHaveCount(0);
  expect(editor.read()).toBe(before);
  await expect(ruleNode(page, 'TenureAward')).toHaveCount(1);

  await ruleNode(page, 'TenureAward').focus();
  await page.keyboard.press('Delete');
  await ask.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(toast(page)).toContainText('Deleted rule TenureAward');
  await expect(ruleNode(page, 'TenureAward')).toHaveCount(0);
  expect(editor.read()).not.toContain('TenureAward');
});

/** The names in a list of chips in the wire inspector ("From" or "To"). */
const edgeChips = (page, list) => view(page).locator(`ul[aria-label="${list}"] .chip-name`);

/** Selects a wire by clicking it, after zooming in on the nodes it joins, and checks the inspector shows it. */
async function selectWire(page, id, keys) {
  await showNodes(page, keys);
  const at = await wirePoint(page, id);
  await page.mouse.click(at.x, at.y);
  await expect(inspector(page)).toHaveAttribute('data-kind', 'edge');
}

test('a read wire\'s inspector names it Read, shows the fact\'s type, and lists the fact then the rule, and a chip selects its node', async ({ app: page }) => {
  await selectWire(page, 'read:approvalsSatisfied>ReviewRequired', ['fact:approvalsSatisfied', 'rule:ReviewRequired']);
  await expect(inspectorTitle(page)).toHaveText('Read');
  await expect(view(page).locator('.inspector-type')).toHaveText('bool');
  await expect(edgeChips(page, 'From')).toHaveText(['approvalsSatisfied']);
  await expect(view(page).locator('.inspector-edge-to ul[aria-label="To"] .chip-name')).toHaveText(['ReviewRequired']);
  // Flow order: the fact the wire leaves comes before the rule it enters.
  expect(await view(page).locator('.inspector-edge').evaluate(line => {
    const [from, to] = [line.querySelector('ul[aria-label="From"]'), line.querySelector('.inspector-edge-to ul[aria-label="To"]')];
    return !!(from.compareDocumentPosition(to) & Node.DOCUMENT_POSITION_FOLLOWING);
  })).toBe(true);
  // A wire without findings has no problems section, and Remove sits in the action row.
  await expect(view(page).locator('.inspector-section:has(.inspector-problems)')).toBeHidden();
  await expect(view(page).locator('.inspector-actions [data-action="delete"]')).toBeVisible();

  await view(page).locator('ul[aria-label="To"] .chip-main').click();
  await expect(inspector(page)).toHaveAttribute('data-kind', 'rule');
  await expect(inspectorTitle(page)).toHaveText('ReviewRequired');
  await expect(node(page, 'rule:ReviewRequired')).toHaveClass(/selected/);
});

test('a result wire\'s inspector names it Result and lists the rule then the fact, and a chip selects its node', async ({ app: page }) => {
  // A second result gives a wire with room on screen: the first result of a rule sits stacked right under it.
  await showNodes(page, ['rule:TenureEligible', 'fact:tenureEligible']);
  await inspect(page, 'rule:TenureEligible');
  await view(page).locator('[data-action="add-result"]').click();
  await page.getByRole('textbox', { name: 'Result name' }).fill('tenureBand');
  await page.getByLabel('Go type').fill('string');
  await page.keyboard.press('Enter');
  await expect(produceWire(page, 'TenureEligible', 'tenureBand')).toHaveCount(1);
  await selectWire(page, 'produce:TenureEligible>tenureBand', ['rule:TenureEligible', 'fact:tenureBand']);

  await expect(inspectorTitle(page)).toHaveText('Result');
  await expect(view(page).locator('.inspector-type')).toHaveText('string');
  await expect(edgeChips(page, 'From')).toHaveText(['TenureEligible']);
  await expect(view(page).locator('.inspector-edge-to ul[aria-label="To"] .chip-name')).toHaveText(['tenureBand']);
  await expect(view(page).locator('.inspector-section:has(.inspector-problems)')).toBeHidden();

  await view(page).locator('ul[aria-label="To"] .chip-main').click();
  await expect(inspector(page)).toHaveAttribute('data-kind', 'fact');
  await expect(inspectorTitle(page)).toHaveText('tenureBand');
});

test('after a delete, focus goes to the nearest node the deleted rule was wired to', async ({ app: page }) => {
  await fit(page);
  const ids = await page.locator('[data-edge]').evaluateAll(edges => edges.map(edge => edge.dataset.edge));
  const wired = [
    ...ids.filter(id => id.startsWith('read:') && id.endsWith('>TenureAward')).map(id => `fact:${id.slice('read:'.length, id.indexOf('>'))}`),
    ...ids.filter(id => id.startsWith('produce:TenureAward>')).map(id => `fact:${id.slice(id.indexOf('>') + 1)}`),
  ];
  expect(wired.length).toBeGreaterThan(1);
  // The rule's result stays on the canvas, read by another rule, so every wired fact is left to take focus.
  const boxes = await nodeBoxes(page);
  const centre = key => ({ x: boxes[key].x + boxes[key].width / 2, y: boxes[key].y + boxes[key].height / 2 });
  const distance = key => Math.hypot(centre(key).x - centre('rule:TenureAward').x, centre(key).y - centre('rule:TenureAward').y);
  const nearest = [...wired].sort((a, b) => distance(a) - distance(b))[0];

  await ruleNode(page, 'TenureAward').focus();
  await page.keyboard.press('Delete');
  await page.locator('.graph-confirm .inline-confirm').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(ruleNode(page, 'TenureAward')).toHaveCount(0);
  await expect(page.locator('[data-node]:focus')).toHaveAttribute('data-node', nearest);
});
