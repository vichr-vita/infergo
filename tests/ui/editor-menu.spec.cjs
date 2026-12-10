// The canvas's context menu: a right-click, Shift+F10, or a long press on a
// node, a wire, or empty canvas opens a menu of what the keys and buttons
// already do there. Every test that writes checks the Go file on disk.
const {
  test, expect, ruleNode, factNode, readWire, toast, emptySpot, showNode, showNodes, wirePoint, nameField, inspector, inspectorTitle, expectFits,
  menu, menuItem,
} = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 60_000 });

/** A client point on empty canvas nearest the bottom right corner of the window, clear of the floating controls. */
async function cornerSpot(page) {
  const spot = await page.evaluate(() => {
    const view = document.querySelector('[data-drop-zone="canvas"]').getBoundingClientRect();
    for (let inset = 12; inset < 200; inset += 8) {
      for (const [x, y] of [[view.right - inset, view.bottom - inset], [view.right - 12, view.bottom - inset], [view.right - inset, view.bottom - 12]]) {
        const element = document.elementFromPoint(x, y);
        if (element?.closest('[data-drop-zone="canvas"]') && !element.closest('[data-node], [data-edge], .graph-toolbar, .graph-zoom, .graph-minimap, .graph-overlay > *')) return { x, y };
      }
    }
    return undefined;
  });
  if (!spot) throw new Error('no empty canvas near the bottom right corner');
  return spot;
}

test('a right-click on a rule selects it, and its Rename renames the function', async ({ app: page, editor }) => {
  await showNode(page, 'rule:TenureAward', 0.85);
  await ruleNode(page, 'TenureAward').locator('.node-name').click({ button: 'right' });

  await expect(menu(page)).toBeVisible();
  await expect(menu(page)).toHaveAttribute('aria-label', 'TenureAward');
  await expect(ruleNode(page, 'TenureAward')).toHaveClass(/selected/);
  await expect(inspector(page)).toHaveAttribute('data-kind', 'rule');
  await expect(inspectorTitle(page)).toHaveText('TenureAward');

  await menuItem(page, 'rename').click();
  await expect(menu(page)).toBeHidden();
  const field = page.getByRole('textbox', { name: 'Rename TenureAward' });
  await expect(field).toBeFocused();
  await field.fill('LoyaltyAward');
  await page.keyboard.press('Enter');

  await expect(toast(page)).toContainText('Renamed rule TenureAward to LoyaltyAward');
  expect(editor.read()).toContain('func LoyaltyAward(tenureMonths uint16)');
  expect(editor.read()).not.toContain('func TenureAward(');
});

test('Shift+F10 on a focused fact opens its menu, the arrows and Enter request it, and Esc gives focus back', async ({ app: page, editor }) => {
  await showNode(page, 'fact:goodPerformance', 0.85);
  const fact = factNode(page, 'goodPerformance');
  await fact.focus();
  await page.keyboard.press('Shift+F10');

  await expect(menu(page)).toBeVisible();
  // The keyboard lights the first row; the arrows skip the separator.
  await expect(menuItem(page, 'edit')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menuItem(page, 'select-producer')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(menuItem(page, 'request-output')).toBeFocused();
  await expect(menuItem(page, 'request-output')).toHaveText(/Request output/);
  await page.keyboard.press('Enter');

  await expect(menu(page)).toBeHidden();
  await expect(toast(page)).toContainText('Requested output goodPerformance bool');
  expect(editor.read('facts.go')).toMatch(/type Outputs struct \{[^}]*`fact:"goodPerformance"`/);

  await fact.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menuItem(page, 'request-output')).toHaveText(/Stop requesting/);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  await expect(fact).toBeFocused();
});

test('a right-click on empty canvas offers New rule, whose name field opens at the pointer', async ({ app: page, editor }) => {
  const spot = await emptySpot(page);
  await page.mouse.click(spot.x, spot.y, { button: 'right' });
  await expect(menu(page)).toBeVisible();
  await expect(menu(page)).toHaveAttribute('aria-label', 'Canvas');
  await menuItem(page, 'new-rule').click();

  await expect(nameField(page)).toBeFocused();
  const form = await page.locator('.placeholder').boundingBox();
  expect(spot.x).toBeGreaterThanOrEqual(form.x);
  expect(spot.x).toBeLessThanOrEqual(form.x + form.width);
  expect(spot.y).toBeGreaterThanOrEqual(form.y);
  expect(spot.y).toBeLessThanOrEqual(form.y + form.height);
  await page.keyboard.type('LoyaltyTopUp');
  await page.keyboard.press('Enter');

  await expect(ruleNode(page, 'LoyaltyTopUp')).toBeVisible();
  expect(editor.read()).toContain('func LoyaltyTopUp() (loyaltyTopUp bool, err error) {');
});

