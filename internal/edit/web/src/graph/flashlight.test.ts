import assert from 'node:assert/strict';
import test from 'node:test';
import { distanceToPolyline, flattenPath, nearestWire, polylineOf } from './flashlight';

test('a wire path flattens to points along its lines and curves, ends included', () => {
  assert.deepEqual(flattenPath('M0,0 L10,0 L10,5'), [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }]);
  // A forward wire as layout.ts writes it: one horizontal S-curve.
  const curve = flattenPath('M0,0 C50,0 50,100 100,100', 6);
  assert.deepEqual(curve[0], { x: 0, y: 0 });
  assert.deepEqual(curve.at(-1), { x: 100, y: 100 });
  for (let i = 1; i < curve.length; i++) {
    const gap = Math.hypot(curve[i]!.x - curve[i - 1]!.x, curve[i]!.y - curve[i - 1]!.y);
    assert.ok(gap <= 6, `points ${i - 1} and ${i} are ${gap} apart`);
    assert.ok(curve[i]!.x >= curve[i - 1]!.x, 'a forward curve never runs back');
  }
  // A rounded corner of a backward wire: a quadratic that stays inside its corner.
  const corner = flattenPath('M0,0 L20,0 Q30,0 30,10 L30,40');
  assert.deepEqual(corner.at(-1), { x: 30, y: 40 });
  assert.ok(corner.every(point => point.x <= 30 && point.y <= 40 && point.y >= 0));
  assert.throws(() => flattenPath('M0,0 A5,5 0 0 1 10,10'), /unexpected command/);
});

test('the distance to a wire is to its nearest point, its ends included', () => {
  const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
  assert.equal(distanceToPolyline({ x: 50, y: 20 }, line), 20);
  assert.equal(distanceToPolyline({ x: 120, y: 50 }, line), 20);
  assert.equal(distanceToPolyline({ x: -30, y: -40 }, line), 50);
});

test('only the nearest wire within reach lights, even when another also comes within it', () => {
  const upper = polylineOf('M0,0 L200,0'), lower = polylineOf('M0,30 C60,30 140,30 200,30');
  const wires = [['upper', upper], ['lower', lower]] as const;
  assert.deepEqual(nearestWire({ x: 100, y: 10 }, wires, 72), { keys: ['upper'], distance: 10 });
  assert.deepEqual(nearestWire({ x: 100, y: 22 }, wires, 72)?.keys, ['lower']);
  // Out of reach of both: nothing lights.
  assert.equal(nearestWire({ x: 100, y: 120 }, wires, 72), undefined);
  // Reach is measured to the wire, not its box: a point beside a long diagonal's box but far from the line.
  const diagonal = polylineOf('M0,0 L100,100');
  assert.equal(nearestWire({ x: 95, y: 5 }, [['diagonal', diagonal]], 40), undefined);
  assert.deepEqual(nearestWire({ x: 95, y: 5 }, [['diagonal', diagonal]], 70)?.keys, ['diagonal']);
});

test('wires that run together where the pointer is, like the wires down the trunk to docked results, light together', () => {
  // Two wires share a stub and a trunk at x = 100, then part for their targets.
  const high = polylineOf('M0,0 L100,0 L100,-80 L200,-80'), low = polylineOf('M0,0 L100,0 L100,80 L200,80');
  const wires = [['high', high], ['low', low]] as const;
  assert.deepEqual(nearestWire({ x: 50, y: 10 }, wires, 72)?.keys, ['high', 'low']);
  // Where they have parted, only the nearer one lights.
  assert.deepEqual(nearestWire({ x: 150, y: 70 }, wires, 72)?.keys, ['low']);
});
