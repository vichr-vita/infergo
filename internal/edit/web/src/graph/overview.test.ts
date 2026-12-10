import assert from 'node:assert/strict';
import test from 'node:test';
import { metrics } from './layout';
import { declutter, factBox, factSize, partsAt, ruleSize, type OverviewFact, type OverviewRule } from './overview';

const rule = (key: string, x: number, y: number, one = 100, two?: number, docked: string[] = []): OverviewRule =>
  ({ key, rect: { x, y, width: 150, height: 36 }, text: two === undefined ? { one } : { one, two }, docked });
const fact = (key: string, x: number, y: number, priority = 0, side: OverviewFact['side'] = 'left'): OverviewFact =>
  ({ key, rect: { x, y, width: 120, height: 26 }, text: 80, priority, side });
// A fact with a 16-character name, 7 units a character at 12 px.
const named = (key: string, x: number, y: number, priority = 0, dock?: OverviewFact['dock']): OverviewFact =>
  ({ key, rect: { x, y, width: 120, height: 26 }, text: 112, chars: 16, priority, side: 'right', ...(dock ? { dock } : {}) });

test('at the detail floor a node keeps its detail size, and text stops shrinking below it', () => {
  assert.deepEqual(ruleSize({ width: 152, height: 36 }, 100, 1, 0.92), { width: 152, height: 36 });
  assert.deepEqual(factSize({ width: 124, height: 26 }, 80, 0.84), { width: 124, height: 26 });
  // At 0.5 an 11 px name is 22 canvas units: the card grows to hold 100 * 22 / 12 of text and 6 px of padding.
  const half = ruleSize({ width: 150, height: 36 }, 100, 1, 0.5);
  assert.equal(Math.round(half.width), Math.round(2 * 2 + 12 + 28 + 100 * 11 / 6 + 12 + 1));
  assert.equal(half.height, 28 + 26);
  assert.equal(factSize({ width: 120, height: 26 }, 80, 0.5).height, 28);
});

test('a card with result chips keeps its detail chip strip width under the overview padding and borders', () => {
  const k = 0.38, detail = { width: 200, height: 54 };
  // A name wrapped to two short lines, so only the chip strip asks for room.
  const inner = (compact: boolean) => ruleSize(detail, 60, 2, k, undefined, undefined, compact).width - (2 / k + Math.max(8, 6 / k) + Math.max(12, 6 / k));
  assert.ok(inner(false) < detail.width - metrics.rule.compactPadX);
  assert.ok(inner(true) >= detail.width - metrics.rule.compactPadX - 1e-9);
});

test('a named pill makes room for its role mark only while icons show', () => {
  const plain = factSize({ width: 0, height: 26 }, 80, 0.8).width;
  assert.equal(factSize({ width: 0, height: 26 }, 80, 0.8, true).width - plain, 18 + Math.max(6, 6 / 0.8) - Math.max(12, 6 / 0.8));
  assert.equal(factSize({ width: 0, height: 26 }, 80, 0.6, true).width, factSize({ width: 0, height: 26 }, 80, 0.6).width);
});

test('the icon tile and the kind icons drop out once they would be under 10 px, the Edit button and the count below 0.8', () => {
  assert.deepEqual(partsAt(0.85), { tile: true, icon: true, controls: true });
  assert.deepEqual(partsAt(0.8), { tile: true, icon: true, controls: true });
  assert.deepEqual(partsAt(0.75), { tile: true, icon: true, controls: false });
  assert.deepEqual(partsAt(0.6), { tile: true, icon: false, controls: false });
  assert.deepEqual(partsAt(0.42), { tile: false, icon: false, controls: false });
});

