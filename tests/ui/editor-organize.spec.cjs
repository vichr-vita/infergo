// Organize: the one button that moves nodes the user has placed. It lays the
// graph out left to right, saves the result, and its toast offers Undo, which
// puts every node back where it was.
const { test, expect, bonusNodes, positions, fit, toast, moveTowardCentre, nodeBoxesAtRest, overlappingBoxes, zoomTo, transform, viewAtRest, node, tier, centre } = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 90_000 });

const rounded = all => Object.fromEntries(Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, at]) => [key, { x: Math.round(at.x), y: Math.round(at.y) }]));

/** Keys of the nodes that sit in a different place in `b` than in `a`. */
const moved = (a, b) => Object.keys(a).filter(key => a[key].x !== b[key].x || a[key].y !== b[key].y);

/** Waits until the page and the layout file agree, which is when an animated move and its save are both done. */
async function settledAs(page, editor) {
  await expect.poll(async () => JSON.stringify(rounded(editor.layout()?.nodes ?? {})) === JSON.stringify(rounded(await positions(page)))).toBe(true);
  return positions(page);
}

/**
 * Presses Organize and returns the positions once its move is saved. The page
 * and the file still agree on the old places until the first frame of the move,
 * which headless WebKit can draw late, so it waits for the file to change first.
 * Each test calls it on a page whose nodes Organize is bound to move.
 */
async function organize(page, editor) {
  const fileBefore = JSON.stringify(editor.layout() ?? null);
  await page.locator('[data-action="organize"]').click();
  await expect(toast(page)).toContainText('Organized');
  await expect.poll(() => JSON.stringify(editor.layout() ?? null)).not.toBe(fileBefore);
  return settledAs(page, editor);
}

/** Every wire of the page, as { from, to } node keys: a read goes fact to rule, a result rule to fact. */
const wires = page => page.locator('[data-edge]').evaluateAll(edges => edges.map(edge => {
  const [kind, rest] = edge.dataset.edge.split(':');
  const [first, second] = rest.split('>');
  return kind === 'read' ? { from: `fact:${first}`, to: `rule:${second}` } : { from: `rule:${first}`, to: `fact:${second}` };
}));

test('Organize rearranges the nodes, saves them, and its Undo puts every node back, on screen and in the file', async ({ app: page, editor }) => {
  await fit(page);
  await moveTowardCentre(page, 'rule:FinalBonus');
  await moveTowardCentre(page, 'rule:TenureAward', { x: 50, y: 70 });
  const before = await settledAs(page, editor);
  const fileBefore = editor.layout();
  const bonus = editor.read('bonus.go');

  const organized = await organize(page, editor);
  const undo = toast(page).locator('[data-action="toast-action"]');
  await expect(undo).toHaveText('Undo');
  expect(moved(before, organized).length).toBeGreaterThan(0);
  expect(Object.keys(editor.layout().nodes)).toHaveLength(bonusNodes);
  expect(editor.read('bonus.go')).toBe(bonus);
  // Organize is not a Go change: it has no history entry.
  await expect(page.locator('#undo')).toBeDisabled();

  await undo.click();
  // The nodes glide back over 200 ms, then the file is saved again.
  await expect.poll(() => positions(page)).toEqual(before);
  await expect.poll(() => editor.layout()).toEqual(fileBefore);
});

test('Organize on a fresh page saves the layout file for the first time', async ({ app: page, editor }) => {
  expect(editor.exists('infergo.layout.json')).toBe(false);
  await organize(page, editor);
  expect(Object.keys(editor.layout().nodes)).toHaveLength(bonusNodes);
});

test('after Organize every producer is left of its readers, and no two drawn nodes overlap at Fit or at 0.6', async ({ app: page, editor }) => {
  await fit(page);
  // Scramble two nodes so the result is not just the layout the page opened with.
  await moveTowardCentre(page, 'rule:FinalBonus');
  await moveTowardCentre(page, 'rule:CappedBonus', { x: 60, y: 50 });
  await settledAs(page, editor);

  const all = await organize(page, editor);

  for (const { from, to } of await wires(page)) {
    expect(all[from].x, `${from} is left of ${to}`).toBeLessThan(all[to].x);
  }

  // Below the detail floor cards and pills grow to hold their names; read the boxes once the drawing is at rest.
  await fit(page);
  const boxes = await nodeBoxesAtRest(page);
  expect(Object.keys(boxes)).toHaveLength(bonusNodes);
  expect(overlappingBoxes(boxes)).toEqual([]);
  await zoomTo(page, 0.6);
  expect(overlappingBoxes(await nodeBoxesAtRest(page))).toEqual([]);
});

