import assert from 'node:assert/strict';
import test from 'node:test';
import { springs, Simulation, type Body, type Link } from './physics';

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

test('a dragged body leads the whole chain wired to it, each body less than the one before, and they hang there while it is held still', () => {
  const simulation = new Simulation();
  const { bodies, links } = chain(4);
  bodies.push({ keys: ['apart'], rect: { x: 0, y: 400, width: 200, height: 36 } });
  simulation.setWorld(bodies, links, 0);
  simulation.drag({ x: 0, y: 300 });
  settle(simulation);
  assert.equal(simulation.awake, false, 'asleep while held still');
  const [first, second, third] = ['n1', 'n2', 'n3'].map(key => simulation.offset(key)!.y);
  assert.ok(first! > 40 && first! < 70, `the neighbour follows by about a row and no more: ${first}`);
  assert.ok(second! > 15 && second! < first! / 2, `the body two wires away follows less than half as far: ${second}`);
  assert.ok(third! > 5 && third! < second!, `and the last one, which has no wire holding it back, less again: ${third}`);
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
  assert.ok(narrowest >= springs.flowGap - 1e-6, `the narrowest gap between a source and its target: ${narrowest}`);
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
  assert.ok(Math.abs(simulation.offset('inTheWay')?.y ?? 0) < springs.restOffset, 'and is back on its anchor, to less than draws, once the held body has passed');
});

test('a body in the way of the held one leaves by a side where it has room, stays where it has none, and pushes nothing on', () => {
  const held = { keys: ['held'], rect: { x: 0, y: 0, width: 200, height: 36 } };
  const below = { keys: ['below'], rect: { x: 0, y: 100, width: 200, height: 36 } };
  const lower = { keys: ['lower'], rect: { x: 0, y: 150, width: 200, height: 36 } };
  const simulation = new Simulation();
  simulation.setWorld([held, below, lower], [], 0);
  // The held body covers the top of `below`, whose nearest way out is down, where `lower` stands.
  simulation.drag({ x: 0, y: 90 });
  const frames = settle(simulation);
  assert.ok(frames < 2 / frame, `hanging still within two seconds: ${frames} frames`);
  assert.ok(100 + simulation.offset('below')!.y + 36 <= 90, `below has left upward, the side with room: ${simulation.offset('below')!.y}`);
  assert.equal(simulation.offset('lower'), undefined, 'and nothing was pushed on');

  // With a body above it too it has nowhere to go and stays under the held one: it never leaves sideways.
  const boxedIn = new Simulation();
  boxedIn.setWorld([held, below, lower, { keys: ['upper'], rect: { x: 0, y: 46, width: 200, height: 36 } }], [], 0);
  boxedIn.drag({ x: 0, y: 90 });
  settle(boxedIn);
  assert.equal(boxedIn.offset('below'), undefined, 'no room above or below');

  // Wired to the held one, it still does not lean after it: that would draw it further under.
  const wired = new Simulation();
  wired.setWorld([held, below, lower, { keys: ['upper'], rect: { x: 0, y: 46, width: 200, height: 36 } }], [{ from: 1, to: 0 }], 0);
  wired.drag({ x: 60, y: 90 });
  settle(wired);
  const drawn = wired.offset('below') ?? { x: 0, y: 0 };
  assert.ok(Math.hypot(drawn.x, drawn.y) < 1, `no pull on a body under the held one: ${drawn.x}, ${drawn.y}`);
  assert.deepEqual(boxedIn.displaced().filter(key => key !== 'upper'), [], 'and none of its neighbours moved for it');
});

test('a body that leans after the held one never gains on the body it is wired from by more than its wire has room', () => {
  const simulation = new Simulation();
  // Twelve units between source and target leave the wire four of room. The target sits a row lower, so only the
  // flow limits it and not the margin between two boxes.
  const bodies: Body[] = [
    { keys: ['source'], rect: { x: 0, y: 0, width: 200, height: 36 } },
    { keys: ['target'], rect: { x: 212, y: 60, width: 200, height: 36 } },
    { keys: ['held'], rect: { x: 452, y: 60, width: 200, height: 36 } },
  ];
  simulation.setWorld(bodies, [{ from: 0, to: 1 }, { from: 1, to: 2 }], 2);
  let closest = 0;
  simulation.drag({ x: -500, y: 200 });
  settle(simulation, 6, () => { closest = Math.min(closest, (simulation.offset('target')?.x ?? 0) - (simulation.offset('source')?.x ?? 0)); });
  const lean = simulation.offset('target')!, before = simulation.offset('source')!;
  assert.ok(lean.y > 10 && lean.x < -4, `the target leans down and left after the held body: ${lean.x}, ${lean.y}`);
  assert.ok(before.x < 0 && before.x > lean.x, `and its source after it, less far: ${before.x}`);
  assert.ok(closest >= -4.001, `the target never closes on its source by more than the four units of room: ${closest}`);
});

