import assert from 'node:assert/strict';
import test from 'node:test';
import type { Theme } from '../theme';
import { advance, eclipseAt, eclipseEnd, landed, lightAt, lightChange, type Eclipse, type Flight } from './timeline';

const modes: Theme[] = ['space', 'light'];
const other = (theme: Theme): Theme => (theme === 'space' ? 'light' : 'space');
/** The far corner of the page, in the units of `lightAt`. */
const corner = 0.64;

/** What can be seen of a moment: an icon that is not there has no shape. */
const seen = (now: Eclipse) => ({
  travel: now.travel, thumbWidth: now.thumbWidth, iconScale: now.iconScale, rimFlash: now.rimFlash, shimmer: now.shimmer,
  sun: now.discShade && { disc: now.disc, inner: now.rayInner, outer: now.rayOuter, gilt: now.gilt },
  ring: now.ring, glow: now.glow, glint: now.glint,
  moon: now.moon && { warmth: now.moonWarmth, offset: now.occluderOffset, radius: now.occluderRadius },
  idleMoon: now.idleMoon && now.idleMoonScale, idleSun: now.idleSun && now.idleSunScale,
  light: lightAt(now.reach, 0), corner: lightAt(now.reach, corner),
});

test('each direction ends exactly where the other begins', () => {
  for (const to of modes) assert.deepEqual(seen(eclipseAt(to, eclipseEnd[to])), seen(eclipseAt(other(to), 0)), to);
});

test('nothing jumps: every value moves by little from one millisecond to the next', () => {
  for (const to of modes) {
    let last = eclipseAt(to, 0);
    for (let ms = 1; ms <= eclipseEnd[to]; ms++) {
      const now = eclipseAt(to, ms);
      for (const name of Object.keys(now) as (keyof Eclipse)[]) {
        const limit = name === 'shimmerAngle' || name === 'glintAngle' ? 1 : 0.03;
        assert.ok(Math.abs(now[name] - last[name]) <= limit, `${to} ${name} at ${ms} ms: ${last[name]} to ${now[name]}`);
      }
      last = now;
    }
  }
});

test('to Space mode: the sun swallows its rays, the page is dark before the glint, and the moon opens after it', () => {
  const at = (ms: number) => eclipseAt('space', ms);
  // The press dips the thumb by 2%, and nothing has moved yet.
  assert.ok(Math.abs(at(100).thumbWidth - 0.98) < 0.003);
  assert.equal(at(100).travel, 0);
  // The disc grows about 1.8 times.
  assert.ok(Math.abs(at(2000).disc / at(0).disc - 1.8) < 0.02);
  // The rays are dark at 1.5 s, half gold from the tip at 1.6 s, and gone in the disc at 1.93 s.
  assert.equal(at(1500).gilt, 0);
  assert.ok(at(1590).gilt > 0.4 && at(1590).gilt < 0.8);
  assert.ok(at(1933).rayOuter < at(1933).disc);
  // Page dark at 44% of the way, the glint at its peak at about 48%, the crescent from 57% on.
  assert.ok(lightAt(at(1867).reach, 0) < 0.04);
  assert.ok(Math.abs(at(1867).travel - 0.44) < 0.01);
  assert.ok(at(1867).glint < 0.2);
  assert.equal(at(2133).glint, 1);
  assert.ok(Math.abs(at(2133).travel - 0.487) < 0.005);
  assert.equal(at(2600).moon, 0);
  assert.ok(at(2933).occluderOffset > 0.05);
  // Darkest during totality, and back to full once the crescent is open.
  assert.equal(at(2133).dim, 0.4);
  assert.equal(at(3533).dim, 0);
  // The thumb goes past its rest by under 1%.
  const furthest = Math.max(...Array.from({ length: 4300 }, (_, ms) => at(ms).travel));
  assert.ok(furthest > 1.005 && furthest < 1.01);
});

test('to Corpo mode: a shimmer on the press, the crescent closes, the glint peaks, and only then light opens', () => {
  const at = (ms: number) => eclipseAt('light', ms);
  assert.ok(at(133).shimmer === 1 && at(500).shimmer === 0);
  // It runs from the upper horn down the left side to the lower right one.
  assert.ok(at(67).shimmerAngle < 160 && at(200).shimmerAngle > 180 && at(400).shimmerAngle > 280);
  assert.ok(at(1900).ring === 1 && at(1900).occluderOffset === 0);
  assert.equal(at(2500).glint, 1);
  assert.equal(lightAt(at(2500).reach, 0), 0);
  assert.ok(lightAt(at(3167).reach, 0) > 0.6);
  // Rays grow out of the ring in gold, then turn dark.
  assert.ok(at(2933).rayOuter > at(2933).disc && at(2933).gilt === 1);
  assert.equal(at(3100).gilt, 0);
  assert.equal(at(4080).disc, 0.078);
});

test('the far corners go dark first and get light last, and no place is ever at an edge', () => {
  for (const to of modes) {
    const { start, end } = lightChange[to];
    const old = to === 'space' ? 1 : 0;
    for (const distance of [0, corner]) {
      assert.equal(lightAt(eclipseAt(to, start).reach, distance), old, 'nothing has changed when the change starts');
      assert.equal(lightAt(eclipseAt(to, end).reach, distance), 1 - old, 'all has changed when it ends');
    }
    for (let ms = start; ms <= end; ms += 10) {
      const { reach } = eclipseAt(to, ms);
      assert.ok(lightAt(reach, 0) >= lightAt(reach, corner));
      for (let distance = 0; distance < corner; distance += 0.01) assert.ok(lightAt(reach, distance) - lightAt(reach, distance + 0.01) < 0.013, 'an edge');
    }
  }
});

/** Runs `flight` to `target` in frames of 16 ms, and returns every moment up to its landing. */
function fly(flight: Flight, target: Theme, frames = Infinity): Flight[] {
  const path = [flight];
  while (frames-- > 0 && !landed(path.at(-1)!, target)) {
    path.push(advance(path.at(-1)!, target, 16));
    assert.ok(path.length < 2000, 'never lands');
  }
  return path;
}

test('a press in mid-flight turns the eclipse round without a jump, and it lands in the mode picked last', () => {
  for (const to of modes) for (const frames of [1, 40, 95, 130, 200, 265]) {
    const out = fly({ to, ms: 0, speed: 1 }, to, frames);
    const back = fly(out.at(-1)!, other(to));
    assert.equal(back.at(-1)!.ms, 0);
    const path = [...out, ...back.slice(1)];
    for (let index = 1; index < path.length; index++) {
      assert.ok(Math.abs(path[index]!.ms - path[index - 1]!.ms) <= 16.01, 'the clock jumps');
      // It turns over several frames, so the motion bends instead of bouncing.
      assert.ok(Math.abs(path[index]!.speed - path[index - 1]!.speed) < 0.2, 'the clock bounces');
    }
    // Pressed once more on the way back, it goes on to where it was heading at first.
    const again = fly(fly(out.at(-1)!, other(to), 20).at(-1)!, to);
    assert.equal(again.at(-1)!.ms, landed(out.at(-1)!, to) ? out.at(-1)!.ms : eclipseEnd[to]);
  }
});
