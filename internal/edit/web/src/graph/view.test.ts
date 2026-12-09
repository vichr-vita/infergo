import assert from 'node:assert/strict';
import test from 'node:test';
import { besideBox, clampBox, clearOf, edgePan, edgePanning, edgeSpeed, firstView, fitTransform, keepPlace, placeKeeper, revealShift, showsAny, tierOf, zoomTiers } from './view';

const size = { width: 700, height: 600 };
const node = { x: 100, y: 100, width: 280, height: 150 };

test('a rule already fully in view is not moved', () => {
  assert.deepEqual(revealShift(node, { x: 0, y: 0, k: 1 }, size), { dx: 0, dy: 0 });
  // Touching the edge still counts as visible: no nudge to the margin.
  assert.deepEqual(revealShift({ ...node, x: 0, y: 0 }, { x: 0, y: 0, k: 1 }, size), { dx: 0, dy: 0 });
});

test('a rule out of view moves the smallest distance, to the margin', () => {
  // 312 px above the top: comes down to 24 px from it, x untouched.
  assert.deepEqual(revealShift({ ...node, y: -312 }, { x: 0, y: 0, k: 1 }, size), { dx: 0, dy: 336 });
  // Cut by the right edge: moves left until its right side is 24 px in.
  assert.deepEqual(revealShift({ ...node, x: 500 }, { x: 0, y: 0, k: 1 }, size), { dx: -104, dy: 0 });
  // Below the bottom, at half zoom: the screen box is what counts.
  assert.deepEqual(revealShift({ ...node, y: 1400 }, { x: 0, y: 0, k: 0.5 }, size), { dx: 0, dy: -199 });
});

test('a rule larger than the viewport is centred across and shows its top', () => {
  const large = { x: 0, y: 900, width: 800, height: 800 };
  assert.deepEqual(revealShift(large, { x: 0, y: 0, k: 1 }, size), { dx: -50, dy: -876 });
});

test('edge speed grows with the square of depth in the band and is full at and past the edge', () => {
  const { band, maxSpeed, overshoot } = edgePanning;
  assert.equal(edgeSpeed(300, 600), 0);
  assert.equal(edgeSpeed(band, 600), 0);
  assert.equal(edgeSpeed(band / 2, 600), maxSpeed / 4);
  assert.equal(edgeSpeed(0, 600), maxSpeed);
  assert.equal(edgeSpeed(-overshoot, 600), maxSpeed);
  // Far past the edge the pointer has gone to another region.
  assert.equal(edgeSpeed(-overshoot - 1, 600), 0);
  // The bottom edge pans the other way.
  assert.equal(edgeSpeed(600 - band / 2, 600), -maxSpeed / 4);
});

test('edge pan stops once the graph edge is in view, and off the canvas', () => {
  const graph = { x: -400, y: -2000, width: 1200, height: 3000 };
  // Pointer at the top edge, a sixtieth of a second: the graph moves down.
  const top = edgePan({ x: 350, y: 0 }, size, graph, 1 / 60);
  assert.equal(top.dx, 0);
  assert.equal(top.dy, edgePanning.maxSpeed / 60);
  // The graph's top is already 24 px in: nothing left to reveal above.
  assert.deepEqual(edgePan({ x: 350, y: 0 }, size, { ...graph, y: 24 }, 1 / 60), { dx: 0, dy: 0 });
  // Only up to the margin.
  assert.equal(edgePan({ x: 350, y: 0 }, size, { ...graph, y: 20 }, 1 / 60).dy, 4);
  // Over the Facts column, far left of the canvas, nothing pans.
  assert.deepEqual(edgePan({ x: -150, y: 0 }, size, graph, 1 / 60), { dx: 0, dy: 0 });
  // In the middle, nothing pans.
  assert.deepEqual(edgePan({ x: 350, y: 300 }, size, graph, 1 / 60), { dx: 0, dy: 0 });
});

test('fit centres the whole graph in the room the controls leave, never past Actual size', () => {
  assert.deepEqual(fitTransform({ x: 0, y: 0, width: 200, height: 100 }, 700, 600), { x: 250, y: 250, k: 1 });
  const fitted = fitTransform({ x: 0, y: 0, width: 2000, height: 3000 }, 700, 600);
  assert.equal(fitted.k, 568 / 3000);
  assert.ok(Math.abs(fitted.y - 16) < 1e-9);
  // A toolbar 80 px wide at the left: the graph centres in the 604 px right of it.
  const inset = fitTransform({ x: 0, y: 0, width: 200, height: 100 }, 700, 600, { top: 16, right: 16, bottom: 16, left: 80 });
  assert.deepEqual(inset, { x: 80 + (604 - 200) / 2, y: 250, k: 1 });
});

test('the first view fits when Fit is at least 0.8, else opens at Actual size at the left end', () => {
  const insets = { top: 24, right: 24, bottom: 24, left: 88 };
  const small = [{ x: 0, y: 0, width: 1000, height: 600 }];
  assert.deepEqual(firstView(small, 1440, 856, insets), fitTransform(small[0]!, 1440, 856, insets));
  // Fit at 0.83: every name still shows, so Fit.
  const medium = [{ x: 0, y: 0, width: 1600, height: 400 }];
  assert.equal(firstView(medium, 1440, 856, insets).k, (1440 - 88 - 24) / 1600);
  // Fit at 0.42: Actual size instead, the left end at the inset, centred on the graph's height.
  const wide = [{ x: -50, y: 10, width: 3200, height: 700 }];
  const view = firstView(wide, 1440, 856, insets);
  assert.equal(view.k, 1);
  assert.equal(view.x + wide[0]!.x, 88);
  assert.ok(Math.abs(view.y + (10 + 350) - (24 + (856 - 48) / 2)) <= 0.5);
});

