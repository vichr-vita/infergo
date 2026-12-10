// The page around the canvas: it fits every width, shows no sentences at rest,
// explains controls with tooltips instead of title attributes, and has a keys
// dialog and a Find field.
const { test, expect, ruleNode, factNode, node, expectFits, inspect, fit, toast, settled, nodeBoxes, viewAtRest, ready, nodesOnScreen, nameField, bonusNodes, tier, emptySpot } = require('./editor-fixture.cjs');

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
  await expect(page.locator('#topbar')).toHaveText(/^\s*bonus\s*bonus\.go\s*facts\.go\s*$/, { useInnerText: true });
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
  // Nodes carry tooltips too, so leave for canvas that no node covers.
  const empty = await emptySpot(page);
  await page.mouse.move(empty.x, empty.y);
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

test('Find counts its matches, Enter and Shift+Enter step through them, and Esc puts focus on the current match', async ({ app: page }) => {
  const count = page.locator('#find-count');
  const current = page.locator('[data-node][data-find-current]');
  const matching = (await page.locator('[data-node]').evaluateAll(nodes => nodes.map(element => ({
    key: element.dataset.node,
    tip: element.dataset.tip ?? '',
  })))).filter(({ key, tip }) => `${key.slice(key.indexOf(':') + 1)} ${tip}`.toLowerCase().includes('tenure')).map(({ key }) => key);
  expect(matching.length).toBeGreaterThan(2);
  const total = matching.length;

  await expect(count).toHaveText('');
  await page.locator('#graph-root').focus();
  await page.keyboard.press('/');
  await page.keyboard.type('tenure');
  await expect(count).toHaveText(new RegExp(`^1/${total}$`));
  await expect(current).toHaveCount(1);
  const first = await current.getAttribute('data-node');
  expect(matching).toContain(first);

  // Enter steps forward through every match once and wraps; each step moves the mark.
  const seen = [first];
  for (let step = 2; step <= total; step++) {
    await page.keyboard.press('Enter');
    await expect(count).toHaveText(`${step}/${total}`);
    await expect(current).toHaveCount(1);
    seen.push(await current.getAttribute('data-node'));
  }
  expect([...seen].sort()).toEqual([...matching].sort());
  await page.keyboard.press('Enter');
  await expect(count).toHaveText(`1/${total}`);
  await expect(current).toHaveAttribute('data-node', first);

  // Shift+Enter steps back, wrapping to the last match.
  await page.keyboard.press('Shift+Enter');
  await expect(count).toHaveText(`${total}/${total}`);
  await expect(current).toHaveAttribute('data-node', seen.at(-1));
  await page.keyboard.press('Shift+Enter');
  await expect(count).toHaveText(`${total - 1}/${total}`);
  const target = await current.getAttribute('data-node');

  // Esc closes Find and leaves focus on the node it was on, so the keyboard carries on from there.
  await page.keyboard.press('Escape');
  await expect(page.locator('#find')).toBeHidden();
  await expect(node(page, target)).toBeFocused();
  await expect(current).toHaveCount(0);

  // No match: the count says so, and nothing is marked.
  await page.keyboard.press('/');
  await page.keyboard.type('nothing matches this');
  await expect(count).toHaveText('0');
  await expect(current).toHaveCount(0);
});

