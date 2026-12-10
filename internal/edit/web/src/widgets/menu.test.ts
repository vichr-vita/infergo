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