test('a pill growing left keeps its right edge, and one growing right keeps its left edge', () => {
  const rect = { x: 0, y: 0, width: 100, height: 26 };
  assert.deepEqual(factBox(rect, { width: 160, height: 36 }, 'left'), { x: -60, y: -5, width: 160, height: 36 });
  assert.deepEqual(factBox(rect, { width: 160, height: 36 }, 'right', 10), { x: 0, y: 5, width: 160, height: 36 });
  // Docked under a card it grows down, away from the card; docked over one, up.
  assert.deepEqual(factBox(rect, { width: 160, height: 36 }, 'right', 0, 'under'), { x: 0, y: 0, width: 160, height: 36 });
  assert.deepEqual(factBox(rect, { width: 160, height: 36 }, 'right', 0, 'over'), { x: 0, y: -10, width: 160, height: 36 });
});

test('a lone rule takes one line and grows upwards, leaving its docked result in place', () => {
  const result = fact('fact:r', 16, 42, 3, 'right');
  const out = declutter([rule('rule:A', 0, 0, 100, 60, ['fact:r'])], [result], 0.42);
  assert.deepEqual(out.rules.get('rule:A'), { lines: 1, lift: 1 });
  assert.equal(out.facts.get('fact:r')!.push, 0);
  assert.ok(out.boxes.get('rule:A')!.y < 0);
});

test('a rule with a node right above it grows downwards and draws its docked result lower', () => {
  const out = declutter([rule('rule:A', 0, 0, 100, 60, ['fact:r'])], [fact('fact:above', 0, -30, 0), fact('fact:r', 16, 42, 3, 'right')], 0.42);
  assert.equal(out.rules.get('rule:A')!.lift, 0);
  assert.ok(out.facts.get('fact:r')!.push > 0);
  assert.equal(out.boxes.get('fact:r')!.y > 42, true);
});

test('a rule takes two lines when one line would run into its neighbour on the right', () => {
  const out = declutter([rule('rule:A', 0, 0, 300, 150), rule('rule:B', 450, 0)], [], 0.42);
  assert.equal(out.rules.get('rule:A')!.lines, 2);
});

test('a card with no room for the usual padding takes the tight padding', () => {
  // About 470 units wide at 0.42 with the usual padding, about 462 with the tight one; a fact sits at 464.
  const out = declutter([rule('rule:A', 0, 0, 200)], [fact('fact:right', 464, 0, 2)], 0.42);
  assert.deepEqual(out.rules.get('rule:A'), { lines: 1, lift: 1, tight: true });
  assert.deepEqual(declutter([rule('rule:A', 0, 0, 200)], [], 0.42).rules.get('rule:A'), { lines: 1, lift: 1 });
});

test('facts are named by priority where the grown pill is clear, and the rest stay unnamed', () => {
  // Two facts so close that only one grown pill fits; the input (priority 0) wins.
  const out = declutter([], [fact('fact:derived', 0, 35, 2), fact('fact:input', 0, 0, 0)], 0.42);
  assert.equal(out.facts.get('fact:input')!.rest, true);
  assert.equal(out.facts.get('fact:derived')!.rest, false);
});

test('a rule that boxes in a later one is decided again', () => {
  // B, decided first, would grow up into the room A needs below it; decided again, B grows down instead.
  const a = rule('rule:A', 200, 0, 200, 100), b = rule('rule:B', 100, 60, 150);
  const out = declutter([a, b], [fact('fact:above', 200, -30, 0)], 0.42);
  const [boxA, boxB] = [out.boxes.get('rule:A')!, out.boxes.get('rule:B')!];
  assert.ok(boxA.y + boxA.height <= boxB.y || boxB.x + boxB.width <= boxA.x, JSON.stringify([boxA, boxB]));
});

test('no two boxes overlap when everything fits', () => {
  const rules = [rule('rule:A', 0, 0, 100, 60, ['fact:a']), rule('rule:B', 400, 0)];
  const facts = [fact('fact:a', 16, 42, 3, 'right'), fact('fact:in', -200, 0, 0)];
  const { boxes } = declutter(rules, facts, 0.6);
  const list = [...boxes.values()];
  for (const [index, a] of list.entries()) for (const b of list.slice(index + 1)) {
    assert.ok(!(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height), JSON.stringify([a, b]));
  }
});