test('the first view centres on the nodes at the left end, never on the empty middle an outlier makes', () => {
  const insets = { top: 24, right: 24, bottom: 24, left: 88 };
  // A row of nodes near the top, wide enough not to fit, and one node 3,000 units below.
  const row = Array.from({ length: 30 }, (_, index) => ({ x: index * 200, y: 0, width: 160, height: 36 }));
  const outlier = { x: 400, y: 3000, width: 160, height: 36 };
  const view = firstView([...row, outlier], 1440, 856, insets);
  // The row's middle is at the middle of the room, so the row is in view.
  assert.ok(Math.abs(view.y + 18 * view.k - (24 + (856 - 48) / 2)) <= 0.5);
  assert.ok(showsAny(view, { width: 1440, height: 856 }, row));
});

test('the zoom tier: detail from 0.92, where 12 px names are 11 px on screen, overview from 0.35, plain shapes below', () => {
  assert.equal(tierOf(1), 'detail');
  assert.equal(tierOf(0.92), 'detail');
  assert.ok(12 * zoomTiers.detail >= 11);
  assert.equal(tierOf(0.91), 'overview');
  assert.equal(tierOf(0.35), 'overview');
  assert.equal(tierOf(0.34), 'shapes');
});

test('Organize keeps the selected node, else the node nearest the middle, where it was on screen', () => {
  const size = { width: 1000, height: 600 };
  const rects = new Map([
    ['rule:A', { x: 0, y: 0, width: 160, height: 36 }],
    ['rule:B', { x: 400, y: 250, width: 160, height: 36 }],
    ['rule:C', { x: 5000, y: 0, width: 160, height: 36 }],
  ]);
  const transform = { x: 20, y: 30, k: 1 };
  assert.equal(placeKeeper(rects, transform, size), 'rule:B');
  // The selected node wins even out of view.
  assert.equal(placeKeeper(rects, transform, size, 'rule:C'), 'rule:C');
  assert.equal(placeKeeper(rects, { x: 0, y: -9000, k: 1 }, size), undefined);
  // B moves from (400, 250) to (100, 700): the view pans so it is where it was, at the same zoom.
  const kept = keepPlace({ x: 20, y: 30, k: 0.5 }, { x: 400, y: 250 }, { x: 100, y: 700 });
  assert.deepEqual(kept, { x: 170, y: -195, k: 0.5 });
  assert.equal(400 * 0.5 + 20, 100 * kept.k + kept.x);
});

test('a form stays inside the visible canvas, and the delete question opens beside its node', () => {
  const area = { width: 800, height: 500 };
  assert.deepEqual(clampBox({ x: 100, y: 100 }, { width: 200, height: 36 }, area), { x: 100, y: 100 });
  // Near the right and bottom edges, with room kept for the problem line under it.
  assert.deepEqual(clampBox({ x: 700, y: 480 }, { width: 200, height: 36 }, area, 12, 30), { x: 588, y: 422 });
  assert.deepEqual(clampBox({ x: -40, y: -10 }, { width: 200, height: 36 }, area), { x: 12, y: 12 });
  const node = { x: 100, y: 200, width: 120, height: 30 };
  // Right of the node, centred on it.
  assert.deepEqual(besideBox(node, { width: 240, height: 80 }, area), { x: 228, y: 175 });
  // No room on the right: left of it.
  assert.deepEqual(besideBox({ ...node, x: 600 }, { width: 240, height: 80 }, area), { x: 352, y: 175 });
  // Room on both sides: the side with more of it.
  assert.deepEqual(besideBox({ ...node, x: 420 }, { width: 120, height: 80 }, area), { x: 292, y: 175 });
});

test('a node being revealed or a form keeps off the minimap, moving up or left by the least', () => {
  const area = { width: 1000, height: 800 }, minimap = { x: 808, y: 688, width: 180, height: 100 };
  assert.deepEqual(clearOf({ x: 100, y: 100, width: 100, height: 30 }, minimap, area), { dx: 0, dy: 0 });
  // Low and to the right: up above the map is the shorter move.
  assert.deepEqual(clearOf({ x: 850, y: 700, width: 100, height: 30 }, minimap, area), { dx: 0, dy: -54 });
  // A wide, tall box beside it: left is shorter.
  assert.deepEqual(clearOf({ x: 760, y: 300, width: 60, height: 460 }, minimap, area), { dx: -24, dy: 0 });
});

test('a remembered view is used only while it still shows a node', () => {
  const size = { width: 1000, height: 600 };
  const rects = [{ x: 0, y: 0, width: 160, height: 36 }];
  assert.ok(showsAny({ x: 10, y: 10, k: 1 }, size, rects));
  // Panned so the node is just off the left edge, or far below.
  assert.ok(!showsAny({ x: -161, y: 0, k: 1 }, size, rects));
  assert.ok(!showsAny({ x: 0, y: -5000, k: 0.5 }, size, rects));
  // A node partly in view counts.
  assert.ok(showsAny({ x: -150, y: 0, k: 1 }, size, rects));
  // Nonsense from storage never counts.
  assert.ok(!showsAny({ x: Number.NaN, y: 0, k: 1 }, size, rects));
  assert.ok(!showsAny({ x: 0, y: 0, k: 0 }, size, rects));
});
