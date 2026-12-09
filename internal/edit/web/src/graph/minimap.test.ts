import assert from 'node:assert/strict';
import test from 'node:test';
import { minimapFrame, minimapSize, visibleRect } from './minimap';

test('the minimap frame keeps the map proportions, so a map pixel is as far across as down', () => {
  const { width, minHeight, maxHeight, margin } = minimapSize;
  // A wide strip: the map is as short as allowed, and the frame grows taller about the graph's middle.
  const strip = minimapFrame({ x: 0, y: 0, width: 6000, height: 600 });
  assert.equal(strip.height, minHeight);
  assert.ok(Math.abs(strip.frame.width / strip.frame.height - width / minHeight) < 1e-9);
  assert.equal(strip.frame.x, -margin);
  assert.ok(Math.abs(strip.frame.y + strip.frame.height / 2 - 300) < 1e-9);
  // A square graph: the map is as tall as allowed, and the frame grows wider instead.
  const square = minimapFrame({ x: 100, y: 100, width: 1000, height: 1000 });
  assert.equal(square.height, maxHeight);
  assert.ok(Math.abs(square.frame.width / square.frame.height - width / maxHeight) < 1e-9);
  assert.equal(square.frame.y, 100 - margin);
});

test('the visible rect is the viewport in graph units', () => {
  assert.deepEqual(visibleRect({ x: -200, y: 100, k: 0.5 }, { width: 800, height: 600 }), { x: 400, y: -200, width: 1600, height: 1200 });
});