test('a fact whose whole name fits nowhere is named with as many characters as fit, at least six, and an ellipsis', () => {
  // A result docked under a card grows only to the right. At 0.5 its whole name needs a pill about 220 units wide;
  // a rule 200 units to the right leaves room for about 13 characters.
  const out = declutter([rule('rule:B', 200, 0)], [named('fact:a', 0, 0, 3, 'under')], 0.5);
  const look = out.facts.get('fact:a')!;
  assert.equal(look.rest, true);
  assert.ok(look.text! < 112 && look.text! >= 7 * 7, JSON.stringify(look));
  assert.ok(out.boxes.get('fact:a')!.x + out.boxes.get('fact:a')!.width <= 200);
  // With room for fewer than six, it is left unnamed.
  assert.equal(declutter([rule('rule:B', 90, 0)], [named('fact:a', 0, 0, 3, 'under')], 0.5).facts.get('fact:a')!.rest, false);
});

test('a rule with no room for any whole look shows its name shortened on one line, clear of its neighbours', () => {
  // At 0.42 one line is about 460 units wide and two about 270, past a fact 220 units to the right, and two lines are
  // too tall for the room between the facts above and below.
  const facts = [fact('fact:above', 0, -40, 2), fact('fact:below', 0, 44, 2), fact('fact:right', 220, 0, 2)];
  const out = declutter([rule('rule:PerformanceBonusRule', 0, 0, 200, 110)], facts, 0.42);
  const look = out.rules.get('rule:PerformanceBonusRule')!;
  assert.ok(look.text !== undefined && look.text < 200 && look.lines === 1 && look.tight, JSON.stringify(look));
  const card = out.boxes.get('rule:PerformanceBonusRule')!;
  for (const key of ['fact:above', 'fact:below', 'fact:right']) {
    const other = out.boxes.get(key)!;
    assert.ok(!(card.x < other.x + other.width && other.x < card.x + card.width && card.y < other.y + other.height && other.y < card.y + card.height), key);
  }
});

test('a growing rule leaves an input room to be named, unless it has no other way to fit', () => {
  // Growing up, the card would cover the room the input above needs for its name; it grows down instead.
  const out = declutter([rule('rule:A', 0, 0, 100)], [named('fact:in', -10, -34)], 0.42);
  assert.equal(out.rules.get('rule:A')!.lift, 0);
  assert.equal(out.facts.get('fact:in')!.rest, true);
});

test('a rule boxed in by the room its neighbours took takes its pick first, and they are decided around it', () => {
  // Found after Organize at zoom 0.365. ConductClear, decided first, grew up into the room TenureEligible's docked
  // result needs when that card grows down, and TenureEligible, with facts above it and to its right, was drawn over them.
  const result = (key: string, x: number, y: number, width: number, text: number, chars: number): OverviewFact =>
    ({ key, rect: { x, y, width, height: 26 }, text, chars, priority: 3, side: 'right', dock: 'under' });
  const rules: OverviewRule[] = [
    { key: 'rule:TenureEligible', rect: { x: 353, y: 575, width: 133, height: 36 }, text: { one: 82, two: 43 }, docked: ['fact:tenureEligible'] },
    { key: 'rule:ConductClear', rect: { x: 199, y: 686, width: 130, height: 36 }, text: { one: 79, two: 49 }, docked: [] },
  ];
  const facts = [
    result('fact:goodPerformance', 215, 533, 152, 108, 15), result('fact:tenureEligible', 369, 617, 144, 101, 14),
    result('fact:employmentEligible', 569, 558, 173, 130, 18),
  ];
  const list = [...declutter(rules, facts, 0.365).boxes];
  for (const [index, [keyA, a]] of list.entries()) for (const [keyB, b] of list.slice(index + 1)) {
    assert.ok(!(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height), `${keyA} / ${keyB}`);
  }
});
