import assert from 'node:assert/strict';
import test from 'node:test';
import { cloudOf, dustLook, glowLight, moteAt, spreadOf } from './dust';

const rule = { width: 200, height: 36 };

test('a node keeps its own cloud: the same for its key and size, another for another node', () => {
  assert.deepEqual(cloudOf('rule:BaseBonus', rule), cloudOf('rule:BaseBonus', rule));
  assert.notEqual(JSON.stringify(cloudOf('rule:BaseBonus', rule)), JSON.stringify(cloudOf('rule:RoleRate', rule)));
  // A wider node gets more of it.
  const wide = cloudOf('rule:BaseBonus', { width: 320, height: 36 });
  assert.ok(wide.puffs.length > cloudOf('rule:BaseBonus', { width: 120, height: 36 }).puffs.length);
  assert.ok(wide.motes.length > cloudOf('rule:BaseBonus', { width: 120, height: 36 }).motes.length);
});

test('the haze spreads past every edge of the node, and its motes lie outside the node within the reach', () => {
  for (const key of ['rule:BaseBonus', 'fact:salaryCents', 'rule:IsBonusEligible']) {
    const size = key.startsWith('fact:') ? { width: 140, height: 26 } : rule;
    const { puffs, motes } = cloudOf(key, size);
    const left = Math.min(...puffs.map(puff => puff.x - puff.radius)), right = Math.max(...puffs.map(puff => puff.x + puff.radius));
    const top = Math.min(...puffs.map(puff => puff.y - puff.radius)), bottom = Math.max(...puffs.map(puff => puff.y + puff.radius));
    assert.ok(left < -dustLook.reach / 2 && right > size.width + dustLook.reach / 2, `${key} spreads along`);
    assert.ok(top < -dustLook.reach / 2 && bottom > size.height + dustLook.reach / 2, `${key} spreads across`);
    for (const mote of motes) {
      const outside = Math.max(-mote.x, mote.x - size.width, -mote.y, mote.y - size.height);
      assert.ok(outside > 0 && outside <= dustLook.reach, `${key} mote at ${mote.x}, ${mote.y}`);
    }
  }
});

test('a haze is painted in a box that holds every puff whole', () => {
  const { puffs, box } = cloudOf('rule:BaseBonus', rule);
  for (const puff of puffs) {
    assert.ok(puff.x - puff.radius >= box.x && puff.x + puff.radius <= box.x + box.width);
    assert.ok(puff.y - puff.radius >= box.y && puff.y + puff.radius <= box.y + box.height);
  }
});

test('a mote wanders round its place and twinkles, never far and never out', () => {
  const { motes } = cloudOf('rule:BaseBonus', rule);
  for (let seconds = 0; seconds < 60; seconds += 0.7) {
    for (const mote of motes) {
      const at = moteAt(mote, seconds);
      assert.ok(Math.abs(at.x - mote.x) <= mote.drift + 1e-9 && Math.abs(at.y - mote.y) <= mote.drift + 1e-9);
      assert.ok(at.alpha >= mote.alpha * 0.2 - 1e-9 && at.alpha <= mote.alpha + 1e-9);
    }
  }
  // It moves: a mote is somewhere else a quarter of its loop later.
  const mote = motes[0]!, start = moteAt(mote, 0), later = moteAt(mote, mote.period / 4);
  assert.ok(Math.hypot(later.x - start.x, later.y - start.y) > 1);
});

test('a cloud is brighter under the pointer, brighter still when selected, fainter dimmed, and gone isolated out', () => {
  assert.equal(glowLight.out, 0);
  assert.ok(glowLight.dim < glowLight.rest && glowLight.rest < glowLight.hover && glowLight.hover < glowLight.selected);
  assert.equal(spreadOf(glowLight.rest), 1);
  assert.equal(spreadOf(glowLight.dim), 1);
  assert.ok(spreadOf(glowLight.selected) > spreadOf(glowLight.hover) && spreadOf(glowLight.hover) > 1);
});