test('a glide returns every node on its own, all in step, and without overshooting by more than a unit', () => {
  const simulation = new Simulation();
  simulation.glide(new Map([['near', { x: -300, y: 40 }], ['far', { x: -150, y: 20 }]]));
  assert.equal(simulation.gliding, true);
  let furthest = 0;
  const frames = settle(simulation, 6, () => {
    const near = simulation.offset('near'), far = simulation.offset('far');
    furthest = Math.max(furthest, near?.x ?? 0, far?.x ?? 0);
    // In step: each is the same share of its way home, so a wire between them never turns round.
    if (near && far) assert.ok(Math.abs(near.x - 2 * far.x) < 1e-6);
  });
  assert.ok(furthest < 1, `overshoot: ${furthest}`);
  assert.ok(frames < 0.6 / frame, `a glide of 300 units ends within 0.6 seconds: ${frames} frames`);
  assert.equal(simulation.gliding, false);
  assert.deepEqual(simulation.displaced(), []);
});

test('a wire never pulls a body into another: it stops a margin short and hangs still', () => {
  const simulation = new Simulation();
  // The held body is wired to `pulled`, and `bystander` sits 30 units below `pulled`, wired to nothing.
  const bodies: Body[] = [
    { keys: ['held'], rect: { x: 0, y: 0, width: 200, height: 36 } },
    { keys: ['pulled'], rect: { x: 240, y: 0, width: 200, height: 36 } },
    { keys: ['bystander'], rect: { x: 240, y: 66, width: 200, height: 36 } },
  ];
  simulation.setWorld(bodies, [{ from: 0, to: 1 }], 0);
  simulation.drag({ x: 0, y: 500 });
  settle(simulation);
  assert.equal(simulation.awake, false, 'asleep while held still');
  assert.equal(simulation.offset('bystander'), undefined, 'nothing pushes the bystander');
  const pulled = simulation.offset('pulled')!.y;
  assert.ok(Math.abs(pulled - (30 - springs.margin)) < 0.5, `the pulled body stops a margin short of the bystander: ${pulled}`);
});

test('a body the held one comes at from the side steps up or down, never as far as its own width', () => {
  const simulation = new Simulation();
  const bodies: Body[] = [
    { keys: ['held'], rect: { x: 400, y: 4, width: 200, height: 36 } },
    { keys: ['inTheWay'], rect: { x: 0, y: 0, width: 200, height: 36 } },
  ];
  simulation.setWorld(bodies, [], 0);
  let furthest = 0;
  // Dragged left until it lies on the other, a little lower than it.
  for (let x = 0; x >= -400; x -= 4) {
    simulation.drag({ x, y: 0 });
    simulation.advance(frame);
    furthest = Math.max(furthest, Math.abs(simulation.offset('inTheWay')?.x ?? 0));
  }
  settle(simulation);
  const aside = simulation.offset('inTheWay')!;
  assert.ok(furthest < 80, `it was never shoved far along the row: ${furthest}`);
  assert.ok(Math.abs(aside.x) < 1 && aside.y < -(36 - 4), `it hangs above the held body, on its own column: ${aside.x}, ${aside.y}`);
});

test('in Corpo mode nothing follows the held body or steps aside for it', () => {
  const simulation = new Simulation();
  simulation.calm = true;
  const bodies: Body[] = [
    { keys: ['held'], rect: { x: 0, y: 0, width: 200, height: 36 } },
    { keys: ['below'], rect: { x: 0, y: 100, width: 200, height: 36 } },
    { keys: ['wired'], rect: { x: 300, y: 0, width: 200, height: 36 } },
  ];
  simulation.setWorld(bodies, [{ from: 0, to: 2 }], 0);
  simulation.drag({ x: 0, y: 80 });
  assert.equal(simulation.advance(frame), false, 'asleep after one frame');
  assert.deepEqual(simulation.displaced(), []);
});

