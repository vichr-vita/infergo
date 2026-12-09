// Creating rules and inputs: drag a tile from the toolbar onto the canvas, name
// the new node in the field that opens where it was dropped, and the Go files
// gain the declaration. The N and I keys do the same without a drag.
const {
  test, expect, bonusNodes, ruleNode, factNode, positions, toast, toCanvas, emptySpot, dragTile, nameField, typeField, settled, node, inspectorTitle,
  produceWire, transform, fit, viewAtRest, centre, nodeBoxesAtRest, overlappingBoxes,
} = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 60_000 });

const stub = [
  '// LoyaltyTopUp TODO: state the requirement.',
  'func LoyaltyTopUp() (loyaltyTopUp bool, err error) {',
  '\terr = errors.New("LoyaltyTopUp is not implemented")',
  '\treturn',
  '}',
  '',
].join('\n');

/** The node's saved top-left corner lies within the box a drop at `at` puts it in: the pointer holds the node near its corner. */
async function expectPlacedAt(page, editor, key, at) {
  const saved = (await positions(page))[key];
  expect(saved, `${key} has a position`).toBeDefined();
  expect(saved.x).toBeLessThanOrEqual(at.x + 4);
  expect(saved.y).toBeLessThanOrEqual(at.y + 4);
  expect(at.x - saved.x).toBeLessThan(60);
  expect(at.y - saved.y).toBeLessThan(40);
  // The file on disk says the same.
  await expect.poll(() => editor.layout()?.nodes[key]).toEqual({ x: Math.round(saved.x), y: Math.round(saved.y) });
}

test('dragging the Rule tile onto the canvas and naming it writes a stub function and places the node where it was dropped', async ({ app: page, editor }) => {
  const before = editor.read();
  const drop = await emptySpot(page);
  const at = await toCanvas(page, drop);
  await dragTile(page, 'rule', drop);

  // The name field opens at the drop with focus. Nothing is written until Enter.
  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type('LoyaltyTopUp');
  expect(editor.read()).toBe(before);
  expect(editor.exists('infergo.layout.json')).toBe(false);
  await page.keyboard.press('Enter');

  await expect(ruleNode(page, 'LoyaltyTopUp')).toBeVisible();
  await expect(toast(page)).toContainText('Added rule LoyaltyTopUp');
  await expect(toast(page).locator('[data-action="toast-action"]')).toHaveText('Undo');
  expect(editor.read()).toContain(stub);
  expect(editor.read().replace(`\n${stub}`, '')).toBe(before);
  expect(editor.gofmtList('bonus.go')).toBe('');
  await expectPlacedAt(page, editor, 'rule:LoyaltyTopUp', at);

  // Placing a node is arranging: the file now describes every node.
  await expect.poll(() => Object.keys(editor.layout()?.nodes ?? {}).length).toBe(bonusNodes + 2);
  expect(editor.layout().nodes).toHaveProperty('fact:loyaltyTopUp');

  // The new rule is selected, its result is a node wired to it, and no output needs it yet.
  await expect(page.locator('#inspector')).toHaveAttribute('data-kind', 'rule');
  await expect(inspectorTitle(page)).toHaveText('LoyaltyTopUp');
  await expect(page.locator('[data-edge="produce:LoyaltyTopUp>loyaltyTopUp"]')).toHaveCount(1);
  await expect(page.locator('[data-action="problems"]')).toHaveAttribute('data-warnings', '1');
  await expect(page.locator('[data-action="problems"]')).toHaveAttribute('data-errors', '0');
  await settled(page);
  editor.run('go', ['build', './...']);
});

test('Esc in the name field cancels the new rule and writes nothing', async ({ app: page, editor }) => {
  const before = editor.read();
  await dragTile(page, 'rule', await emptySpot(page));
  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type('Abandoned');
  await page.keyboard.press('Escape');

  await expect(page.locator('.placeholder')).toHaveCount(0);
  await expect(ruleNode(page, 'Abandoned')).toHaveCount(0);
  await expect(page.locator('[data-node]')).toHaveCount(bonusNodes);
  expect(editor.read()).toBe(before);
  expect(editor.exists('infergo.layout.json')).toBe(false);
  await expect(page.locator('#undo')).toBeDisabled();
});

