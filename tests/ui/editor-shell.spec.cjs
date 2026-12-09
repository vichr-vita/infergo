// The page around the canvas: it fits every width, shows no sentences at rest,
// explains controls with tooltips instead of title attributes, and has a keys
// dialog and a Find field.
const { test, expect, ruleNode, node, expectFits, inspect, fit, toast, settled } = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 60_000 });

const sizes = [
  { width: 320, height: 640 },
  { width: 700, height: 900 },
  { width: 1440, height: 900 },
];

for (const { width, height } of sizes) {
  test.describe(`${width} × ${height}`, () => {
    test.use({ viewport: { width, height } });

    test(`the page does not scroll sideways, and the top bar is one row`, async ({ app: page }) => {
      await expectFits(page);
      const bar = await page.locator('#topbar').boundingBox();
      expect(bar.height).toBeLessThanOrEqual(56);
      // Nothing in the top bar sits below its first row or past the window's right edge.
      const stray = await page.locator('#topbar *').evaluateAll(elements => elements
        .filter(element => element.getClientRects().length)
        .map(element => ({ tag: element.tagName, id: element.id, box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.width && (box.bottom > 56 || box.right > window.innerWidth + 0.5)));
      expect(stray).toEqual([]);

      // Select a rule from the keyboard, so the inspector opens, and check the page still fits.
      await ruleNode(page, 'FinalBonus').focus();
      await page.keyboard.press(' ');
      await expect(page.locator('#inspector')).toHaveAttribute('data-kind', 'rule');
      await expectFits(page);
      const inspector = await page.locator('#inspector').boundingBox();
      if (width <= 700) {
        // A bottom sheet: it ends at the bottom of the window and takes at most half of it.
        expect(Math.abs(inspector.y + inspector.height - height)).toBeLessThanOrEqual(2);
        expect(inspector.height).toBeLessThanOrEqual(height / 2 + 1);
        expect(inspector.width).toBeGreaterThanOrEqual(width - 2);
      } else {
        // A panel at the right of the canvas, from the top bar down.
        expect(Math.abs(inspector.x + inspector.width - width)).toBeLessThanOrEqual(2);
        expect(inspector.height).toBeGreaterThan(height / 2);
      }
      await page.locator('[data-action="problems"]').click();
      await expectFits(page);
    });
  });
}

test('at 320 px a rule with a very long name still fits', async ({ page, editor }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const long = 'AnUnusuallyLongRuleNameThatWouldNotFitOnAPhoneWithoutWrapping';
  editor.editOutside('bonus.go', 'func TenureAward(tenureMonths uint16) (tenureAwardCents uint64)', `func ${long}(tenureMonths uint16) (${long.replace(/^./, 'a')}Cents uint64)`);
  editor.editOutside('bonus.go', '// TenureAward adds 50,000 cents', `// ${long} ${'adds a lot of words to the requirement '.repeat(6)}\n// TenureAward adds 50,000 cents`);
  await page.goto(editor.url);
  await expect(ruleNode(page, long)).toBeAttached();
  await ruleNode(page, long).focus();
  await page.keyboard.press(' ');
  await expect(page.locator('#inspector')).toHaveAttribute('data-kind', 'rule');
  await expectFits(page);
});

test('at rest the page shows no sentence: outside the nodes, no element has long visible text', async ({ app: page }) => {
  await expect(page.locator('#inspector')).toBeHidden();
  const wordy = await page.evaluate(() => [...document.querySelectorAll('body *')]
    .filter(element => !element.closest('[data-node]') && element.checkVisibility())
    .filter(element => { const box = element.getBoundingClientRect(); return box.width > 1 && box.height > 1; })
    .map(element => ({ tag: element.tagName, id: element.id, text: [...element.childNodes].filter(child => child.nodeType === Node.TEXT_NODE).map(child => child.textContent.trim()).join(' ') }))
    .filter(({ text }) => text.length > 30));
  expect(wordy).toEqual([]);
  // What the top bar says at rest is the package and the file names, and the page keeps no status line.
  await expect(page.locator('#topbar')).toHaveText(/^\s*bonus\s*bonus\.go, facts\.go\s*$/, { useInnerText: true });
  await expect(toast(page)).toHaveCount(0);
  await expect(page.locator('#status, #summary, #hint')).toHaveCount(0);
});

test('hovering a control shows a tooltip with its name, and no element carries a title attribute', async ({ app: page }) => {
  const organize = page.locator('[data-action="organize"]');
  await organize.hover();
  const tip = page.locator('.tooltip');
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('Organize');

  await page.locator('[data-palette="rule"]').hover();
  await expect(tip).toContainText('New rule');
  await expect(tip).toContainText('N');
  await page.mouse.move(700, 500);
  await expect(tip).toBeHidden();

  // The attribute shows a browser tooltip the page does not draw, so it is never used: not at rest, nor with the panel and popovers open.
  const titled = () => page.evaluate(() => [...document.querySelectorAll('[title]')].map(element => `${element.tagName}#${element.id}`));
  expect(await titled()).toEqual([]);
  await inspect(page, 'rule:FinalBonus');
  await page.locator('[data-action="problems"]').click();
  expect(await titled()).toEqual([]);
  await page.keyboard.press('Escape');
  await page.locator('[data-action="history"]').click();
  expect(await titled()).toEqual([]);
});

test('? opens the keys dialog and Esc closes it', async ({ app: page }) => {
  await expect(page.locator('#keys')).toBeHidden();
  await page.locator('#graph-root').focus();
  await page.keyboard.press('?');
  await expect(page.locator('#keys')).toBeVisible();
  await expect(page.locator('#keys')).toContainText('New rule');
  await page.keyboard.press('Escape');
  await expect(page.locator('#keys')).toBeHidden();

  await page.locator('[data-action="keys"]').click();
  await expect(page.locator('#keys')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#keys')).toBeHidden();
});

test('Find dims what does not match, and Esc clears it and puts the field away', async ({ app: page }) => {
  await expect(page.locator('#find')).toBeHidden();
  await page.locator('#graph-root').focus();
  await page.keyboard.press('/');
  await expect(page.locator('#find')).toBeVisible();
  await expect(page.locator('#find')).toBeFocused();
  await page.keyboard.type('tenure');
  await expect(ruleNode(page, 'TenureAward')).not.toHaveClass(/dim/);
  await expect(ruleNode(page, 'FinalBonus')).toHaveClass(/dim/);

  await page.keyboard.press('Escape');
  await expect(page.locator('#find')).toBeHidden();
  await expect(ruleNode(page, 'FinalBonus')).not.toHaveClass(/dim/);

  // Ctrl+F opens it too, and the button.
  await page.keyboard.press('Control+f');
  await expect(page.locator('#find')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.locator('[data-action="find"]').click();
  await expect(page.locator('#find')).toBeFocused();
});

test('Fit shows every node and the zoom buttons change the zoom', async ({ app: page }) => {
  await fit(page);
  const view = await page.locator('[data-drop-zone="canvas"]').boundingBox();
  const boxes = await page.locator('[data-node]').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
  for (const box of boxes) {
    expect(box.left).toBeGreaterThanOrEqual(view.x - 1);
    expect(box.right).toBeLessThanOrEqual(view.x + view.width + 1);
    expect(box.top).toBeGreaterThanOrEqual(view.y - 1);
    expect(box.bottom).toBeLessThanOrEqual(view.y + view.height + 1);
  }
  const k = await page.evaluate(() => window.infergoCanvas.transform().k);
  await page.locator('[data-action="zoom-in"]').click();
  await expect.poll(() => page.evaluate(() => window.infergoCanvas.transform().k)).toBeGreaterThan(k);
  await page.locator('[data-action="zoom-out"]').click();
  await page.locator('[data-action="zoom-out"]').click();
  await expect.poll(() => page.evaluate(() => window.infergoCanvas.transform().k)).toBeLessThanOrEqual(k + 0.001);
  await expect(node(page, 'rule:FinalBonus')).toHaveCount(1);
  await settled(page);
});
