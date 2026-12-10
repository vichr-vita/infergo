import assert from 'node:assert/strict';
import test from 'node:test';
import { minimapFrame, minimapSize, visibleRect } from './minimap';

test('the minimap frame adapts to landscape and portrait graphs while keeping 1:1 proportions', () => {
  const { minWidth, maxWidth, minHeight, maxHeight, margin } = minimapSize;
  // A wide landscape strip: maxWidth wide and minHeight tall, frame grows taller about the graph's middle.
  const strip = minimapFrame({ x: 0, y: 0, width: 6000, height: 600 });
  assert.equal(strip.width, maxWidth);
  assert.equal(strip.height, minHeight);
  assert.ok(Math.abs(strip.frame.width / strip.frame.height - strip.width / strip.height) < 1e-9);
  assert.equal(strip.frame.x, -margin);
  assert.ok(Math.abs(strip.frame.y + strip.frame.height / 2 - 300) < 1e-9);

  // A normal landscape graph (like bonus): compact landscape proportions.
  const landscape = minimapFrame({ x: 0, y: 0, width: 3200, height: 1200 });
  assert.equal(landscape.width, maxWidth);
  assert.ok(landscape.height > minHeight && landscape.height < maxHeight);
  assert.ok(Math.abs(landscape.frame.width / landscape.frame.height - landscape.width / landscape.height) < 1e-9);

  // A tall portrait graph (like bedebts): uses maxHeight and adapts width instead of squishing into a tiny strip.
  const portrait = minimapFrame({ x: 0, y: 0, width: 1600, height: 3200 });
  assert.equal(portrait.height, maxHeight);
  assert.ok(portrait.width >= minWidth && portrait.width < maxWidth);
  assert.ok(Math.abs(portrait.frame.width / portrait.frame.height - portrait.width / portrait.height) < 1e-9);
  assert.ok(portrait.frame.y <= -margin);
  assert.ok(Math.abs(portrait.frame.y + portrait.frame.height / 2 - 1600) < 1e-9);

  // An ultra-tall strip clamps at minWidth and widens the frame about the graph's horizontal centre.
  const tallStrip = minimapFrame({ x: 100, y: 0, width: 600, height: 6000 });
  assert.equal(tallStrip.width, minWidth);
  assert.equal(tallStrip.height, maxHeight);
  assert.ok(Math.abs(tallStrip.frame.x + tallStrip.frame.width / 2 - 400) < 1e-9);

  // A square graph gets equal width and height at max bounds.
  const square = minimapFrame({ x: 100, y: 100, width: 1000, height: 1000 });
  assert.equal(square.width, maxWidth);
  assert.equal(square.height, maxHeight);
  assert.ok(Math.abs(square.frame.width / square.frame.height - 1) < 1e-9);
});

test('the visible rect is the viewport in graph units', () => {
  assert.deepEqual(visibleRect({ x: -200, y: 100, k: 0.5 }, { width: 800, height: 600 }), { x: 400, y: -200, width: 1600, height: 1200 });
});
