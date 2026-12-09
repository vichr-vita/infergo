// Node positions: the user moves nodes by dragging or with Alt and the arrow
// keys, they are saved in infergo.layout.json beside the rules, they survive a
// reload and a restart, and nothing but Organize moves a node the user has
// placed. Moving never touches a Go file or the history.
const {
  test, expect, bonusNodes, bonusRules, node, ruleNode, factNode, positions, transform, fit, toast, moveTowardCentre, settled, ready, viewAtRest, tier,
  nodesOnScreen, emptySpot,
} = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 90_000 });

/** The saved file's positions, rounded as the page saves them. */
const saved = editor => editor.layout()?.nodes;
const rounded = all => Object.fromEntries(Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, at]) => [key, { x: Math.round(at.x), y: Math.round(at.y) }]));
const gone = (a, b, tolerance = 0) => Object.keys(a).filter(key => Math.abs(a[key].x - b[key].x) > tolerance || Math.abs(a[key].y - b[key].y) > tolerance);

/** Waits until the layout file says what the page holds, which also means the save is done. */
const savedAsShown = async (page, editor) => {
  await expect.poll(async () => JSON.stringify(rounded(saved(editor) ?? {})) === JSON.stringify(rounded(await positions(page)))).toBe(true);
};

test('dragging a rule moves it and its stacked result by the drag distance over the zoom, and saves every position', async ({ app: page, editor }) => {
  const bonus = editor.read('bonus.go'), facts = editor.read('facts.go');
  await fit(page);
  const { k } = await transform(page);
  const before = await positions(page);
  expect(editor.exists('infergo.layout.json')).toBe(false);

  const offset = await moveTowardCentre(page, 'rule:FinalBonus');
  const after = await positions(page);
  expect(after['rule:FinalBonus'].x - before['rule:FinalBonus'].x).toBeCloseTo(offset.x / k, 0);
  expect(after['rule:FinalBonus'].y - before['rule:FinalBonus'].y).toBeCloseTo(offset.y / k, 0);
  // The result stacked under the rule came along at the same offset, and every other node stayed where it was.
  const result = 'fact:finalBonusCents';
  expect(after[result].x - before[result].x).toBe(after['rule:FinalBonus'].x - before['rule:FinalBonus'].x);
  expect(after[result].y - before[result].y).toBe(after['rule:FinalBonus'].y - before['rule:FinalBonus'].y);
  expect(gone({ ...before, 'rule:FinalBonus': after['rule:FinalBonus'], [result]: after[result] }, after)).toEqual([]);

  // Dragging the result itself moves only the result.
  await moveTowardCentre(page, result);
  const detached = await positions(page);
  expect(gone(after, detached)).toEqual([result]);

  // The file appears with every node in it, and the Go files and the history are untouched.
  await savedAsShown(page, editor);
  expect(Object.keys(saved(editor))).toHaveLength(bonusNodes);
  expect(editor.layout().version).toBe(1);
  expect(editor.read('bonus.go')).toBe(bonus);
  expect(editor.read('facts.go')).toBe(facts);
  await expect(page.locator('#undo')).toBeDisabled();
  await expect(toast(page)).toHaveCount(0);
  // Moving a node selects nothing.
  await expect(page.locator('#inspector')).toBeHidden();
});

test('a moved node keeps its place after a reload and after the server is restarted', async ({ app: page, editor }) => {
  await fit(page);
  await moveTowardCentre(page, 'rule:FinalBonus');
  await moveTowardCentre(page, 'fact:active', { x: 70, y: 40 });
  await savedAsShown(page, editor);
  const moved = await positions(page);
  const file = saved(editor);

  await page.reload();
  await expect(page.locator('[data-node]')).toHaveCount(bonusNodes);
  // What was saved is what comes back, and the nodes the user moved are where they were left.
  await expect.poll(async () => gone(file, await positions(page))).toEqual([]);
  expect(gone(moved, await positions(page), 1)).toEqual([]);
  expect(saved(editor)).toEqual(file);

  await editor.restart();
  await page.goto(editor.url);
  await expect(page.locator('[data-node]')).toHaveCount(bonusNodes);
  await expect.poll(async () => gone(file, await positions(page))).toEqual([]);
  expect(saved(editor)).toEqual(file);
});

test('a layout file written by hand is read, and a node it does not name is placed without moving the rest', async ({ page, editor }) => {
  await page.goto(editor.url);
  await ready(page);
  const first = await positions(page);
  const nodes = Object.fromEntries(Object.entries(rounded(first)).filter(([key]) => key !== 'rule:FinalBonus'));
  nodes['rule:TenureAward'] = { x: 4000, y: 3000 };
  editor.writeOutside('infergo.layout.json', `${JSON.stringify({ version: 1, nodes }, null, 1)}\n`);

  await page.reload();
  await expect(page.locator('[data-node]')).toHaveCount(bonusNodes);
  const read = await positions(page);
  expect(read['rule:TenureAward']).toEqual({ x: 4000, y: 3000 });
  expect(gone(nodes, read)).toEqual([]);
  // FinalBonus was not in the file: it got a place, and the file now has it.
  expect(read['rule:FinalBonus']).toBeDefined();
  await expect.poll(() => saved(editor)?.['rule:FinalBonus']).toEqual({ x: Math.round(read['rule:FinalBonus'].x), y: Math.round(read['rule:FinalBonus'].y) });
});