test.describe('a node selected under a bottom sheet', () => {
  test.use({ viewport: { width: 600, height: 800 } });

  test('is brought fully above the sheet', async ({ app: page }) => {
    // Zoomed in from Fit and panned so the graph reaches the bottom of the canvas, take the lowest rule in view: the sheet will open over it.
    await fit(page);
    await page.locator('[data-action="zoom-in"]').click();
    await page.locator('[data-action="zoom-in"]').click();
    await viewAtRest(page);
    const area = await page.locator('[data-drop-zone="canvas"]').boundingBox();
    const lowestBottom = await page.evaluate(() => Math.max(...[...document.querySelectorAll('[data-node^="rule:"]')].map(element => element.getBoundingClientRect().bottom)));
    // Bring the lowest rule down to the bottom of the canvas, with the wheel, which pans.
    const room = area.y + area.height - 60 - lowestBottom;
    if (room !== 0) {
      await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
      await page.mouse.wheel(0, -room);
    }
    await viewAtRest(page);
    const lowest = await page.evaluate(() => {
      const view = document.querySelector('[data-drop-zone="canvas"]').getBoundingClientRect();
      const inside = [...document.querySelectorAll('[data-node^="rule:"]')]
        .map(element => ({ key: element.dataset.node, box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.left >= view.left && box.right <= view.right && box.bottom <= view.bottom && box.top >= view.top);
      return inside.sort((a, b) => b.box.bottom - a.box.bottom)[0]?.key;
    });
    expect(lowest).toBeDefined();
    const before = (await nodeBoxes(page))[lowest];
    await node(page, lowest).focus();
    await page.keyboard.press(' ');
    await expect(page.locator('#inspector')).toHaveAttribute('data-kind', 'rule');
    const sheet = await page.locator('#inspector').boundingBox();
    expect(sheet.y + sheet.height).toBeGreaterThan(780);
    expect(before.y + before.height, 'the sheet covers the node until the canvas moves it').toBeGreaterThan(sheet.y + 10);

    // The canvas glides the node clear of the sheet, and keeps it inside the canvas.
    const view = await page.locator('[data-drop-zone="canvas"]').boundingBox();
    await expect.poll(async () => {
      const box = (await nodeBoxes(page))[lowest];
      return box.y + box.height <= sheet.y + 0.5 && box.y >= view.y - 0.5 && box.x >= view.x - 0.5 && box.x + box.width <= view.x + view.width + 0.5;
    }).toBe(true);
  });
});

test('no tooltip shows after a press or while a fact is held, and one needs the pointer to enter an element after a release', async ({ app: page }) => {
  const tip = page.locator('.tooltip');
  const zoomIn = page.locator('[data-action="zoom-in"]');
  const organize = page.locator('[data-action="organize"]');
  // The tooltip needs a rest of 400 ms; a tooltip that must not appear is given longer than that.
  const rest = () => page.waitForTimeout(600);

  await zoomIn.hover();
  await expect(tip).toBeVisible();
  await page.mouse.down();
  await expect(tip).toBeHidden();
  await page.mouse.up();
  await rest();
  await expect(tip).toBeHidden();
  // Entering another element shows its tooltip again.
  await organize.hover();
  await expect(tip).toContainText('Organize');

  // A held fact: the tooltips of controls stay away until it is put down.
  await page.mouse.move(700, 500);
  await expect(tip).toBeHidden();
  await factNode(page, 'financeRequired').focus();
  await page.keyboard.press('w');
  await expect(page.locator('#announcer')).toContainText('Holding financeRequired');
  await organize.hover();
  await rest();
  await expect(tip).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(factNode(page, 'financeRequired')).toBeFocused();
  await page.mouse.move(700, 500);
  await organize.hover();
  await expect(tip).toContainText('Organize');
});

test('on a fresh load, before anything is clicked, 0 fits the graph and N opens the new rule form', async ({ page, editor }) => {
  await page.goto(editor.url);
  await ready(page);
  // Nothing has focus: the keys land on the page itself.
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

  await page.keyboard.press('0');
  await expect(page.locator('#graph-root')).toBeFocused();
  await expect.poll(async () => (await nodesOnScreen(page, { whole: true })).length).toBe(bonusNodes);
  expect(await tier(page)).toBe('overview');

  await page.keyboard.press('Escape');
  await page.locator('body').evaluate(() => document.activeElement.blur());
  await page.keyboard.press('n');
  await expect(nameField(page)).toBeFocused();
  await expect(page.locator('.placeholder-rule:not(.graph-ghost)')).toBeVisible();
});

test('on a fresh load the first arrow key, with nothing focused, goes to the top-left input in view', async ({ page, editor }) => {
  await page.goto(editor.url);
  await ready(page);
  await viewAtRest(page);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  // Where the flow starts: the topmost input in the leftmost column of inputs on screen (within 80 canvas units of it).
  const { k } = await viewAtRest(page);
  const expected = await page.locator('[data-node][data-kind="input"]').evaluateAll((nodes, column) => {
    const view = document.querySelector('[data-drop-zone="canvas"]').getBoundingClientRect();
    const seen = nodes.map(element => ({ key: element.dataset.node, box: element.getBoundingClientRect() }))
      .filter(({ box }) => box.right > view.left && box.left < view.right && box.bottom > view.top && box.top < view.bottom);
    const left = Math.min(...seen.map(({ box }) => box.left));
    return seen.filter(({ box }) => box.left <= left + column).sort((a, b) => a.box.top - b.box.top)[0].key;
  }, 80 * k);

  await page.keyboard.press('ArrowRight');
  await expect(node(page, expected)).toBeFocused();
});
