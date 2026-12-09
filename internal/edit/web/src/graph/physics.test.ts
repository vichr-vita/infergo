import assert from 'node:assert/strict';
import test from 'node:test';
import { motion, Simulation, type Body, type Link } from './physics';

const frame = 1 / 60;

/** A row of bodies 200 wide and 36 tall, 40 apart, each wired to the next, as Organize would lay out a chain. */
function chain(count: number): { bodies: Body[]; links: Link[] } {
  const bodies = Array.from({ length: count }, (_, index) => ({ keys: [`n${index}`], rect: { x: index * 240, y: 0, width: 200, height: 36 } }));
  return { bodies, links: bodies.slice(1).map((_, index) => ({ from: index, to: index + 1 })) };
}

/** Steps until the simulation sleeps, at most `seconds`. Returns the frames it took. */
function settle(simulation: Simulation, seconds = 6, each?: () => void): number {
  let frames = 0;
  while (simulation.awake && frames < seconds / frame) { simulation.advance(frame); frames++; each?.(); }
  return frames;
}

test('an undisturbed graph is asleep and on its anchors', () => {
  const simulation = new Simulation();
  const { bodies, links } = chain(3);
  simulation.setWorld(bodies, links);
  assert.equal(simulation.awake, false);
  assert.equal(simulation.advance(frame), false);
  assert.deepEqual(simulation.displaced(), []);
});

test('a dragged body leads its wired neighbours a little way, each hop less, and they hang there while it is held still', () => {
  const simulation = new Simulation();
  const { bodies, links } = chain(4);
  bodies.push({ keys: ['apart'], rect: { x: 0, y: 400, width: 200, height: 36 } });
  simulation.setWorld(bodies, links, 0);
  simulation.drag({ x: 0, y: 300 });
  settle(simulation);
  assert.equal(simulation.awake, false, 'asleep while held still');
  const [first, second, third] = ['n1', 'n2', 'n3'].map(key => simulation.offset(key)!.y);
  assert.ok(first! > 20 && first! < motion.reach / 2, `the neighbour follows part of the way: ${first}`);
  assert.ok(second! > 1 && second! < first! / 2 && third! < second!, `each hop follows less: ${first}, ${second}, ${third}`);
  assert.equal(simulation.offset('n0'), undefined, 'the held body is on its anchor, which the pointer moves');
  assert.equal(simulation.offset('apart'), undefined, 'a body with no wire to it does not move');
  // The next move of the pointer wakes it.
  simulation.drag({ x: 0, y: 310 });
  assert.equal(simulation.awake, true);
});

test('released, everything springs back past its anchor once and comes to rest exactly on it', () => {
  const simulation = new Simulation();
  const { bodies, links } = chain(3);
  simulation.setWorld(bodies, links, 0);
  simulation.drag({ x: 0, y: 200 });
  settle(simulation);
  simulation.release(false);
  simulation.setWorld([{ keys: ['n0'], rect: { ...bodies[0]!.rect, y: 200 } }, ...bodies.slice(1)], links);
  let lowest = 0;
  const frames = settle(simulation, 6, () => { lowest = Math.min(lowest, simulation.offset('n1')?.y ?? 0); });
  assert.ok(lowest < -1, `the neighbour overshoots its anchor: ${lowest}`);
  assert.ok(frames < 2 / frame, `at rest within two seconds: ${frames} frames`);
  assert.equal(simulation.awake, false);
  assert.deepEqual(simulation.displaced(), []);
});

test('a drag that is cancelled springs the held body back to where it was picked up', () => {
  const simulation = new Simulation();
  const { bodies, links } = chain(2);
  simulation.setWorld(bodies, links, 0);
  simulation.drag({ x: 30, y: 120 });
  simulation.release(true);
  simulation.setWorld(bodies, links);
  assert.deepEqual(simulation.offset('n0'), { x: 30, y: 120 });
  settle(simulation);
  assert.deepEqual(simulation.displaced(), []);
});

test('the nodes of one body move as one piece', () => {
  const simulation = new Simulation();
  const bodies: Body[] = [
    { keys: ['held'], rect: { x: 0, y: 0, width: 200, height: 36 } },
    { keys: ['rule', 'result'], rect: { x: 240, y: 0, width: 200, height: 68 } },
  ];
  simulation.setWorld(bodies, [{ from: 0, to: 1 }], 0);
  simulation.drag({ x: 0, y: 150 });
  simulation.advance(frame);
  simulation.advance(frame);
  assert.ok(simulation.offset('rule')!.y > 0);
  assert.deepEqual(simulation.offset('rule'), simulation.offset('result'));
});