test('Alt and the arrow keys move the focused node 16 units at a time and save it', async ({ app: page, editor }) => {
  await ruleNode(page, 'FinalBonus').focus();
  const before = (await positions(page))['rule:FinalBonus'];
  await page.keyboard.press('Alt+ArrowRight');
  await page.keyboard.press('Alt+ArrowRight');
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Alt+ArrowLeft');
  const after = (await positions(page))['rule:FinalBonus'];
  expect(after.x - before.x).toBe(16);
  expect(after.y - before.y).toBe(16);

  await savedAsShown(page, editor);
  expect(saved(editor)['rule:FinalBonus']).toEqual(rounded({ a: after }).a);
  expect(Object.keys(saved(editor))).toHaveLength(bonusNodes);
  await expect(page.locator('#undo')).toBeDisabled();

  await factNode(page, 'active').focus();
  const fact = (await positions(page))['fact:active'];
  await page.keyboard.press('Alt+ArrowUp');
  expect((await positions(page))['fact:active']).toEqual({ x: fact.x, y: fact.y - 16 });
});

test('a model change moves no node that already has a place', async ({ app: page, editor }) => {
  await fit(page);
  await moveTowardCentre(page, 'rule:FinalBonus');
  await savedAsShown(page, editor);
  const before = await positions(page);
  const file = saved(editor);

  // An outside edit of a rule body: the model is read again.
  editor.editOutside('bonus.go', 'return tenureMonths >= 12', 'return tenureMonths >= 13');
  // The page notes the outside edit as a history entry, which is how a test knows it has been read.
  await expect(page.locator('#undo')).toBeEnabled();
  await settled(page);
  expect(await positions(page)).toEqual(before);

  // A new read, written from the inspector's picker: one more wire, same nodes in the same places.
  await ruleNode(page, 'ReviewRequired').focus();
  await page.keyboard.press('a');
  await page.keyboard.type('financeRequired');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-edge="read:financeRequired>ReviewRequired"]')).toHaveCount(1);
  await settled(page);
  expect(await positions(page)).toEqual(before);
  expect(saved(editor)).toEqual(file);
});

test('moving a node creates no history entry', async ({ app: page, editor }) => {
  await fit(page);
  await moveTowardCentre(page, 'rule:FinalBonus');
  await savedAsShown(page, editor);
  await page.locator('[data-action="history"]').click();
  await expect(page.locator('#history-popover')).toBeVisible();
  await expect(page.locator('#history-popover .history-list > li:not(.history-cursor)')).toHaveCount(0);
  await expect(page.locator('#undo')).toBeDisabled();
});

test('at Fit every rule name is whole and at least 10.5 px tall on screen, in the overview tier', async ({ app: page }) => {
  await fit(page);
  expect(await tier(page)).toBe('overview');
  const labels = await page.locator('[data-node^="rule:"]').evaluateAll(nodes => {
    const view = document.querySelector('[data-drop-zone="canvas"]').getBoundingClientRect();
    return nodes.map(element => {
      const text = element.querySelector('.node-label-text');
      const box = text.getBoundingClientRect();
      return {
        // The label breaks at invisible U+200B points, which are not part of the name.
        name: element.dataset.rule, shown: text.textContent.replaceAll('\u200b', ''), height: box.height,
        // The name is wider than its slim card on screen, and it may overhang it. It must not be cut off at the canvas's edge.
        inside: box.left >= view.left - 0.5 && box.right <= view.right + 0.5 && box.top >= view.top - 0.5 && box.bottom <= view.bottom + 0.5,
      };
    });
  });
  expect(labels).toHaveLength(bonusRules);
  for (const label of labels) {
    expect(label.shown, `${label.name}'s label`).toBe(label.name);
    expect(label.height, `${label.name}'s label height`).toBeGreaterThanOrEqual(10.5);
    expect(label.inside, `${label.name}'s label lies inside the canvas`).toBe(true);
  }
});

test('the view is remembered: after a reload the zoom and the pan are where they were left', async ({ app: page }) => {
  await fit(page);
  await page.locator('[data-action="zoom-in"]').click();
  await page.locator('[data-action="zoom-in"]').click();
  await page.mouse.move(700, 500);
  await page.mouse.wheel(120, 80);
  const left = await viewAtRest(page);
  expect(left.k).toBeGreaterThan(0.6);
  const tierBefore = await tier(page);
  // The page keeps the view a moment after it stops moving: wait until storage holds this one.
  await expect.poll(() => page.evaluate(() => {
    const key = Object.keys(localStorage).find(name => name.startsWith('infergo.view:'));
    return key && JSON.parse(localStorage.getItem(key));
  })).toEqual(expect.objectContaining({ k: expect.closeTo(left.k, 3), x: expect.closeTo(left.x, 0), y: expect.closeTo(left.y, 0) }));

  await page.reload();
  await ready(page);
  await expect.poll(async () => {
    const now = await transform(page);
    return Math.max(Math.abs(now.k - left.k) * 1000, Math.abs(now.x - left.x), Math.abs(now.y - left.y));
  }).toBeLessThan(1);
  expect(await tier(page)).toBe(tierBefore);
});

