// Motion: the springs that make the canvas respond to a hand. A dragged node
// tugs the nodes wired to it and they spring back when it is let go, Organize
// glides, and through all of it the saved positions are the author's, wires
// stay on their ports, and nothing runs once the graph is at rest. In Space
// every node also floats a little around its anchor at rest, on the
// compositor, with its wires on it. Under prefers-reduced-motion none of it
// happens.
const {
  test, expect, startEditor, ready, bonusNodes, node, ruleNode, readWire, positions, nodeBoxes, nodeBoxesAtRest, overlappingBoxes, motion, atRest, centre, drag, dragTile, emptySpot, drawnWires, toast, transform,
} = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 90_000 });

const rounded = all => Object.fromEntries(Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, at]) => [key, { x: Math.round(at.x), y: Math.round(at.y) }]));

/** Where each node is drawn, in canvas units: the translation in its transform. */
const drawn = page => page.locator('[data-node]').evaluateAll(nodes => Object.fromEntries(nodes.map(node => {
  const [x, y] = node.style.transform.match(/-?[\d.]+/g).map(Number);
  return [node.dataset.node, { x, y }];
})));

/**
 * Presses on a rule and moves it by `by` screen pixels in steps, leaving the button down. Both are whole pixels, since
 * WebKit rounds the pointer to them: from a floating rule's fractional centre the move would come out a pixel off.
 */
async function pickUp(page, rule, by) {
  const centred = await centre(ruleNode(page, rule));
  const from = { x: Math.round(centred.x), y: Math.round(centred.y) };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + Math.round(by.x), from.y + Math.round(by.y), { steps: 12 });
}

/**
 * How far, in canvas units, a wire may trail a floating node in Space mode: the wires follow the float on the sky's
 * beat, bent to where their nodes will be half a beat later (graph/float.ts).
 */
const floatLag = 1;

/** Asserts every wire runs from its source's edge to an arrowhead on the middle of its target's left edge, within `slack` canvas units. */
function expectAttached(wires, k, slack = 0) {
  expect(wires.length).toBeGreaterThan(0);
  const near = 1.5 + slack * k;
  for (const wire of wires) {
    const { from: source, to: target } = wire;
    const outside = Math.hypot(Math.max(source.left - wire.start.x, 0, wire.start.x - source.right), Math.max(source.top - wire.start.y, 0, wire.start.y - source.bottom));
    const inside = Math.min(Math.abs(wire.start.x - source.left), Math.abs(wire.start.x - source.right), Math.abs(wire.start.y - source.top), Math.abs(wire.start.y - source.bottom));
    expect(Math.max(outside, inside), `${wire.edge} starts on its source's edge`).toBeLessThan(near);
    const middle = { x: target.left, y: target.top + target.height / 2 };
    expect(Math.hypot(wire.tip.x - middle.x, wire.tip.y - middle.y), `${wire.edge}'s arrowhead touches its target`).toBeLessThan(near);
    expect(Math.hypot(wire.end.x - (middle.x - 6 * k), wire.end.y - middle.y), `${wire.edge} reaches its arrowhead`).toBeLessThan(near);
  }
}