test('after Organize, at Fit every input shows its name, whole or shortened to at least six characters', async ({ app: page, editor }) => {
  await organize(page, editor);
  await fit(page);
  await nodeBoxesAtRest(page);
  const inputs = await page.locator('[data-node][data-kind="input"]').evaluateAll(nodes => nodes.map(element => {
    const name = element.querySelector('.node-name');
    const box = element.getBoundingClientRect(), text = name.getBoundingClientRect();
    // Names are monospace: the characters that show are the name's room over one character's width, the ellipsis included.
    const char = name.scrollWidth / element.dataset.fact.length;
    return {
      fact: element.dataset.fact, visible: getComputedStyle(name).visibility === 'visible',
      shortened: element.classList.contains('shortened'), shown: Math.floor((name.clientWidth + 0.5) / char) - 1,
      inside: text.left >= box.left - 0.5 && text.right <= box.right + 0.5,
    };
  }));
  expect(inputs).toHaveLength(14);
  for (const input of inputs) {
    expect(input.visible, `${input.fact} is named`).toBe(true);
    if (input.shortened) expect(input.shown, `${input.fact} shows at least six characters`).toBeGreaterThanOrEqual(6);
    else expect(input.inside, `${input.fact}'s whole name lies inside its pill`).toBe(true);
  }
});

test('Organize stacks each rule\'s results under it, indented, and Fit stays readable in the overview tier', async ({ app: page, editor }) => {
  const all = await organize(page, editor);
  await fit(page);

  // A fact with one producer is stacked under it: indented 16 units from the rule's left edge, wholly below the card.
  const produced = await page.locator('[data-edge^="produce:"]').evaluateAll(edges => edges.map(edge => edge.dataset.edge.slice('produce:'.length).split('>')));
  const producers = new Map();
  for (const [rule, fact] of produced) producers.set(fact, [...(producers.get(fact) ?? []), rule]);
  // Each card's look is decided for its new neighbours a moment after the nodes stop; read the boxes after that.
  const boxes = await nodeBoxesAtRest(page);
  const stacked = produced.filter(([, fact]) => producers.get(fact).length === 1);
  expect(stacked.length).toBeGreaterThan(20);
  for (const [rule, fact] of stacked) {
    const at = all[`fact:${fact}`], from = all[`rule:${rule}`];
    expect(at.x - from.x, `${fact} is indented under ${rule}`).toBeCloseTo(16, 0);
    expect(boxes[`fact:${fact}`].y, `${fact} is below ${rule}`).toBeGreaterThanOrEqual(boxes[`rule:${rule}`].y + boxes[`rule:${rule}`].height - 0.5);
  }
  // The stacks are tall and narrow, so the whole bonus ruleset fits a 1440 x 900 window comfortably inside the readable overview tier (>= 0.35).
  expect((await transform(page)).k).toBeGreaterThanOrEqual(0.37);
});

test('Organize keeps the zoom and the selected node where it is on screen, and its Undo glides back to the view from before', async ({ app: page, editor }) => {
  // Move a rule off its first place, so Organize has something to move, then select it and zoom in a step.
  await fit(page);
  const fitted = await viewAtRest(page);
  await moveTowardCentre(page, 'rule:FinalBonus');
  await settledAs(page, editor);
  const kept = 'rule:FinalBonus';
  const at = await centre(node(page, kept));
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await node(page, kept).focus();
  await page.keyboard.press(' ');
  await expect(page.locator('#inspector')).toHaveAttribute('data-kind', 'rule');
  const before = await viewAtRest(page);
  // The zoom is not Fit's, so an Organize that fitted the graph again would change it.
  expect(before.k).toBeGreaterThan(fitted.k);
  // Wholly in view; the ratio of a box at fractional pixels can come out a hair under 1.
  await expect(node(page, kept)).toBeInViewport({ ratio: 0.99 });
  // The node's place on screen: its anchor, the top-left of its detail box. Below the detail floor the card around it
  // is decided for its neighbours, which Organize changes, so its drawn top edge may move by part of its growth.
  const anchor = async () => {
    const [{ x, y, k }, at] = await Promise.all([transform(page), positions(page)]);
    return { x: x + at[kept].x * k, y: y + at[kept].y * k };
  };
  const spot = await anchor();
  const tierBefore = await tier(page);
  const placed = await positions(page);

  await organize(page, editor);
  // The kept node moved on the canvas, and the view panned with it so it stays at its spot on screen.
  expect(moved(placed, await positions(page))).toContain(kept);
  await expect.poll(async () => {
    const now = await anchor();
    return Math.max(Math.abs(now.x - spot.x), Math.abs(now.y - spot.y));
  }).toBeLessThanOrEqual(1.5);
  const after = await viewAtRest(page);
  expect(after.k).toBe(before.k);
  expect(await tier(page)).toBe(tierBefore);

  await toast(page).locator('[data-action="toast-action"]').click();
  await expect.poll(async () => {
    const now = await transform(page);
    return Math.max(Math.abs(now.x - before.x), Math.abs(now.y - before.y), Math.abs(now.k - before.k) * 1000);
  }).toBeLessThanOrEqual(1);
});