test('a layout that puts one node far from the rest still opens on a view that shows nodes', async ({ page, editor }) => {
  // Fit to this graph would be far below the detail tier, so the first view is Actual size at the left end.
  await page.goto(editor.url);
  await ready(page);
  const nodes = Object.fromEntries(Object.entries(rounded(await positions(page))).filter(([key]) => key !== 'rule:TenureAward'));
  nodes['rule:TenureAward'] = { x: 60000, y: 40000 };
  editor.writeOutside('infergo.layout.json', `${JSON.stringify({ version: 1, nodes }, null, 1)}\n`);
  await page.evaluate(() => localStorage.clear());

  await page.reload();
  await ready(page);
  const shown = () => page.evaluate(() => {
    const view = document.querySelector('[data-drop-zone="canvas"]').getBoundingClientRect();
    return [...document.querySelectorAll('[data-node]')].filter(element => {
      const box = element.getBoundingClientRect();
      return box.right > view.left && box.left < view.right && box.bottom > view.top && box.top < view.bottom;
    }).length;
  });
  await expect.poll(shown).toBeGreaterThan(0);
  expect((await viewAtRest(page)).k).toBeCloseTo(1, 3);
});

test('the first view with nothing remembered is Actual size in the detail tier with nodes in view, and Fit then shows every node', async ({ page, editor }) => {
  // A new browser context starts with empty storage, so nothing is remembered for this ruleset.
  await page.goto(editor.url);
  await ready(page);
  const first = await viewAtRest(page);
  expect(first.k).toBeCloseTo(1, 3);
  expect(await tier(page)).toBe('detail');
  // The bonus ruleset at 1440 x 900 is wider than the canvas at that zoom: the flow starts in view and the right end does not.
  const shown = await nodesOnScreen(page);
  expect(shown.length).toBeGreaterThan(0);
  expect(shown.length).toBeLessThan(bonusNodes);

  await fit(page);
  expect(await tier(page)).toBe('overview');
  expect(await nodesOnScreen(page, { whole: true })).toHaveLength(bonusNodes);
});

test('at zoom 0.8, the first zoom of the detail tier, every node name is at least 9.5 px tall on screen', async ({ app: page }) => {
  // Zoom out once from the first view, which is Actual size: one step is 1 / 1.25.
  await viewAtRest(page);
  await page.locator('[data-action="zoom-out"]').click();
  await expect.poll(async () => (await transform(page)).k).toBeCloseTo(0.8, 3);
  expect(await tier(page)).toBe('detail');
  const { k } = await viewAtRest(page);
  const names = await page.locator('[data-node] .node-name').evaluateAll(elements => elements.map(element => {
    const style = getComputedStyle(element);
    return { node: element.closest('[data-node]').dataset.node, size: parseFloat(style.fontSize), visible: style.visibility === 'visible' };
  }));
  expect(names).toHaveLength(bonusNodes);
  for (const { node: key, size, visible } of names) {
    expect(visible, `${key}'s name shows`).toBe(true);
    expect(size * k, `${key}'s name on screen`).toBeGreaterThanOrEqual(9.5);
  }
});

test('at Fit, pointing at a rule names the facts it reads and produces, and pointing at a fact names it', async ({ app: page }) => {
  await fit(page);
  expect(await tier(page)).toBe('overview');
  const named = () => page.locator('[data-node].named').evaluateAll(nodes => nodes.map(element => element.dataset.node).sort());
  expect(await named()).toEqual([]);

  const ids = await page.locator('[data-edge]').evaluateAll(edges => edges.map(edge => edge.dataset.edge));
  const reads = ids.filter(id => id.startsWith('read:') && id.endsWith('>FinalBonus')).map(id => `fact:${id.slice('read:'.length, id.indexOf('>'))}`);
  const results = ids.filter(id => id.startsWith('produce:FinalBonus>')).map(id => `fact:${id.slice(id.indexOf('>') + 1)}`);
  expect(reads.length + results.length).toBeGreaterThan(1);

  await ruleNode(page, 'FinalBonus').hover();
  await expect.poll(named).toEqual([...reads, ...results].sort());
  await expect(ruleNode(page, 'FinalBonus')).toHaveClass(/showing/);
  for (const key of reads) await expect(node(page, key).locator('.node-label')).toBeVisible();

  // Pointing at empty canvas lets the names go, after the short linger.
  const empty = await emptySpot(page);
  await page.mouse.move(empty.x, empty.y);
  await expect.poll(named).toEqual([]);
  await expect(ruleNode(page, 'FinalBonus')).not.toHaveClass(/showing/);

  // An input has no rule above it: pointing at it names it, and only it.
  await factNode(page, 'tenureMonths').hover();
  await expect.poll(named).toEqual(['fact:tenureMonths']);
  await expect(factNode(page, 'tenureMonths').locator('.node-label')).toHaveText('tenureMonths');
});
