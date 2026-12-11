import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceWaves, litAt, pathLength, pointAlong, travelTime, waveLook, waveSchedule, type WaveFlight, type WaveWire } from './wave';

const wire = (from: string, to: string, length = waveLook.reach, trunk?: string): WaveWire => ({ key: `${from}>${to}`, from, to, length, trunk });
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

test('the lights down one trunk, into a rule\'s docked results, are at one point of it on every wire; other wires keep their own time', () => {
  const radius = waveLook.radius;
  const wave = waveSchedule([
    wire('in', 'rule'), wire('rule', 'short', 30, 'rule:below'), wire('rule', 'long', 90, 'rule:below'),
    wire('in', 'x', 2 * waveLook.reach), wire('in', 'y', 4 * waveLook.reach),
  ]);
  const short = wave.wires.get('rule>short')!, long = wave.wires.get('rule>long')!;
  assert.equal(short.start, long.start);
  // The light's centre runs from `radius` before a wire's start to `radius` past its end (Wave.#draw).
  const centre = (timing: { start: number; duration: number }, length: number, time: number) =>
    -radius + (time - timing.start) / timing.duration * (length + 2 * radius);
  for (const time of [0.05, 0.2, 0.35]) near(centre(short, 30, short.start + time), centre(long, 90, long.start + time), `at ${time} s`);
  // Off a trunk, a wire's time follows its own length, even out of one node.
  near(wave.wires.get('in>x')!.duration, travelTime(2 * waveLook.reach), 'x');
  near(wave.wires.get('in>y')!.duration, travelTime(4 * waveLook.reach), 'y');
});

test('a faster wave keeps its order and takes that many times less time throughout', () => {
  const wires = [wire('a', 'r1'), wire('b', 'r1', 300), wire('r1', 'f'), wire('f', 'sum', 200), wire('r1', 'res', 40, 'r1:below'), wire('r1', 'res2', 70, 'r1:below')];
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

// A wave through one wire, as long as that wire takes.
const oneWire = (key = 'a>b') => waveSchedule([wire(...(key.split('>') as [string, string]))]);
const flightOf = (): WaveFlight => ({ waves: [], last: undefined });

test('the first wave leaves after the first calm, and the next after the interval, without waiting for it to finish', () => {
  const flight = flightOf();
  const schedule = oneWire();
  const interval = schedule.length / 2;
  let launched = 0;
  const launch = () => { launched++; return schedule; };
  const step = (clock: number) => advanceWaves(flight, clock, interval, launch);
  near(step(0).untilNext, waveLook.first, 'before the first wave');
  assert.equal(launched, 0);
  step(waveLook.first);
  assert.equal(launched, 1);
  near(step(waveLook.first + interval / 2).untilNext, interval / 2, 'until the second');
  assert.equal(launched, 1);
  // The first wave is still in flight when the second leaves.
  step(waveLook.first + interval);
  assert.equal(launched, 2);
  assert.equal(flight.waves.length, 2);
});

test('waves in flight together light their wires together, each at its own time, and one wire twice is two lights', () => {
  const flight = flightOf();
  const schedule = oneWire();
  const duration = schedule.wires.get('a>b')!.duration;
  const interval = duration / 2;
  const at = (clock: number) => advanceWaves(flight, clock, interval, () => schedule).lit;
  at(waveLook.first);
  const lit = at(waveLook.first + interval);
  assert.deepEqual(lit.map(({ key }) => key), ['a>b', 'a>b']);
  near(lit[0]!.share, 0.5, 'the older wave');
  near(lit[1]!.share, 0, 'the newer wave');
});

test('a wave that has finished is dropped, and with none in flight nothing is lit until the next is due', () => {
  const flight = flightOf();
  const schedule = oneWire();
  const step = (clock: number) => advanceWaves(flight, clock, 60, () => schedule);
  step(waveLook.first);
  assert.equal(flight.waves.length, 1);
  const done = step(waveLook.first + schedule.length);
  assert.equal(flight.waves.length, 0);
  assert.deepEqual(done.lit, []);
  near(done.untilNext, 60 - schedule.length, 'until the next wave');
});

test('a shorter interval, or a clock that jumped, sends one wave, not a burst, and an empty graph sends none', () => {
  const flight = flightOf();
  const schedule = oneWire();
  let launched = 0;
  const step = (clock: number, interval: number) => advanceWaves(flight, clock, interval, () => { launched++; return schedule; });
  step(waveLook.first, 60);
  assert.equal(launched, 1);
  // The interval drops from 60 s to 5 s, and the clock is far past several of them.
  const jumped = step(waveLook.first + 100, 5);
  assert.equal(launched, 2);
  near(jumped.untilNext, 5, 'the next counts from this one');
  step(waveLook.first + 100.1, 5);
  assert.equal(launched, 2);

  const empty = flightOf();
  const result = advanceWaves(empty, waveLook.first, 5, () => waveSchedule([]));
  assert.deepEqual(empty.waves, []);
  assert.deepEqual(result.lit, []);
  near(result.untilNext, 5, 'an empty graph tries again after the interval');
});
