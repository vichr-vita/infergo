import assert from 'node:assert/strict';
import test from 'node:test';
import { plateBox, restPlates, type PlateFact } from './plates';

const fact = (key: string, x: number, y: number, priority = 0, side: PlateFact['side'] = 'before'): PlateFact =>
  ({ key, priority, side, pill: { x, y, width: 100, height: 26 }, plate: { width: 160, height: 36 } });

test('a plate ends at the out port over its pill, or starts just past it', () => {
  const pill = { x: 0, y: 0, width: 100, height: 26 };
  assert.deepEqual(plateBox(pill, { width: 160, height: 36 }, 'before', 2), { x: -58, y: -5, width: 160, height: 36 });
  assert.deepEqual(plateBox(pill, { width: 160, height: 36 }, 'after', 2), { x: 110, y: -5, width: 160, height: 36 });
});

test('a fact is named at rest on its own side when nothing is in the way', () => {
  assert.deepEqual([...restPlates([fact('fact:a', 0, 0)], [], 2)], [['fact:a', 'before']]);
});

test('a plate stays inside the part of the canvas on screen', () => {
  assert.deepEqual([...restPlates([fact('fact:a', 0, 0)], [], 2, { x: 0, y: -100, width: 1000, height: 200 })], [['fact:a', 'after']]);
  assert.equal(restPlates([fact('fact:a', 0, 0)], [], 2, { x: 0, y: -100, width: 200, height: 200 }).size, 0);
});

test('a plate in the way of a rule card moves to the other side, else the fact stays blank', () => {
  const card = { x: -120, y: -20, width: 100, height: 60 };
  assert.deepEqual([...restPlates([fact('fact:a', 0, 0)], [card], 2)], [['fact:a', 'after']]);
  const right = { x: 105, y: -20, width: 100, height: 60 };
  assert.equal(restPlates([fact('fact:a', 0, 0)], [card, right], 2).size, 0);
});

test('plates never cover another pill or another plate, and the higher priority goes first', () => {
  // b sits where a's plate would go; a is an input (priority 0), b a docked result (3).
  const facts = [fact('fact:b', -150, 0, 3), fact('fact:a', 0, 0, 0)];
  const sides = restPlates(facts, [], 2);
  assert.equal(sides.get('fact:a'), 'after', 'a cannot cover the pill of b, so its plate goes after');
  assert.equal(sides.get('fact:b'), 'before');
  // Two facts one above the other, too close for both plates: the first by priority is named.
  const stacked = [fact('fact:late', 0, 30, 2), fact('fact:early', 0, 0, 1)];
  assert.deepEqual([...restPlates(stacked, [], 2)], [['fact:early', 'after']]);
});
