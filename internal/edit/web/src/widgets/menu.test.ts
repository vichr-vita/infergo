import assert from 'node:assert/strict';
import test from 'node:test';
import { placeMenu, step, tidy, type MenuItem } from './menu';

const desktop = { width: 1280, height: 800 };
const menu = { width: 200, height: 150 };

test('a menu at a point stays there when it fits', () => {
  assert.deepEqual(placeMenu(menu, { x: 100, y: 120 }, desktop), { left: 100, top: 120, maxHeight: 784 });
});

test('a menu at a point flips at the right and bottom edges', () => {
  const placed = placeMenu(menu, { x: 1200, y: 750 }, desktop);
  assert.equal(placed.left, 1000);
  assert.equal(placed.top, 600);
});

test('on a phone, a menu asked for in the bottom right corner lies within 8 px of every edge', () => {
  const phone = { width: 320, height: 568 };
  const size = { width: 260, height: 200 };
  for (const point of [{ x: 319, y: 567 }, { x: 300, y: 560 }, { x: 0, y: 0 }]) {
    const { left, top } = placeMenu(size, point, phone);
    assert.ok(left >= 8 && left + size.width <= phone.width - 8, `left ${left} for ${JSON.stringify(point)}`);
    assert.ok(top >= 8 && top + size.height <= phone.height - 8, `top ${top} for ${JSON.stringify(point)}`);
  }
});

test('a menu taller than the viewport starts at the top and scrolls', () => {
  const placed = placeMenu({ width: 200, height: 900 }, { x: 40, y: 400 }, desktop);
  assert.deepEqual(placed, { left: 40, top: 8, maxHeight: 784 });
});

test('under a box, a menu opens 4 px below it, or above it when there is no room', () => {
  const near = { left: 300, top: 200, right: 400, bottom: 240 };
  assert.deepEqual(placeMenu(menu, near, desktop), { left: 300, top: 244, maxHeight: 784 });
  const low = { left: 300, top: 700, right: 400, bottom: 740 };
  assert.equal(placeMenu(menu, low, desktop).top, 700 - 4 - 150);
  // A DOMRect carries x and y too; it is still a box.
  const domRect = { ...near, x: 300, y: 200, width: 100, height: 40 };
  assert.equal(placeMenu(menu, domRect, desktop).top, 244);
});

test('beside a box, a menu opens at its right edge, top-aligned, and flips left when there is no room', () => {
  const node = { left: 300, top: 200, right: 460, bottom: 236 };
  assert.deepEqual(placeMenu(menu, node, desktop, { side: 'beside' }), { left: 464, top: 200, maxHeight: 784 });
  const nearRight = { left: 1000, top: 200, right: 1160, bottom: 236 };
  assert.equal(placeMenu(menu, nearRight, desktop, { side: 'beside' }).left, 1000 - 4 - 200);
  // A box as wide as a phone leaves no room on either side, so the menu opens under it.
  const wide = { left: 10, top: 100, right: 300, bottom: 136 };
  assert.deepEqual(placeMenu(menu, wide, { width: 320, height: 568 }, { side: 'beside' }), { left: 10, top: 140, maxHeight: 552 });
});

test('beside a box, room is measured in the free area, so a menu does not open over the inspector', () => {
  const node = { left: 900, top: 200, right: 1060, bottom: 236 };
  // The inspector covers x from 1000: the right side has no room there, so the menu opens on the left.
  const room = { left: 0, top: 48, right: 1000, bottom: 800 };
  assert.equal(placeMenu(menu, node, desktop, { side: 'beside' }).left, 1064);
  assert.equal(placeMenu(menu, node, desktop, { side: 'beside', room }).left, 900 - 4 - 200);
});

test('above a box, a menu ends over it, and goes beside it when there is no room above', () => {
  const finger = { left: 388, top: 588, right: 412, bottom: 612 };
  assert.deepEqual(placeMenu(menu, finger, desktop, { side: 'above' }), { left: 388, top: 588 - 4 - 150, maxHeight: 784 });
  const high = { left: 388, top: 40, right: 412, bottom: 64 };
  assert.deepEqual(placeMenu(menu, high, desktop, { side: 'above' }), { left: 416, top: 40, maxHeight: 784 });
});

const row = (id: string, disabled?: string): MenuItem => ({ kind: 'item', id, label: id, icon: 'plus', disabled, run() {} });
const separator: MenuItem = { kind: 'separator' };
const ids = (items: MenuItem[]) => items.map(item => item.kind === 'item' ? item.id : '-');

test('tidy drops leading, trailing, and doubled separators', () => {
  assert.deepEqual(ids(tidy([separator, row('a'), separator, separator, row('b'), separator])), ['a', '-', 'b']);
  assert.deepEqual(tidy([separator, separator]), []);
});

test('step wraps, skips separators, and lands on disabled rows', () => {
  const items = [row('a'), separator, row('b', 'Not now'), separator, row('c')];
  assert.equal(step(items, -1, 'ArrowDown'), 0);
  assert.equal(step(items, -1, 'ArrowUp'), 4);
  assert.equal(step(items, 0, 'ArrowDown'), 2);
  assert.equal(step(items, 2, 'ArrowDown'), 4);
  assert.equal(step(items, 4, 'ArrowDown'), 0);
  assert.equal(step(items, 0, 'ArrowUp'), 4);
  assert.equal(step(items, 4, 'ArrowUp'), 2);
  assert.equal(step(items, 2, 'Home'), 0);
  assert.equal(step(items, 0, 'End'), 4);
  assert.equal(step([separator], -1, 'ArrowDown'), -1);
});