test('a right-click on a read wire selects it, and Remove wire takes the parameter out', async ({ app: page, editor }) => {
  await showNodes(page, ['fact:approvalsSatisfied', 'rule:ReviewRequired']);
  const at = await wirePoint(page, 'read:approvalsSatisfied>ReviewRequired');
  await page.mouse.click(at.x, at.y, { button: 'right' });

  await expect(menu(page)).toBeVisible();
  await expect(inspector(page)).toHaveAttribute('data-kind', 'edge');
  // A read flows from the fact into the rule, and the rows say so in that order.
  await expect(menu(page).locator('[data-menu-item^="select-"]')).toHaveText([/approvalsSatisfied/, /ReviewRequired/]);
  await menuItem(page, 'remove').click();

  await expect(readWire(page, 'approvalsSatisfied', 'ReviewRequired')).toHaveCount(0);
  await expect(toast(page)).toContainText('Removed read approvalsSatisfied from ReviewRequired');
  expect(editor.read()).toContain('func ReviewRequired(cappedBonusCents uint64) (reviewRequired *string) {');
});

test('Shift+F10 on a rule opens its menu beside it, clear of the results stacked under it', async ({ app: page }) => {
  await showNode(page, 'rule:TenureAward', 0.85);
  const rule = ruleNode(page, 'TenureAward');
  await rule.focus();
  await page.keyboard.press('Shift+F10');

  await expect(menuItem(page, 'edit')).toBeFocused();
  const node = await rule.boundingBox();
  const box = await menu(page).boundingBox();
  expect(Math.abs(box.y - node.y)).toBeLessThan(1);
  expect(box.x >= node.x + node.width || box.x + box.width <= node.x).toBe(true);
  await page.keyboard.press('Escape');
  await expect(rule).toBeFocused();
});

test('a row that cannot run is named by its label alone and described by its reason', async ({ app: page }) => {
  // Removing tenureAwardCents from TenureAward leaves ProposedBonus reading a fact with no producer.
  await showNode(page, 'fact:tenureAwardCents', 0.85);
  const fact = factNode(page, 'tenureAwardCents');
  await fact.focus();
  await page.keyboard.press('Delete');
  await page.locator('.graph-confirm .inline-confirm').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(toast(page)).toContainText('tenureAwardCents');
  await expect(fact).toHaveCount(1);

  await fact.focus();
  await page.keyboard.press('Shift+F10');
  const remove = menuItem(page, 'remove');
  await expect(remove).toHaveAttribute('aria-disabled', 'true');
  await expect(remove).toHaveAccessibleName('Remove result');
  await expect(remove).toHaveAccessibleDescription('No producer. Remove its reads instead.');
});

