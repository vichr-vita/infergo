// Motion: the springs that make the canvas respond to a hand. A dragged node
// tugs the nodes wired to it and they spring back when it is let go, Organize
// glides, and through all of it the saved positions are the author's, wires
// stay on their ports, and nothing runs once the graph is at rest. Under
// prefers-reduced-motion none of it happens.
const {
  test, expect, ready, bonusNodes, ruleNode, positions, motion, atRest, centre, drawnWires, toast, transform,
} = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 90_000 });

const rounded = all => Object.fromEntries(Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, at]) => [key, { x: Math.round(at.x), y: Math.round(at.y) }]));

/** Where each node is drawn, in canvas units: the translation in its transform. */
const drawn = page => page.locator('[data-node]').evaluateAll(nodes => Object.fromEntries(nodes.map(node => {
  const [x, y] = node.style.transform.match(/-?[\d.]+/g).map(Number);
  return [node.dataset.node, { x, y }];
})));

/** Presses on a rule and moves it by `by` screen pixels in steps, leaving the button down. */
async function pickUp(page, rule, by) {
  const from = await centre(ruleNode(page, rule));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 12 });
}

/** Asserts every wire runs from its source's edge to an arrowhead on the middle of its target's left edge. */
function expectAttached(wires, k) {
  expect(wires.length).toBeGreaterThan(0);
  for (const wire of wires) {
    const { from: source, to: target } = wire;
    const outside = Math.hypot(Math.max(source.left - wire.start.x, 0, wire.start.x - source.right), Math.max(source.top - wire.start.y, 0, wire.start.y - source.bottom));
    const inside = Math.min(Math.abs(wire.start.x - source.left), Math.abs(wire.start.x - source.right), Math.abs(wire.start.y - source.top), Math.abs(wire.start.y - source.bottom));
    expect(Math.max(outside, inside), `${wire.edge} starts on its source's edge`).toBeLessThan(1.5);
    const middle = { x: target.left, y: target.top + target.height / 2 };
    expect(Math.hypot(wire.tip.x - middle.x, wire.tip.y - middle.y), `${wire.edge}'s arrowhead touches its target`).toBeLessThan(1.5);
    expect(Math.hypot(wire.end.x - (middle.x - 6 * k), wire.end.y - middle.y), `${wire.edge} reaches its arrowhead`).toBeLessThan(1.5);
  }
}

test('a dragged rule tugs the nodes wired to it, saves only its own position, and everything else springs back and comes to rest', async ({ app: page, editor }) => {
  await atRest(page);
  const before = await positions(page);
  const idle = (await motion(page)).frames;

  await pickUp(page, 'BaseBonus', { x: 30, y: -180 });
  // Held still, the graph hangs where the pulls balance, and then nothing more is drawn.
  await atRest(page);
  const held = await motion(page);
  expect(held.frames).toBeGreaterThan(idle);
  // The rule that reads its result, and the fact it reads, have followed it part of the way up.
  expect(held.offsets['rule:PerformanceBonus'].y).toBeLessThan(-5);
  expect(held.offsets['rule:PerformanceBonus'].y).toBeGreaterThan(-120);
  expect(held.offsets['fact:roleRateBps'].y).toBeLessThan(-5);
  // The dragged rule and the result stacked under it are where the pointer put them, with no offset of their own.
  expect(held.offsets['rule:BaseBonus']).toBeUndefined();
  expect(held.offsets['fact:baseBonusCents']).toBeUndefined();
  // Offsets are never positions: only the dragged rule and its result have moved.
  const during = await positions(page);
  expect(Object.keys(before).filter(key => before[key].x !== during[key].x || before[key].y !== during[key].y).sort()).toEqual(['fact:baseBonusCents', 'rule:BaseBonus']);

  await page.mouse.up();
  // Mid-wobble, every wire is whole and on its ports.
  expect((await motion(page)).running).toBe(true);
  expectAttached(await drawnWires(page), (await transform(page)).k);
  await atRest(page);

  // At rest every node is drawn exactly on its saved position, and the file holds those positions.
  const after = await positions(page);
  expect(after).toEqual(during);
  expect((await motion(page)).offsets).toEqual({});
  expect(await drawn(page)).toEqual(after);
  await expect.poll(() => JSON.stringify(rounded(editor.layout()?.nodes ?? {}))).toBe(JSON.stringify(rounded(after)));
  expect(Object.keys(editor.layout().nodes)).toHaveLength(bonusNodes);

  // And nothing runs: no frame is drawn while the page sits idle.
  const frames = (await motion(page)).frames;
  await page.waitForTimeout(500);
  expect((await motion(page)).frames).toBe(frames);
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

test('under reduced motion a drag moves only the dragged node, Organize jumps, and the canvas never draws a frame of its own', async ({ page, editor }) => {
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
  expect(await motion(page)).toEqual({ running: false, frames: 0, offsets: {} });
});