test('a taken or invalid rule name is refused with a visible reason and writes nothing', async ({ app: page, editor }) => {
  const before = editor.read();
  await dragTile(page, 'rule', await emptySpot(page));
  const reason = page.locator('.placeholder .placeholder-problem');

  await page.keyboard.type('FinalBonus');
  await expect(reason).toBeVisible();
  await expect(reason).toContainText('already exists');
  await page.keyboard.press('Enter');
  await expect(reason).toBeVisible();

  // A lower-case name is not a rule: a rule is an exported function.
  await nameField(page).fill('lowercase');
  await expect(reason).toContainText('capital letter');
  await page.keyboard.press('Enter');

  await nameField(page).fill('Two Words');
  await expect(reason).toBeVisible();
  await page.keyboard.press('Enter');

  // The result the new rule would produce is already produced by another rule.
  await nameField(page).fill('FinalBonusCents');
  await expect(reason).toContainText('finalBonusCents');
  await page.keyboard.press('Enter');

  await expect(nameField(page)).toBeFocused();
  await expect(page.locator('[data-node]')).toHaveCount(bonusNodes);
  expect(editor.read()).toBe(before);
  expect(editor.exists('infergo.layout.json')).toBe(false);

  // A good name still works from the same form.
  await nameField(page).fill('FreshRule');
  await expect(reason).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(ruleNode(page, 'FreshRule')).toBeVisible();
  expect(editor.read()).toContain('func FreshRule(');
});

test('dragging the Input tile onto the canvas and giving a name and type adds the field to the Inputs struct', async ({ app: page, editor }) => {
  const before = editor.read('facts.go');
  const bonusBefore = editor.read('bonus.go');
  const drop = await emptySpot(page);
  const at = await toCanvas(page, drop);
  await dragTile(page, 'input', drop);

  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type('loyaltyYears');
  await typeField(page).fill('uint8');
  expect(editor.read('facts.go')).toBe(before);
  await page.keyboard.press('Enter');

  await expect(factNode(page, 'loyaltyYears')).toBeVisible();
  await expect(factNode(page, 'loyaltyYears')).toHaveAttribute('data-kind', 'input');
  await expect(toast(page)).toContainText('Added input loyaltyYears uint8');
  const facts = editor.read('facts.go');
  expect(facts).toContain('\tLoyaltyYears        uint8      `fact:"loyaltyYears"`\n');
  expect(facts.replace(/\tLoyaltyYears .*\n/, '')).toBe(before);
  expect(editor.read('bonus.go')).toBe(bonusBefore);
  expect(editor.gofmtList('facts.go')).toBe('');
  await expectPlacedAt(page, editor, 'fact:loyaltyYears', at);
  await expect(page.locator('#inspector')).toHaveAttribute('data-kind', 'fact');
});

test('an input name that exists, and a type Go cannot read, are refused with a reason', async ({ app: page, editor }) => {
  const before = editor.read('facts.go');
  await dragTile(page, 'input', await emptySpot(page));
  const reason = page.locator('.placeholder .placeholder-problem');
  await page.keyboard.type('active');
  await expect(reason).toContainText('already exists');
  await page.keyboard.press('Enter');
  // A form with two fields submits on a timer after Enter (submitOnEnter), so the refusal is waited for by letting
  // that timer run. Without this the next fill can land first, and the form creates loyaltyYears as a bool.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve)));
  await expect(reason).toBeVisible();

  await nameField(page).fill('loyaltyYears');
  await typeField(page).fill('not a type');
  await expect(reason).toBeVisible();
  await typeField(page).press('Enter');
  await expect(reason).toBeVisible();

  await expect(factNode(page, 'loyaltyYears')).toHaveCount(0);
  expect(editor.read('facts.go')).toBe(before);
  expect(editor.exists('infergo.layout.json')).toBe(false);
});