test('in Space a dragged rule tugs the nodes wired to it and nudges aside the one in its way, saves only its own position, and everything else springs back and comes to rest', async ({ page, editor }) => {
  // A first visit follows the system's scheme, and Space has the lively springs.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(editor.url);
  await ready(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'space');
  await atRest(page);
  const before = await positions(page);
  const idle = (await motion(page)).frames;

  // Drag BaseBonus directly onto ExceptionalPerformance so it tugs PerformanceBonus up and nudges ExceptionalPerformance aside without hitting PerformanceFactor.
  const [from, over] = await Promise.all([centre(ruleNode(page, 'BaseBonus')), centre(ruleNode(page, 'ExceptionalPerformance'))]);
  await pickUp(page, 'BaseBonus', { x: over.x - from.x, y: over.y - from.y });
  // Held still, the graph hangs where the pulls balance, and then nothing more is drawn.
  await atRest(page);
  const held = await motion(page);
  expect(held.frames).toBeGreaterThan(idle);
  // The rule that reads its result has followed it part of the way up.
  expect(held.offsets['rule:PerformanceBonus'].y).toBeLessThan(-5);
  expect(held.offsets['rule:PerformanceBonus'].y).toBeGreaterThan(-70);
  // The rule it now hangs over has stepped out of its way, up or down, by the side that has room.
  expect(Math.abs(held.offsets['rule:ExceptionalPerformance'].y)).toBeGreaterThan(5);
  // The dragged rule and the result stacked under it are where the pointer put them, with no offset of their own.
  expect(held.offsets['rule:BaseBonus']).toBeUndefined();
  expect(held.offsets['fact:baseBonusCents']).toBeUndefined();
  // Offsets are never positions: only the dragged rule and its result have moved.
  const during = await positions(page);
  expect(Object.keys(before).filter(key => before[key].x !== during[key].x || before[key].y !== during[key].y).sort()).toEqual(['fact:baseBonusCents', 'rule:BaseBonus']);

  await page.mouse.up();
  // Mid-wobble, every wire is whole and on its ports, as near as the float lets it be.
  expect((await motion(page)).running).toBe(true);
  expectAttached(await drawnWires(page), (await transform(page)).k, floatLag);
  await atRest(page);

  // At rest every node is drawn exactly on its saved position, and the file holds those positions.
  const after = await positions(page);
  expect(Object.keys(before).filter(key => before[key].x !== after[key].x || before[key].y !== after[key].y).sort()).toEqual(['fact:baseBonusCents', 'rule:BaseBonus']);
  expect((await motion(page)).offsets).toEqual({});
  expect(await drawn(page)).toEqual(after);
  await expect.poll(() => JSON.stringify(rounded(editor.layout()?.nodes ?? {}))).toBe(JSON.stringify(rounded(after)));
  expect(Object.keys(editor.layout().nodes)).toHaveLength(bonusNodes);

  // And nothing runs: no frame is drawn while the page sits idle.
  const frames = (await motion(page)).frames;
  await page.waitForTimeout(500);
  expect((await motion(page)).frames).toBe(frames);
});

test('in Corpo mode a drag moves only the dragged rule', async ({ app: page }) => {
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await atRest(page);
  const before = await positions(page);
  await pickUp(page, 'BaseBonus', { x: 30, y: -180 });
  await atRest(page);
  // Nothing follows it and nothing steps aside, where in Space PerformanceBonus would lean and ExceptionalPerformance step down.
  expect((await motion(page)).offsets).toEqual({});
  await page.mouse.up();
  expectAttached(await drawnWires(page), (await transform(page)).k);
  await atRest(page);
  const after = await positions(page);
  expect(Object.keys(before).filter(key => before[key].x !== after[key].x || before[key].y !== after[key].y).sort()).toEqual(['fact:baseBonusCents', 'rule:BaseBonus']);
});

test('Organize saves the new layout at once, glides every node onto it, and stops', async ({ app: page, editor }) => {
  await atRest(page);
  await pickUp(page, 'BaseBonus', { x: 120, y: -200 });
  await page.mouse.up();
  await atRest(page);
  const moved = await positions(page);

  await page.locator('[data-action="organize"]').click();
  await expect(toast(page)).toContainText('Organized');
  // The positions are the new layout before the glide has drawn it.
  const organized = await positions(page);
  expect(organized['rule:BaseBonus']).not.toEqual(moved['rule:BaseBonus']);
  expect((await motion(page)).running).toBe(true);
  expect(Object.keys((await motion(page)).offsets).length).toBeGreaterThan(0);
  await expect.poll(() => JSON.stringify(rounded(editor.layout()?.nodes ?? {}))).toBe(JSON.stringify(rounded(organized)));

  await atRest(page);
  expect(await positions(page)).toEqual(organized);
  expect(await drawn(page)).toEqual(organized);
  expectAttached(await drawnWires(page), (await transform(page)).k);
});

