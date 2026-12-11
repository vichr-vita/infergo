import assert from 'node:assert/strict';
import test from 'node:test';
import { litAt, pathLength, pointAlong, travelTime, waveLook, waveSchedule, type WaveWire } from './wave';

const wire = (from: string, to: string, length = waveLook.reach, bus?: 'out' | 'in'): WaveWire => ({ key: `${from}>${to}`, from, to, length, bus });
const end = (timing: { start: number; duration: number } | undefined) => timing!.start + timing!.duration;
const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual}, not ${expected}`);

test('the wave leaves the sources at once and goes on through each node once every wire into it has brought it', () => {
  // in → A → mid → B, with a second input straight into B on a long wire.
  const wave = waveSchedule([wire('in', 'A'), wire('A', 'mid'), wire('mid', 'B'), wire('other', 'B', 10 * waveLook.reach)]);
  const at = (from: string, to: string) => wave.wires.get(`${from}>${to}`)!;
  assert.equal(at('in', 'A').start, 0);
  assert.equal(at('other', 'B').start, 0);
  near(at('A', 'mid').start, end(at('in', 'A')) + waveLook.through, 'A sends it on');
  near(at('mid', 'B').start, end(at('A', 'mid')) + waveLook.through, 'mid sends it on');
  // The long wire takes longer, though not ten times longer, and B waits for the slower of its two.
  near(at('other', 'B').duration, waveLook.wireTime * waveLook.scale[1], 'a long wire');
  assert.ok(end(at('mid', 'B')) > end(at('other', 'B')));
  near(wave.length, end(at('mid', 'B')), 'the wave ends where it reaches B');
});

test('a layer lights only after the one before it, and the wave is over, and dark, once it has reached the last node', () => {
  const wires = [wire('a', 'r1'), wire('b', 'r1'), wire('r1', 'f'), wire('f', 'r2'), wire('b', 'r2', 60)];
  const wave = waveSchedule(wires);
  const lit = (time: number) => litAt(wave, time).map(({ key }) => key).sort();
  assert.deepEqual(lit(0.1), ['a>r1', 'b>r1', 'b>r2']);
  assert.deepEqual(lit(end(wave.wires.get('a>r1')) + waveLook.through + 0.01), ['r1>f']);
  const last = wave.wires.get('f>r2')!;
  const halfway = litAt(wave, last.start + last.duration / 2);
  assert.deepEqual(halfway.map(({ key }) => key), ['f>r2']);
  near(halfway[0]!.share, 0.5, 'halfway along');
  assert.deepEqual(lit(wave.length), []);
  assert.deepEqual(lit(wave.length + 5), []);
  // A short wire is quicker, but never more than the least share of the usual time.
  near(travelTime(1), waveLook.wireTime * waveLook.scale[0], 'a short wire');
});

test('wires on one trunk travel at one speed: out of a broadcast fact they leave together, into an aggregating rule they arrive together', () => {
  const wave = waveSchedule([
    wire('in', 'fact'), wire('fact', 'x', 2 * waveLook.reach, 'out'), wire('fact', 'y', 4 * waveLook.reach, 'out'),
    wire('early', 'sum', 3 * waveLook.reach, 'in'), wire('in', 'mid'), wire('mid', 'late'), wire('late', 'sum', waveLook.reach, 'in'),
  ]);
  const x = wave.wires.get('fact>x')!, y = wave.wires.get('fact>y')!;
  assert.equal(x.start, y.start);
  near(y.duration, 2 * x.duration, 'one speed');
  const early = wave.wires.get('early>sum')!, late = wave.wires.get('late>sum')!;
  near(end(early), end(late), 'arrive together');
  near(early.duration, 3 * late.duration, 'one speed');
  assert.ok(early.start > 0, 'the early wire waits at its source');
});

test('a faster wave keeps its order and takes that many times less time throughout', () => {
  const wires = [wire('a', 'r1'), wire('b', 'r1', 300), wire('r1', 'f'), wire('f', 'sum', 200, 'in'), wire('a', 'sum', 50, 'in')];
  const usual = waveSchedule(wires), fast = waveSchedule(wires, 4);
  near(fast.length, usual.length / 4, 'the whole wave');
  for (const [key, { start, duration }] of usual.wires) {
    near(fast.wires.get(key)!.start, start / 4, `${key} starts`);
    near(fast.wires.get(key)!.duration, duration / 4, `${key} travels`);
  }
});

test('a cycle never holds the wave up for good', () => {
  const wave = waveSchedule([wire('in', 'a'), wire('a', 'b'), wire('b', 'a'), wire('b', 'out'), wire('x', 'y'), wire('y', 'x')]);
  assert.equal(wave.wires.size, 6);
  assert.ok(Number.isFinite(wave.length));
  const ab = wave.wires.get('a>b')!;
  assert.ok(ab.start > wave.wires.get('in>a')!.start);
  assert.ok(wave.wires.get('b>out')!.start > ab.start);
  assert.deepEqual(waveSchedule([]), { wires: new Map(), length: 0 });
});

test('the light runs along a wire path and on past its ends', () => {
  const path = { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], along: [0, 10, 20], length: 20 };
  assert.deepEqual(pointAlong(path, 15), { x: 10, y: 5 });
  assert.deepEqual(pointAlong(path, -4), { x: -4, y: 0 });
  assert.deepEqual(pointAlong(path, 23), { x: 10, y: 13 });
  assert.equal(pathLength('M0,0 L30,40'), 50);
});
