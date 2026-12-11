import assert from 'node:assert/strict';
import test from 'node:test';
import { driftAt, driftOf, floatLook } from './float';
import { ambient } from './starfield';

const keys = ['rule:BaseBonus', 'rule:RoleRate', 'fact:salaryCents', 'fact:baseBonusCents', 'cluster:bonus.go', 'rule:IsBonusEligible'];

test('a card keeps its own float, within its reach, on a loop that comes back to where it started', () => {
  assert.deepEqual(driftOf('rule:BaseBonus'), driftOf('rule:BaseBonus'));
  assert.notEqual(JSON.stringify(driftOf('rule:BaseBonus')), JSON.stringify(driftOf('rule:RoleRate')));
  const [, most] = floatLook.reach;
  for (const key of keys) {
    const drift = driftOf(key);
    for (let seconds = 0; seconds < drift.period; seconds += 0.1) {
      const at = driftAt(drift, seconds);
      assert.ok(Math.abs(at.x) <= most && Math.abs(at.y) <= most, `${key} at ${seconds}`);
    }
    const start = driftAt(drift, 3), again = driftAt(drift, 3 + drift.period);
    assert.ok(Math.abs(start.x - again.x) < 1e-9 && Math.abs(start.y - again.y) < 1e-9);
  }
});

test('a wire bent on a beat to where its card floats half a beat later stays within a unit of the card until the next', () => {
  const beat = 1 / ambient.rate;
  let worst = 0;
  for (const key of keys) {
    const drift = driftOf(key);
    for (let bent = 0; bent < drift.period; bent += 0.25) {
      const wire = driftAt(drift, bent + beat / 2);
      for (let since = 0; since <= beat; since += beat / 20) {
        const card = driftAt(drift, bent + since);
        worst = Math.max(worst, Math.hypot(card.x - wire.x, card.y - wire.y));
      }
    }
  }
  assert.ok(worst < 0.75, `${worst} units apart at worst`);
});

test('the loop the compositor plays, straight between its samples, is never a tenth of a unit off the float', () => {
  for (const key of keys) {
    const drift = driftOf(key);
    const step = drift.period / floatLook.loopSamples;
    for (let index = 0; index < floatLook.loopSamples; index++) {
      const a = driftAt(drift, step * index), b = driftAt(drift, step * (index + 1)), middle = driftAt(drift, step * (index + 0.5));
      assert.ok(Math.hypot((a.x + b.x) / 2 - middle.x, (a.y + b.y) / 2 - middle.y) < 0.1, key);
    }
  }
});