test('under reduced motion a drag moves only the dragged node, Organize jumps, nothing sparks or ripples, and the canvas never draws a frame of its own', async ({ page, editor }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(editor.url);
  await ready(page);
  const before = await positions(page);
  expect(await drawn(page)).toEqual(before);

  await pickUp(page, 'BaseBonus', { x: 30, y: -180 });
  expect((await motion(page)).offsets).toEqual({});
  const during = await positions(page);
  const others = Object.keys(before).filter(key => !['rule:BaseBonus', 'fact:baseBonusCents'].includes(key));
  const places = await drawn(page);
  for (const key of others) expect(places[key], key).toEqual(before[key]);
  expect(places['rule:BaseBonus']).toEqual(during['rule:BaseBonus']);
  await page.mouse.up();

  await page.locator('[data-action="organize"]').click();
  await expect(toast(page)).toContainText('Organized');
  expect(await drawn(page)).toEqual(await positions(page));

  await watchEffects(page);
  await wireAndPlace(page);
  expect(await page.evaluate(() => window.effects)).toEqual([]);
  expect(await motion(page)).toEqual({ running: false, frames: 0, offsets: {} });
});

// The mode is a display preference: it must not decide what goes into the saved layout.
test('a rule set down on top of another slides to the nearest free spot, the same one in Space and in Corpo mode, and that spot is what is saved', async ({ page, editor }) => {
  const second = await startEditor();
  try {
    const rest = {};
    for (const [theme, colorScheme, server] of [['space', 'dark', editor], ['light', 'light', second]]) {
      await page.emulateMedia({ colorScheme });
      await page.goto(server.url);
      await ready(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await atRest(page);
      // The move is measured between where the two rules are placed: in Space they float a little off that.
      const placed = await nodeBoxes(page);
      const from = placed['rule:BaseBonus'], onto = placed['rule:ExceptionalPerformance'];
      await pickUp(page, 'BaseBonus', { x: onto.x + onto.width / 2 - from.x - from.width / 2, y: onto.y + onto.height / 2 - from.y - from.height / 2 });
      const held = (await positions(page))['rule:BaseBonus'];
      await page.mouse.up();
      await atRest(page);
      const after = await positions(page);
      expect(after['rule:BaseBonus'].x, theme).toBeCloseTo(held.x, 0);
      expect(after['rule:BaseBonus'].y, theme).not.toBeCloseTo(held.y, 0);
      const boxes = await nodeBoxesAtRest(page);
      expect(overlappingBoxes(boxes).filter(pair => pair.includes('rule:BaseBonus') || pair.includes('fact:baseBonusCents')), theme).toEqual([]);
      expect(await drawn(page), theme).toEqual(after);
      await expect.poll(() => JSON.stringify(rounded(server.layout()?.nodes ?? {})), theme).toBe(JSON.stringify(rounded(after)));
      rest[theme] = rounded(after);
    }
    expect(rest.light).toEqual(rest.space);
  } finally {
    expect(await second.stop()).toBe(0);
  }
});

/** Records the class of each one-shot effect as the canvas adds it, since each removes itself within a second. */
const watchEffects = page => page.evaluate(() => {
  window.effects = [];
  new MutationObserver(records => {
    for (const record of records) for (const added of record.addedNodes) if (added.matches?.('.wire-spark, .graph-ripple')) window.effects.push(added.getAttribute('class'));
  }).observe(document.querySelector('.graph-scene'), { subtree: true, childList: true });
});

/** Wires tenureMonths into EmploymentEligible, then drops a new rule on an empty spot and names it. */
async function wireAndPlace(page) {
  // The pointer goes where the fact is drawn: in Space it floats, and is never still, which hover() waits for.
  const fact = await centre(node(page, 'fact:tenureMonths'));
  await page.mouse.move(fact.x, fact.y);
  await drag(page, await centre(node(page, 'fact:tenureMonths').locator('[data-port="out"]')), await centre(ruleNode(page, 'EmploymentEligible')));
  await expect(readWire(page, 'tenureMonths', 'EmploymentEligible')).toHaveCount(1);
  await dragTile(page, 'rule', await emptySpot(page));
  await page.keyboard.type('LoyaltyTopUp');
  await page.keyboard.press('Enter');
  await expect(ruleNode(page, 'LoyaltyTopUp')).toHaveCount(1);
  await atRest(page);
}

test('in Space a new wire carries one spark along it and a placed rule sends out one ripple, and each is gone when it ends', async ({ page, editor }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(editor.url);
  await ready(page);
  await atRest(page);
  await watchEffects(page);
  await wireAndPlace(page);
  await expect.poll(() => page.locator('.wire-spark, .graph-ripple').count()).toBe(0);
  expect(await page.evaluate(() => window.effects)).toEqual(['wire-spark', 'graph-ripple']);
});

test('in Corpo mode a new wire and a placed rule spark nothing, ripple nothing, and move nothing', async ({ app: page }) => {
  await atRest(page);
  const frames = (await motion(page)).frames;
  await watchEffects(page);
  await wireAndPlace(page);
  expect(await page.evaluate(() => window.effects)).toEqual([]);
  expect((await motion(page)).frames).toBe(frames);
});

// The float of Space mode (graph/float.ts): a look on the compositor, which never moves an anchor.
test('in Space every node floats around its anchor at rest with its wires on it, and holds still selected or in hand; Corpo and reduced motion float nothing', async ({ page, editor }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(editor.url);
  await ready(page);
  await atRest(page);
  /** Where node `key` is drawn on screen, and whether it runs a float animation. */
  const look = key => page.locator(`[data-node="${key}"]`).evaluate(element => {
    const { x, y } = element.getBoundingClientRect();
    return { x, y, floats: element.getAnimations().some(animation => animation.effect.getKeyframes().some(frame => 'translate' in frame)) };
  });
  const moved = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const anchors = await positions(page);

  // Untouched, a node drifts a little, its anchor stays, and every wire stays on its ports.
  const first = await look('rule:BaseBonus');
  expect(first.floats).toBe(true);
  await page.waitForTimeout(1500);
  const later = await look('rule:BaseBonus');
  expect(moved(first, later)).toBeGreaterThan(0.3);
  expect(moved(first, later)).toBeLessThan(10 * (await transform(page)).k);
  expect(await positions(page)).toEqual(anchors);
  expect((await motion(page)).running).toBe(false);
  expectAttached(await drawnWires(page), (await transform(page)).k, floatLag);
  // Bent to their floating ends, the wires are still each one smooth run of cubic Béziers (bentPath).
  const smooth = /^M-?[\d.]+,-?[\d.]+( C-?[\d.]+,-?[\d.]+ -?[\d.]+,-?[\d.]+ -?[\d.]+,-?[\d.]+)+$/;
  for (const d of await page.locator('.graph-wires:not(.graph-wires-top) [data-edge] .wire-line').evaluateAll(lines => lines.map(line => line.getAttribute('d')))) {
    expect(d).toMatch(smooth);
  }

  // Selected, a rule eases onto its anchor and holds still there, and so does the result docked under it.
  const rule = await centre(ruleNode(page, 'BaseBonus'));
  await page.mouse.click(rule.x, rule.y);
  await expect(ruleNode(page, 'BaseBonus')).toHaveClass(/selected/);
  await expect.poll(async () => (await look('rule:BaseBonus')).floats).toBe(false);
  expect((await look('fact:baseBonusCents')).floats).toBe(false);
  const held = await look('rule:BaseBonus');
  await page.waitForTimeout(500);
  expect(await look('rule:BaseBonus')).toEqual(held);
  expectAttached(await drawnWires(page), (await transform(page)).k, floatLag);

  // In hand, a node holds still too, and floats again once it is let go.
  const fact = await centre(node(page, 'fact:performanceScore'));
  await page.mouse.move(fact.x, fact.y);
  await page.mouse.down();
  await page.mouse.move(fact.x + 20, fact.y + 30, { steps: 4 });
  await expect.poll(async () => (await look('fact:performanceScore')).floats).toBe(false);
  await page.mouse.up();
  await expect.poll(async () => (await look('fact:performanceScore')).floats).toBe(true);

  // Under reduced motion, and in Corpo mode, nothing floats.
  const floating = () => page.locator('[data-node]').evaluateAll(nodes => nodes.filter(element => element.getAnimations().some(animation => animation.effect.getKeyframes().some(frame => 'translate' in frame))).length);
  expect(await floating()).toBeGreaterThan(60);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(floating).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(floating).toBeGreaterThan(60);
  await page.locator('[data-action="theme"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect.poll(floating).toBe(0);
});