test('a wire that runs left to right at rest never folds, however its ends are thrown', () => {
  const simulation = new Simulation();
  const { bodies, links } = chain(3);
  simulation.setWorld(bodies, links);
  simulation.kick('n0', { x: 4000, y: 0 });
  simulation.kick('n2', { x: -4000, y: 300 });
  const x = (key: string, index: number) => bodies[index]!.rect.x + (simulation.offset(key)?.x ?? 0);
  let narrowest = Infinity;
  settle(simulation, 6, () => {
    narrowest = Math.min(narrowest, x('n1', 1) - (x('n0', 0) + 200), x('n2', 2) - (x('n1', 1) + 200));
  });
  assert.ok(narrowest >= motion.flowGap - 1e-6, `the narrowest gap between a source and its target: ${narrowest}`);
  assert.deepEqual(simulation.displaced(), []);
});

test('bodies make room for the held one and return when it has gone, and anchors that overlap are left alone', () => {
  const simulation = new Simulation();
  const bodies: Body[] = [
    { keys: ['held'], rect: { x: 0, y: 0, width: 200, height: 36 } },
    { keys: ['below'], rect: { x: 0, y: 100, width: 200, height: 36 } },
    { keys: ['under'], rect: { x: 60, y: 10, width: 200, height: 36 } },
  ];
  simulation.setWorld(bodies, [], 0);
  // Dragged down until it covers the upper half of `below`.
  simulation.drag({ x: 0, y: 80 });
  settle(simulation);
  const pushed = simulation.offset('below')!;
  assert.ok(100 + pushed.y >= 80 + 36, `below has moved out from under the held body: ${pushed.y}`);
  assert.equal(pushed.x, 0, 'along the axis of least overlap');
  assert.equal(simulation.offset('under'), undefined, 'a body that overlapped the held one at rest stays');
  simulation.drag({ x: 0, y: 0 });
  settle(simulation);
  simulation.release(true);
  simulation.setWorld(bodies, []);
  settle(simulation);
  assert.deepEqual(simulation.displaced(), []);
});

test('a body the held one is dragged across steps aside, then slips back behind it instead of being pushed along', () => {
  const simulation = new Simulation();
  const bodies: Body[] = [
    { keys: ['held'], rect: { x: 0, y: 0, width: 200, height: 36 } },
    { keys: ['inTheWay'], rect: { x: 0, y: 200, width: 200, height: 36 } },
  ];
  simulation.setWorld(bodies, [], 0);
  let furthest = 0;
  for (let y = 0; y <= 600; y += 4) {
    simulation.drag({ x: 0, y });
    simulation.advance(frame);
    furthest = Math.max(furthest, Math.abs(simulation.offset('inTheWay')?.y ?? 0));
  }
  settle(simulation);
  assert.ok(furthest > 10 && furthest < 60, `it moved aside, never far from its anchor: ${furthest}`);
  assert.ok(Math.abs(simulation.offset('inTheWay')?.y ?? 0) < 0.01, 'and is back on its anchor once the held body has passed');
});

test('a body pushed by the held one pushes the next along, and all hang still while it is held', () => {
  const simulation = new Simulation();
  const bodies: Body[] = [
    { keys: ['held'], rect: { x: 0, y: 0, width: 200, height: 36 } },
    { keys: ['below'], rect: { x: 0, y: 100, width: 200, height: 36 } },
    { keys: ['lower'], rect: { x: 0, y: 150, width: 200, height: 36 } },
  ];
  simulation.setWorld(bodies, [], 0);
  simulation.drag({ x: 0, y: 90 });
  const frames = settle(simulation);
  assert.ok(frames < 2 / frame, `hanging still within two seconds: ${frames} frames`);
  const below = 100 + simulation.offset('below')!.y, lower = 150 + simulation.offset('lower')!.y;
  assert.ok(below >= 90 + 36, `below has moved out from under the held body: ${below}`);
  assert.ok(lower >= below + 36, `and has pushed lower out of its own way: ${lower}`);
});

test('a glide returns every node on its own, later ones waiting their turn, and without overshooting by more than a unit', () => {
  const simulation = new Simulation();
  simulation.glide(new Map([['near', { x: -300, y: 40 }], ['far', { x: -300, y: 40 }]]), key => key === 'far' ? 0.1 : 0);
  assert.equal(simulation.gliding, true);
  simulation.advance(frame);
  assert.ok(simulation.offset('near')!.x > -300);
  assert.deepEqual(simulation.offset('far'), { x: -300, y: 40 }, 'still waiting');
  let furthest = 0;
  const frames = settle(simulation, 6, () => { furthest = Math.max(furthest, simulation.offset('near')?.x ?? 0, simulation.offset('far')?.x ?? 0); });
  assert.ok(furthest < 1, `overshoot: ${furthest}`);
  assert.ok(frames < 1.2 / frame, `a glide of 300 units ends within 1.2 seconds: ${frames} frames`);
  assert.equal(simulation.gliding, false);
  assert.deepEqual(simulation.displaced(), []);
});