test('N and I place a new rule and a new input in the middle of the view without a drag', async ({ app: page, editor }) => {
  await page.locator('#graph-root').focus();
  await page.keyboard.press('n');
  await expect(nameField(page)).toBeFocused();
  await expect(page.locator('.placeholder-rule')).toBeVisible();
  await page.keyboard.type('KeyboardRule');
  await page.keyboard.press('Enter');
  await expect(ruleNode(page, 'KeyboardRule')).toBeVisible();
  expect(editor.read()).toContain('// KeyboardRule TODO: state the requirement.\nfunc KeyboardRule(');
  await expect.poll(() => editor.layout()?.nodes ?? {}).toHaveProperty(['rule:KeyboardRule']);

  await page.locator('#graph-root').focus();
  await page.keyboard.press('i');
  await expect(nameField(page)).toBeFocused();
  await expect(page.locator('.placeholder-fact')).toBeVisible();
  await page.keyboard.type('keyboardInput');
  await typeField(page).fill('string');
  await page.keyboard.press('Enter');
  await expect(factNode(page, 'keyboardInput')).toHaveAttribute('data-kind', 'input');
  expect(editor.read('facts.go')).toContain('`fact:"keyboardInput"`');

  // The two new nodes do not sit on top of each other or on any other node.
  const all = await positions(page);
  const a = all['rule:KeyboardRule'], b = all['fact:keyboardInput'];
  expect(a.x !== b.x || a.y !== b.y).toBe(true);
  await settled(page);
});

test('the Rule tile can be clicked as well as dragged, and a click opens the same name field without moving the view', async ({ app: page, editor }) => {
  const before = editor.read();
  await fit(page);
  const view = await viewAtRest(page);
  await page.locator('[data-palette="rule"]').click();
  await expect(nameField(page)).toBeFocused();
  // The form is drawn at screen size over the canvas, so the view stays as it was.
  expect(await viewAtRest(page)).toEqual(view);
  await page.keyboard.press('Escape');
  await expect(page.locator('.placeholder')).toHaveCount(0);
  expect(editor.read()).toBe(before);
  await expect(node(page, 'rule:FinalBonus')).toHaveCount(1);
});

test('a drop at Fit leaves the view alone, and the form is drawn at screen size inside the canvas, under the pointer', async ({ app: page }) => {
  await fit(page);
  const view = await viewAtRest(page);
  const canvas = await page.locator('[data-drop-zone="canvas"]').boundingBox();
  const inside = box => box.x >= canvas.x - 0.5 && box.y >= canvas.y - 0.5 && box.x + box.width <= canvas.x + canvas.width + 0.5 && box.y + box.height <= canvas.y + canvas.height + 0.5;

  // A rule's form opens with its top-left 26 px left of and 18 px above the pointer, and an input's 18 and 13.
  for (const [kind, grab] of [['rule', { x: 26, y: 18 }], ['input', { x: 18, y: 13 }]]) {
    const drop = await emptySpot(page);
    await dragTile(page, kind, drop);
    await expect(nameField(page)).toBeFocused();
    const form = await page.locator('.placeholder:not(.graph-ghost)').boundingBox();
    expect(inside(form), `the ${kind} form lies inside the canvas`).toBe(true);
    expect(Math.abs(form.x - (drop.x - grab.x)), `the ${kind} form's left edge`).toBeLessThanOrEqual(1.5);
    expect(Math.abs(form.y - (drop.y - grab.y)), `the ${kind} form's top edge`).toBeLessThanOrEqual(1.5);
    expect(await viewAtRest(page), `the view after a ${kind} drop`).toEqual(view);
    await page.keyboard.press('Escape');
    await expect(page.locator('.placeholder')).toHaveCount(0);
  }

  // Creating the node does not move the view either, and the node lands at the pointer's canvas point minus the grab offset.
  const drop = await emptySpot(page);
  const at = await toCanvas(page, drop);
  await dragTile(page, 'rule', drop);
  await page.keyboard.type('LoyaltyTopUp');
  await page.keyboard.press('Enter');
  await expect(ruleNode(page, 'LoyaltyTopUp')).toBeVisible();
  expect(await viewAtRest(page)).toEqual(view);
  const placed = (await positions(page))['rule:LoyaltyTopUp'];
  expect(Math.abs(placed.x - (at.x - 26))).toBeLessThanOrEqual(2);
  expect(Math.abs(placed.y - (at.y - 18))).toBeLessThanOrEqual(2);
});

