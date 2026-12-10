import assert from 'node:assert/strict';
import test from 'node:test';
import { ambient, generateSky, layers, placeLayer, twinkleAt } from './starfield';

test('the sky is the same on every load, and every star lies in its tile', () => {
  const sky = generateSky();
  assert.deepEqual(sky, generateSky());
  sky.forEach((stars, index) => {
    const layer = layers[index]!;
    assert.equal(stars.length, layer.count);
    for (const star of stars) {
      assert.ok(star.x >= 0 && star.x < layer.tile && star.y >= 0 && star.y < layer.tile);
      assert.ok(star.radius >= layer.radius[0] && star.radius <= layer.radius[1]);
    }
  });
  // A few faintly coloured stars, never most of them.
  const all = sky.flat();
  const tinted = all.filter(star => star.tint !== 'plain').length;
  assert.ok(tinted > 0 && tinted < all.length / 5);
});

test('each depth follows a share of the pan, the far one least', () => {
  const size = { width: 1440, height: 900 };
  const shifts = layers.map(layer => {
    const at = placeLayer(layer, { x: 0, y: 0, k: 1 }, size);
    const panned = placeLayer(layer, { x: 1000, y: -500, k: 1 }, size);
    assert.equal(at.scale, 1);
    assert.equal(at.period, layer.tile);
    return { x: panned.x - at.x, y: panned.y - at.y };
  });
  for (let index = 1; index < shifts.length; index++) assert.ok(shifts[index]!.x > shifts[index - 1]!.x);
  assert.ok(shifts.every(shift => shift.x > 0 && shift.x < 1000 && shift.y < 0 && shift.y > -500));
});

test('zooming spreads each depth about the middle of the view, and never as far as the graph scales', () => {
  const size = { width: 1440, height: 900 };
  for (const layer of layers) {
    const out = placeLayer(layer, { x: 0, y: 0, k: 0.05 }, size);
    assert.ok(out.scale < 1 && out.scale > 0.5);
    // The middle of the view stays where it was: x × scale + offset = x at the centre.
    assert.ok(Math.abs(size.width / 2 * out.scale + out.x - size.width / 2) < 1e-9);
    // Even at the lowest zoom a tile is wider than the screen, so no repeat shows side by side.
    assert.ok(out.period > size.width);
  }
});

test('some stars twinkle, most do not, and one that does dims and returns to its full light once a period', () => {
  const all = generateSky().flat();
  const twinkling = all.filter(star => star.twinkle);
  assert.ok(twinkling.length > all.length / 20 && twinkling.length < all.length / 4, `${twinkling.length} of ${all.length}`);
  for (const star of all.filter(star => !star.twinkle).slice(0, 20)) assert.equal(twinkleAt(star, 12.3), 1);
  for (const star of twinkling) {
    const { period, phase } = star.twinkle!;
    assert.ok(period >= ambient.period[0] && period <= ambient.period[1]);
    // Full light where its turn begins, dimmest half a period on, and never outside the two.
    assert.ok(Math.abs(twinkleAt(star, -phase * period) - 1) < 1e-9);
    assert.ok(Math.abs(twinkleAt(star, (0.5 - phase) * period) - (1 - ambient.depth)) < 1e-9);
    assert.ok(Math.abs(twinkleAt(star, 3) - twinkleAt(star, 3 + period)) < 1e-9);
  }
});