test('on a phone, a menu asked for in the bottom right corner stays inside the window', async ({ app: page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([320, 568]);
  const spot = await cornerSpot(page);
  await page.mouse.click(spot.x, spot.y, { button: 'right' });

  await expect(menu(page)).toBeVisible();
  // A resize event for the size the menu opened at, as WebKit may deliver late, leaves it open.
  await page.evaluate(() => dispatchEvent(new Event('resize')));
  await expect(menu(page)).toBeVisible();
  await expect.poll(async () => {
    const box = await menu(page).boundingBox();
    return box && box.x >= 7.5 && box.y >= 7.5 && box.x + box.width <= 320 - 7.5 && box.y + box.height <= 568 - 7.5;
  }).toBe(true);
  await expectFits(page);
});

test('text fields keep the browser\'s own menu', async ({ app: page }) => {
  await page.evaluate(() => {
    window.menuDefaults = [];
    window.addEventListener('contextmenu', event => window.menuDefaults.push(event.defaultPrevented));
  });
  await page.locator('[data-action="find"]').click();
  await page.locator('#find').click({ button: 'right' });

  // The canvas's own field too: the name field of a new node.
  await page.keyboard.press('Escape');
  await ruleNode(page, 'TenureAward').focus();
  await page.keyboard.press('n');
  await expect(nameField(page)).toBeFocused();
  await nameField(page).click({ button: 'right' });
  await page.keyboard.press('Shift+F10');

  await expect.poll(() => page.evaluate(() => window.menuDefaults.length)).toBeGreaterThanOrEqual(2);
  expect(await page.evaluate(() => window.menuDefaults)).not.toContain(true);
  await expect(menu(page)).toBeHidden();
});

test.describe('touch', () => {
  test.use({ hasTouch: true });

  test('a long press on a node opens its menu clear of the finger without selecting, and lifting runs no row', async ({ app: page, editor, browserName }) => {
    test.skip(browserName !== 'chromium', 'the touch is sent through the Chromium DevTools protocol');
    const before = editor.read();
    await showNode(page, 'rule:TenureAward', 0.85);
    const name = await ruleNode(page, 'TenureAward').locator('.node-name').boundingBox();
    const at = { x: Math.round(name.x + name.width / 2), y: Math.round(name.y + name.height / 2) };
    const client = await page.context().newCDPSession(page);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] });
    await page.waitForTimeout(600);
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    await expect(menu(page)).toBeVisible();
    await expect(menu(page)).toHaveAttribute('aria-label', 'TenureAward');
    // Nothing is selected, so no inspector rises behind the menu; the node is ringed instead.
    await expect(ruleNode(page, 'TenureAward')).not.toHaveClass(/selected/);
    await expect(ruleNode(page, 'TenureAward')).toHaveClass(/menu-opener/);
    await expect(inspector(page)).toBeHidden();
    // The menu keeps clear of the finger.
    const box = await menu(page).boundingBox();
    const covered = at.x >= box.x - 8 && at.x <= box.x + box.width + 8 && at.y >= box.y - 8 && at.y <= box.y + box.height + 8;
    expect(covered).toBe(false);
    // The lift ran nothing: no form opened, nothing was written, and the menu is still open.
    await page.waitForTimeout(200);
    await expect(menu(page)).toBeVisible();
    await expect(page.locator('.placeholder, .graph-confirm')).toHaveCount(0);
    expect(editor.read()).toBe(before);

    // A row selects the node when it runs, so Rename still works.
    await menuItem(page, 'rename').tap();
    await expect(menu(page)).toBeHidden();
    await expect(ruleNode(page, 'TenureAward')).toHaveClass(/selected/);
    await expect(ruleNode(page, 'TenureAward')).not.toHaveClass(/menu-opener/);
    await expect(page.getByRole('textbox', { name: 'Rename TenureAward' })).toBeFocused();
  });

  test('a long press on a wire draws it as selected while its menu is open, without selecting it', async ({ app: page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the touch is sent through the Chromium DevTools protocol');
    const id = 'read:approvalsSatisfied>ReviewRequired';
    await showNodes(page, ['fact:approvalsSatisfied', 'rule:ReviewRequired']);
    const at = await wirePoint(page, id);
    const client = await page.context().newCDPSession(page);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(at.x), y: Math.round(at.y) }] });
    await page.waitForTimeout(600);
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    await expect(menu(page)).toBeVisible();
    await expect(readWire(page, 'approvalsSatisfied', 'ReviewRequired').first()).toHaveClass(/menu-opener/);
    await expect(readWire(page, 'approvalsSatisfied', 'ReviewRequired').first()).not.toHaveClass(/selected/);
    await expect(inspector(page)).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toBeHidden();
    await expect(readWire(page, 'approvalsSatisfied', 'ReviewRequired').first()).not.toHaveClass(/menu-opener/);
  });

  test('a long press on a wire a few pixels from a node opens the wire\'s menu, not the node\'s', async ({ app: page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the touch is sent through the Chromium DevTools protocol');
    const id = 'read:approvalsSatisfied>ReviewRequired';
    await showNodes(page, ['fact:approvalsSatisfied', 'rule:ReviewRequired']);
    await wirePoint(page, id); // waits for the routes to settle
    // A point on the wire 6 to 10 px from the nearest node, where the browser aims a touch at the node.
    const at = await page.evaluate(edge => {
      const group = document.querySelector(`.graph-wires [data-edge="${edge}"]`);
      const path = group.querySelector('.wire-hit');
      const matrix = path.getScreenCTM();
      const length = path.getTotalLength();
      const nodes = [...document.querySelectorAll('[data-node]')].map(node => node.getBoundingClientRect());
      const gap = (x, y) => Math.min(...nodes.map(r => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom))));
      for (let step = 0; step <= 400; step++) {
        const p = path.getPointAtLength(length * step / 400);
        const x = p.x * matrix.a + p.y * matrix.c + matrix.e, y = p.x * matrix.b + p.y * matrix.d + matrix.f;
        const distance = gap(x, y);
        if (distance >= 6 && distance <= 10 && document.elementFromPoint(x, y)?.closest('[data-edge]') === group) return { x: Math.round(x), y: Math.round(y) };
      }
      return undefined;
    }, id);
    expect(at).toBeDefined();
    const client = await page.context().newCDPSession(page);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await page.waitForTimeout(600);
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    await expect(menu(page)).toHaveAttribute('aria-label', 'Wire from approvalsSatisfied to ReviewRequired');
    await expect(readWire(page, 'approvalsSatisfied', 'ReviewRequired').first()).toHaveClass(/menu-opener/);
  });
});