test('let go, the wires pull no more: every body swings home in step, and a kick moves the kicked body alone', () => {
  const simulation = new Simulation();
  const { bodies, links } = chain(6);
  simulation.setWorld(bodies, links, 0);
  simulation.drag({ x: 0, y: 400 });
  settle(simulation);
  simulation.release(false);
  simulation.setWorld([{ keys: ['n0'], rect: { ...bodies[0]!.rect, y: 400 } }, ...bodies.slice(1)], links);
  // Each body is its own spring with the same period, so the ratio between two of them holds all the way home.
  const ratio = simulation.offset('n2')!.y / simulation.offset('n1')!.y;
  let swings = 0, last = 1, stirred = false;
  const frames = settle(simulation, 6, () => {
    const near = simulation.offset('n1')?.y ?? 0, far = simulation.offset('n2')?.y ?? 0;
    if (Math.abs(near) > 2) assert.ok(Math.abs(far / near - ratio) < 0.01, `in step: ${far / near} against ${ratio}`);
    if (Math.abs(near) > 2 && Math.sign(near) !== last) { swings++; last = Math.sign(near); }
  });
  assert.ok(swings >= 3, `the neighbour passes its anchor and comes back, more than once: ${swings}`);
  assert.ok(frames > 0.8 / frame && frames < 1.6 / frame, `at rest in about a second: ${frames} frames`);
  assert.deepEqual(simulation.displaced(), []);
  simulation.kick('n5', { x: 0, y: 300 });
  let swung = 0;
  settle(simulation, 6, () => { swung = Math.max(swung, Math.abs(simulation.offset('n5')?.y ?? 0)); stirred ||= !!simulation.offset('n4'); });
  assert.ok(swung > 5, `the kicked body swings: ${swung}`);
  assert.equal(stirred, false, 'the body wired to it does not follow');
});

test('a body pulled against one that made room stops a margin from it and hangs still', () => {
  const simulation = new Simulation();
  // The held body is dragged down onto `aside`, which steps down. `pulled` is wired to the held body, lies beside
  // it and above `aside`, and follows it down until `aside` is in its way.
  const bodies: Body[] = [
    { keys: ['held'], rect: { x: 0, y: 0, width: 200, height: 36 } },
    { keys: ['aside'], rect: { x: 150, y: 150, width: 200, height: 36 } },
    { keys: ['pulled'], rect: { x: 260, y: 100, width: 200, height: 36 } },
  ];
  simulation.setWorld(bodies, [{ from: 0, to: 2 }], 0);
  simulation.drag({ x: 0, y: 130 });
  const frames = settle(simulation);
  assert.equal(simulation.awake, false, `asleep while held still, after ${frames} frames`);
  const aside = 150 + simulation.offset('aside')!.y, pulled = 100 + simulation.offset('pulled')!.y;
  assert.ok(aside >= 130 + 36, `aside has stepped down from under the held body: ${aside}`);
  assert.ok(Math.abs(aside - (pulled + 36) - springs.margin) < 1, `pulled hangs a margin above it: ${pulled + 36} against ${aside}`);
});

test('a body the author let go of stays where it was put while its neighbours settle, and a slide to it does not overshoot', () => {
  const simulation = new Simulation();
  const { bodies, links } = chain(3);
  simulation.setWorld(bodies, links, 1);
  simulation.drag({ x: 0, y: 300 });
  settle(simulation);
  assert.ok(simulation.offset('n0')!.y > 20, 'its neighbours trail it');
  simulation.release(false);
  const placed = [bodies[0]!, { keys: ['n1'], rect: { ...bodies[1]!.rect, y: 300 } }, bodies[2]!];
  simulation.setWorld(placed, links);
  let strayed = 0;
  settle(simulation, 6, () => { const at = simulation.offset('n1'); strayed = Math.max(strayed, Math.hypot(at?.x ?? 0, at?.y ?? 0)); });
  assert.equal(strayed, 0, 'no wire moves it');
  assert.equal(simulation.awake, false);

  // Set down on another node, it slides to the free spot from where it was dropped, over that node.
  const under = [...placed, { keys: ['under'], rect: { ...bodies[1]!.rect, y: 220 } }];
  simulation.setWorld(under, links, 1);
  simulation.release(false);
  simulation.setWorld(under, links);
  simulation.displace('n1', { x: 0, y: -80 });
  let beyond = 0, fastest = 0, last = -80;
  settle(simulation, 6, () => {
    const y = simulation.offset('n1')?.y ?? 0;
    beyond = Math.max(beyond, y);
    fastest = Math.max(fastest, Math.abs(y - last));
    last = y;
  });
  assert.ok(beyond < 1, `it stops on the spot: ${beyond}`);
  assert.ok(fastest < 20, `it is never thrown there: ${fastest} of 80 in one frame`);
  assert.equal(simulation.offset('n1'), undefined);
});

test('in Corpo mode a kick moves nothing and a glide is over in a third of a second', () => {
  const simulation = new Simulation();
  simulation.calm = true;
  const { bodies, links } = chain(2);
  simulation.setWorld(bodies, links);
  simulation.kick('n0', { x: 0, y: 300 });
  assert.equal(simulation.awake, false);
  simulation.glide(new Map([['n0', { x: 300, y: -200 }]]));
  for (let frames = 0; frames < 20; frames++) simulation.advance(frame);
  const left = simulation.offset('n0');
  assert.ok(Math.hypot(left?.x ?? 0, left?.y ?? 0) < 2, `it is there after 20 frames: ${left?.x}, ${left?.y}`);
});
