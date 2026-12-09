import assert from 'node:assert/strict';
import test from 'node:test';
import { edgePan, edgePanning, edgeSpeed, firstView, fitTransform, readableZoom, revealShift } from './view';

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

test('the first view fits when names stay readable, else starts at the left end at Actual size', () => {
  const insets = { top: 24, right: 24, bottom: 24, left: 88 };
  const small = { x: 0, y: 0, width: 1000, height: 600 };
  assert.deepEqual(firstView(small, 1440, 856, insets), fitTransform(small, 1440, 856, insets));
  // Fits at 0.6 or more: still Fit, below Actual size.
  const medium = { x: 0, y: 0, width: 2000, height: 400 };
  assert.equal(firstView(medium, 1440, 856, insets).k, (1440 - 88 - 24) / 2000);
  assert.ok(readableZoom <= (1440 - 88 - 24) / 2000);
  const wide = { x: -50, y: 10, width: 6000, height: 800 };
  const view = firstView(wide, 1440, 856, insets);
  assert.equal(view.k, 1);
  // The left end of the drawing sits at the inset, and its vertical middle at the middle of the room.
  assert.equal(view.x + wide.x, 88);
  assert.equal(view.y + wide.y + wide.height / 2, 24 + (856 - 48) / 2);
});