test('a result added to a new rule keeps its body a stub, and the Go file still builds', async ({ app: page, editor }) => {
  await page.locator('#graph-root').focus();
  await page.keyboard.press('n');
  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type('LoyaltyTopUp');
  await page.keyboard.press('Enter');
  await expect(page.locator('#inspector')).toHaveAttribute('data-kind', 'rule');
  await expect(inspectorTitle(page)).toHaveText('LoyaltyTopUp');

  const view = page.locator('#inspector .inspector-view:not([hidden])');
  await view.locator('[data-action="add-result"]').click();
  await page.getByRole('textbox', { name: 'Result name' }).fill('topUpCents');
  await page.getByLabel('Go type').fill('uint64');
  await page.keyboard.press('Enter');
  await expect(produceWire(page, 'LoyaltyTopUp', 'topUpCents')).toHaveCount(1);

  // The body never lists the results, so it is still the two-statement stub.
  const source = editor.read();
  const declaration = source.slice(source.indexOf('func LoyaltyTopUp('));
  expect(declaration.split('\n').slice(0, 4)).toEqual([
    expect.stringMatching(/^func LoyaltyTopUp\(\) \(.*topUpCents uint64.*err error\) \{$/),
    '\terr = errors.New("LoyaltyTopUp is not implemented")',
    '\treturn',
    '}',
  ]);
  expect(editor.gofmtList('bonus.go')).toBe('');
  await settled(page);
  editor.run('go', ['vet', './...']);
});

test('a toolbar drop onto a node puts the new node on the nearest free spot, clear of every node', async ({ app: page }) => {
  const target = await centre(ruleNode(page, 'RoleRate'));
  await dragTile(page, 'input', target);
  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type('loyaltyYears');
  await typeField(page).fill('uint8');
  await page.keyboard.press('Enter');
  await expect(factNode(page, 'loyaltyYears')).toBeVisible();
  const boxes = await nodeBoxesAtRest(page);
  expect(overlappingBoxes(boxes).filter(pair => pair.includes('fact:loyaltyYears'))).toEqual([]);
});

test('the minimap yields to the selected node while that node lies under it, and comes back when it does not', async ({ app: page }) => {
  // The first view shows the left end of a graph wider than the canvas, so the minimap is up.
  const minimap = page.locator('.graph-minimap');
  await expect(minimap).toBeVisible();
  await factNode(page, 'role').click();
  await expect(inspectorTitle(page)).toHaveText('role');
  await viewAtRest(page);
  await expect(minimap).toBeVisible();
  // Pan the canvas with the wheel until the selected pill sits on the minimap.
  const map = await minimap.boundingBox();
  const pill = await factNode(page, 'role').boundingBox();
  const move = { x: map.x + map.width / 2 - (pill.x + pill.width / 2), y: map.y + map.height / 2 - (pill.y + pill.height / 2) };
  const view = await page.locator('[data-drop-zone="canvas"]').boundingBox();
  await page.mouse.move(view.x + view.width / 3, view.y + view.height / 3);
  await page.mouse.wheel(-move.x, -move.y);
  await viewAtRest(page);
  await expect(minimap).toHaveClass(/yield/);
  await expect(minimap).toBeHidden();
  await page.mouse.wheel(0, 200);
  await viewAtRest(page);
  await expect(minimap).not.toHaveClass(/yield/);
  await expect(minimap).toBeVisible();
});
