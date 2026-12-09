// Node positions: the user moves nodes by dragging or with Alt and the arrow
// keys, they are saved in infergo.layout.json beside the rules, they survive a
// reload and a restart, and nothing but Organize moves a node the user has
// placed. Moving never touches a Go file or the history.
const {
  test, expect, bonusNodes, bonusRules, node, ruleNode, factNode, positions, transform, fit, toast, moveTowardCentre, settled, ready, viewAtRest, tier,
  nodesOnScreen, emptySpot, nodeBoxesAtRest, overlappingBoxes,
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

test('at Fit every rule shows its name at least 10.5 px tall inside the canvas, whole unless shortened as the last resort', async ({ app: page }) => {
  await fit(page);
  expect(await tier(page)).toBe('overview');
  await nodeBoxesAtRest(page);
  const { k } = await transform(page);
  const names = await page.locator('[data-node^="rule:"]').evaluateAll(nodes => {
    const view = document.querySelector('[data-drop-zone="canvas"]').getBoundingClientRect();
    return nodes.map(element => {
      const name = element.querySelector('.node-name');
      const card = element.getBoundingClientRect(), box = name.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(name);
      const text = range.getBoundingClientRect();
      return {
        rule: element.dataset.rule, shown: name.textContent, size: parseFloat(getComputedStyle(name).fontSize),
        visible: getComputedStyle(name).visibility === 'visible', shortened: element.classList.contains('shortened'), tip: element.dataset.tip ?? '',
        // A whole name lies inside its card; a shortened one ends in an ellipsis at the card's padding.
        whole: text.left >= card.left - 0.5 && text.right <= card.right + 0.5 && text.top >= card.top - 0.5 && text.bottom <= card.bottom + 0.5,
        room: box.width, wide: text.width,
        inside: card.left >= view.left - 0.5 && card.right <= view.right + 0.5 && card.top >= view.top - 0.5 && card.bottom <= view.bottom + 0.5,
      };
    });
  });
  expect(names).toHaveLength(bonusRules);
  for (const name of names) {
    expect(name.shown, `${name.rule}'s name`).toBe(name.rule);
    expect(name.visible, `${name.rule}'s name shows`).toBe(true);
    expect(name.size * k, `${name.rule}'s name on screen`).toBeGreaterThanOrEqual(10.5);
    expect(name.inside, `${name.rule}'s card lies inside the canvas`).toBe(true);
    if (!name.shortened) {
      expect(name.whole, `${name.rule}'s name is whole`).toBe(true);
      continue;
    }
    // Shortened, it still shows most of the name, and the tooltip names the rule.
    expect(name.room / name.wide, `${name.rule} shows at least half its name`).toBeGreaterThanOrEqual(0.5);
    expect(name.tip.startsWith(name.rule), `${name.rule}'s tooltip names it`).toBe(true);
  }
  // Shortening is the last resort, so it stays rare. How many names need it depends on the font's widths
  // (two with DejaVu Sans, the Ubuntu CI runner's sans-serif, fewer with narrower fonts); a tenth of the rules is the bound.
  expect(names.filter(name => name.shortened).length).toBeLessThanOrEqual(Math.floor(bonusRules / 10));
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

test('at zoom 0.8, one step out from the first view, every rule name and every fact name that shows is at least 9.5 px tall on screen', async ({ app: page }) => {
  // Zoom out once from the first view, which is Actual size: one step is 1 / 1.25.
  await viewAtRest(page);
  await page.locator('[data-action="zoom-out"]').click();
  await expect.poll(async () => (await transform(page)).k).toBeCloseTo(0.8, 3);
  expect(await tier(page)).toBe('overview');
  const { k } = await viewAtRest(page);
  await nodeBoxesAtRest(page);
  const names = await page.locator('[data-node] .node-name').evaluateAll(elements => elements.map(element => {
    const style = getComputedStyle(element);
    return { node: element.closest('[data-node]').dataset.node, size: parseFloat(style.fontSize), visible: style.visibility === 'visible' };
  }));
  expect(names).toHaveLength(bonusNodes);
  for (const { node: key, size, visible } of names) {
    // Every rule is named; a fact shows its name where it fits, else it is a plain pill.
    if (key.startsWith('rule:')) expect(visible, `${key}'s name shows`).toBe(true);
    if (visible) expect(size * k, `${key}'s name on screen`).toBeGreaterThanOrEqual(9.5);
  }
});

test('a resting wire shows its two ends as straight stubs, each ending in a dot at least 8 px clear of every other node', async ({ app: page }) => {
  // The first view is Actual size; long wires there rest as their ends.
  await viewAtRest(page);
  await page.mouse.move(2, 2);
  await nodeBoxesAtRest(page);
  const ends = await page.locator('.graph-wires .wire.long').evaluateAll(groups => groups.map(group => {
    const shown = part => getComputedStyle(group.querySelector(part)).display !== 'none';
    const matrix = group.querySelector('.wire-ends').getScreenCTM();
    const screen = (x, y) => ({ x: x * matrix.a + y * matrix.c + matrix.e, y: x * matrix.b + y * matrix.d + matrix.f });
    const numbers = path => [...group.querySelector(path).getAttribute('d').matchAll(/-?[\d.]+/g)].map(Number);
    const stubs = numbers('.wire-ends'), dots = numbers('.wire-dots');
    return {
      edge: group.dataset.edge, line: shown('.wire-line'), ends: shown('.wire-ends'), dots: shown('.wire-dots'),
      // "M x1,y1 L x2,y2 M x3,y3 L x4,y4": two segments; the dots are each segment's far end.
      segments: [[screen(stubs[0], stubs[1]), screen(stubs[2], stubs[3])], [screen(stubs[4], stubs[5]), screen(stubs[6], stubs[7])]],
      marks: [screen(dots[0], dots[1]), screen(dots[4], dots[5])],
    };
  }));
  expect(ends.length).toBeGreaterThan(0);
  const boxes = await nodeBoxesAtRest(page);
  const ownNodes = edge => {
    const [kind, rest] = edge.split(':');
    const [first, second] = rest.split('>');
    return kind === 'read' ? [`fact:${first}`, `rule:${second}`] : [`rule:${first}`, `fact:${second}`];
  };
  const distance = (point, box) => Math.hypot(Math.max(box.x - point.x, 0, point.x - box.x - box.width), Math.max(box.y - point.y, 0, point.y - box.y - box.height));
  for (const end of ends) {
    expect([end.line, end.ends, end.dots], `${end.edge} rests as its ends`).toEqual([false, true, true]);
    for (const [from, to] of end.segments) expect(Math.abs(from.y - to.y), `${end.edge}'s stubs are level`).toBeLessThan(0.5);
    const own = ownNodes(end.edge);
    for (const [key, box] of Object.entries(boxes)) {
      if (own.includes(key)) continue;
      // The dot is 3 px across: its centre stays 9.5 px from the box, so its edge is 8 px clear.
      for (const mark of end.marks) expect(distance(mark, box), `${end.edge}'s dot is clear of ${key}`).toBeGreaterThanOrEqual(9);
    }
  }
});

test('at Fit, pointing at a rule names those of its facts whose names have room, over no other node, and pointing at a fact names it', async ({ app: page }) => {
  await fit(page);
  expect(await tier(page)).toBe('overview');
  const named = () => page.locator('[data-node].named').evaluateAll(nodes => nodes.map(element => element.dataset.node).sort());
  expect(await named()).toEqual([]);

  const ids = await page.locator('[data-edge]').evaluateAll(edges => edges.map(edge => edge.dataset.edge));
  const reads = ids.filter(id => id.startsWith('read:') && id.endsWith('>FinalBonus')).map(id => `fact:${id.slice('read:'.length, id.indexOf('>'))}`);
  const results = ids.filter(id => id.startsWith('produce:FinalBonus>')).map(id => `fact:${id.slice(id.indexOf('>') + 1)}`);
  expect(reads.length + results.length).toBeGreaterThan(1);

  await ruleNode(page, 'FinalBonus').hover();
  await expect(ruleNode(page, 'FinalBonus')).toHaveClass(/showing/);
  await expect.poll(async () => (await named()).length).toBeGreaterThan(0);
  const shown = await named();
  const wired = [...reads, ...results];
  expect(shown.filter(key => !wired.includes(key)), 'only its own facts are named').toEqual([]);
  for (const key of shown) await expect(node(page, key).locator('.node-name')).toBeVisible();
  // A name shown for the rule's sake never lies over another node, once the looks around it are decided.
  expect(overlappingBoxes(await nodeBoxesAtRest(page))).toEqual([]);

  // Pointing at empty canvas lets the names go, after the short linger.
  const empty = await emptySpot(page);
  await page.mouse.move(empty.x, empty.y);
  await expect.poll(named).toEqual([]);
  await expect(ruleNode(page, 'FinalBonus')).not.toHaveClass(/showing/);

  // An input has no rule above it: pointing at it names it, and only it.
  await factNode(page, 'tenureMonths').hover();
  await expect.poll(named).toEqual(['fact:tenureMonths']);
  await expect(factNode(page, 'tenureMonths').locator('.node-name')).toBeVisible();
  await expect(factNode(page, 'tenureMonths').locator('.node-name')).toHaveText('tenureMonths');
});

test('a rule pointed at while Fit settles names its facts again once the looks are decided, over no other node', async ({ app: page }) => {
  // The pointer reaches the rule in the same task as the Fit press, before the overview's looks for the new zoom exist.
  await page.evaluate(() => {
    document.querySelector('[data-action="fit"]').click();
    document.querySelector('[data-node="rule:FinalBonus"]').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
  });
  await expect(ruleNode(page, 'FinalBonus')).toHaveClass(/showing/);
  expect(overlappingBoxes(await nodeBoxesAtRest(page))).toEqual([]);
});
