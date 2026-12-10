// The wave of light through the wires in Space mode, which shows which way
// the graph flows. Now and then a soft light leaves the sources (the nodes no
// wire comes into) along each of their wires, and a node that every wire into
// it has reached sends it on along its own, like a rule that runs once its
// inputs are ready, until it has reached the last nodes. Then the graph rests
// a few seconds, and the next wave starts. There is one wave at a time. The
// light looks like the flashlight's (flashlight.ts), a lit stretch of the
// wire, but dimmer, so the pointer's light still stands out. Nothing else
// changes: the cards do not light up when the wave reaches them.
//
// The canvas (index.ts) appends `element` to the wire layer under the nodes,
// just under the flashlight, and calls `beat` on every beat of the sky
// (starfield.ts, `onPulse`), so the wave runs only while the sky is alive: in
// Space mode, in a visible tab of a focused window, for a user who has not
// asked for reduced motion. It also holds while the canvas moves nodes or the
// author drags (`WaveStage.busy`), with its lights out, and goes on from there
// once the canvas is at rest.
//
// When. As a wave starts, `waveSchedule` gives each wire drawn then a start
// and a travel time, from what the wires join and how long they are: about
// the same time on every wire, a little longer on a long one, so the wave
// crosses the graph a layer at a time. It is a function of the wires alone,
// so a folded hub's wires, a compact rule, and a collapsed file's bundle carry
// the wave on like any other wire: the wave goes through what is drawn and
// never waits for what is not. Wires along one bus trunk travel at one speed,
// leaving together from a broadcast fact and arriving together at an
// aggregating rule, so their lights run along the trunk as one. A wire added
// during a wave waits for the next one, and a wire removed simply goes out.
//
// How it is drawn, and why. A lit wire gets a copy of its path stroked with
// radial gradients centred on a point that travels along it, as the
// flashlight's are centred on the pointer, so a frame only moves the
// gradients' centres. The point starts inside the source node and ends inside
// the target, so the light comes out of one and goes into the other. Each
// frame reads the wire's path as drawn, so the light follows a wire that bends
// with its floating cards (float.ts). A wire faded by a selection, a file
// scope, or a hovered node carries a fainter light (`WaveStage.wire`), and one
// faded out of sight or folded into its hub none.
//
// What it costs. The lights move `waveLook.rate` times a second, and only
// while a wave is in flight: between waves no timer runs but the one that
// ends the rest. A moving light needs a new frame each time it moves, and
// the compositor draws all of a frame, every node layer included, so the
// rate, not the drawing, is most of the price. Measured at rest in Space
// with the bonus ruleset, headless Chromium on a GPU: see the pull request
// that added this, and DESIGN.md.
import type { Point } from '../protocol';
import { flattenPath } from './flashlight';
import { round, setAttributes, svg } from './paint';

/** How the wave looks and moves. Lengths are canvas units; times are seconds. */
export const waveLook = {
  /** How long a wire `reach` units long takes to carry the wave. */
  wireTime: 0.65,
  reach: 100,
  /** A wire's time follows the square root of its length, held between these shares of `wireTime`. */
  scale: [0.6, 2.5] as readonly [number, number],
  /** How long a node takes to send the wave on once every wire into it has brought it. */
  through: 0.08,
  /** The calm between the end of one wave and the start of the next, */
  rest: 5,
  /** and before the first, once the sky comes alive. */
  first: 1.5,
  /** The radius of the light around its centre. */
  radius: 44,
  /** Times a second the lights move while a wave is in flight. */
  rate: 30,
};

/** A wire as the wave sees it: the nodes it joins, its length, and whether it runs on a bus trunk out of its source or into its target. */
export type WaveWire = { key: string; from: string; to: string; length: number; bus?: 'out' | 'in' };

/** When the wave leaves a wire's source and how long it takes to reach its target, in seconds from the wave's start. */
export type WaveTiming = { start: number; duration: number };

/** One wave: when it travels each wire, and how long it lasts from its start until it reaches the last node. */
export type WaveSchedule = { wires: Map<string, WaveTiming>; length: number };

/** How long a wire `length` units long takes to carry the wave. */
export function travelTime(length: number): number {
  const [least, most] = waveLook.scale;
  return waveLook.wireTime * Math.min(most, Math.max(least, Math.sqrt(Math.max(0, length) / waveLook.reach)));
}

/**
 * The wave through `wires`. Every node no wire comes into sends it at once;
 * any other sends it `waveLook.through` after the last wire into it has
 * brought it. A wire carries it from the time its source sends it, in its
 * travel time, except that wires on one bus trunk share a speed (that of
 * their mean length), and those arriving at one node on a trunk all arrive
 * when the last of them could. Wires that close a cycle, which a ruleset
 * should not have, cannot all wait for each other: the node of a cycle that
 * would be ready first is sent on without them.
 */
export function waveSchedule(wires: readonly WaveWire[]): WaveSchedule {
  const into = new Map<string, WaveWire[]>(), out = new Map<string, WaveWire[]>();
  const nodes = new Set<string>();
  for (const wire of wires) {
    if (wire.from === wire.to) continue;
    nodes.add(wire.from); nodes.add(wire.to);
    (into.get(wire.to) ?? into.set(wire.to, []).get(wire.to)!).push(wire);
    (out.get(wire.from) ?? out.set(wire.from, []).get(wire.from)!).push(wire);
  }
  // Each wire's travel time; a trunk's wires at one speed.
  const duration = new Map<string, number>();
  const trunks = new Map<string, WaveWire[]>();
  for (const wire of wires) {
    if (!wire.bus) { duration.set(wire.key, travelTime(wire.length)); continue; }
    const trunk = `${wire.bus}:${wire.bus === 'out' ? wire.from : wire.to}`;
    (trunks.get(trunk) ?? trunks.set(trunk, []).get(trunk)!).push(wire);
  }
  for (const members of trunks.values()) {
    const mean = members.reduce((sum, wire) => sum + wire.length, 0) / members.length;
    const speed = mean / travelTime(mean);
    for (const wire of members) duration.set(wire.key, speed > 0 ? wire.length / speed : travelTime(wire.length));
  }

  const timings = new Map<string, WaveTiming>();
  const sent = new Map<string, number>();
  const waiting = new Map<string, number>();
  for (const node of nodes) waiting.set(node, into.get(node)?.length ?? 0);
  // When each wire into `node` arrives, from the sources already sent: on a trunk into it, all with the last.
  const arrivals = (node: string) => {
    const ready = (into.get(node) ?? []).filter(wire => sent.has(wire.from));
    const arrive = new Map(ready.map(wire => [wire.key, sent.get(wire.from)! + duration.get(wire.key)!]));
    const trunk = Math.max(-Infinity, ...ready.filter(wire => wire.bus === 'in').map(wire => arrive.get(wire.key)!));
    for (const wire of ready) if (wire.bus === 'in') arrive.set(wire.key, trunk);
    return { ready, arrive };
  };
  const send = (node: string, at: number) => {
    sent.set(node, at);
    for (const wire of out.get(node) ?? []) {
      const left = waiting.get(wire.to)! - 1;
      waiting.set(wire.to, left);
      if (left === 0 && !sent.has(wire.to)) queue.push(wire.to);
      // A wire into a node sent already closes a cycle: it travels from here, and nothing waits for it.
      if (sent.has(wire.to)) timings.set(wire.key, { start: at, duration: duration.get(wire.key)! });
    }
  };
  const fire = (node: string) => {
    const { ready, arrive } = arrivals(node);
    let last = -Infinity;
    for (const wire of ready) {
      const end = arrive.get(wire.key)!, travel = duration.get(wire.key)!;
      timings.set(wire.key, { start: end - travel, duration: travel });
      last = Math.max(last, end);
    }
    send(node, ready.length ? last + waveLook.through : 0);
  };
  const queue = [...nodes].filter(node => waiting.get(node) === 0);
  for (;;) {
    while (queue.length) fire(queue.shift()!);
    if (sent.size === nodes.size) break;
    // Only cycles are left, and what hangs on them: send on the node of a cycle that the wave would reach first,
    // or, if it reaches none, any node of one.
    let first = [...nodes].find(node => !sent.has(node))!, soonest = Infinity;
    for (const node of nodes) {
      if (sent.has(node)) continue;
      const { arrive } = arrivals(node);
      const at = arrive.size ? Math.max(...arrive.values()) : Infinity;
      if (at < soonest) { soonest = at; first = node; }
    }
    fire(first);
  }
  let length = 0;
  for (const { start, duration: travel } of timings.values()) length = Math.max(length, start + travel);
  return { wires: timings, length };
}

/** A wire's path as points along it, with the distance from its start to each. */
type Measured = { points: Point[]; along: number[]; length: number };

function measure(d: string): Measured {
  const points = flattenPath(d);
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
  return { points, along, length: along.at(-1) ?? 0 };
}

/** The length of the wire drawn along path `d`. */
export const pathLength = (d: string) => measure(d).length;

/** The point `distance` along a measured path, carried on straight past either end along the path's direction there. */
export function pointAlong({ points, along, length }: Measured, distance: number): Point {
  if (points.length === 1) return points[0]!;
  const beyond = (from: Point, to: Point, by: number) => {
    const span = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return { x: to.x + (to.x - from.x) / span * by, y: to.y + (to.y - from.y) / span * by };
  };
  if (distance <= 0) return beyond(points[1]!, points[0]!, -distance);
  if (distance >= length) return beyond(points.at(-2)!, points.at(-1)!, distance - length);
  let low = 0, high = along.length - 1;
  while (high - low > 1) { const middle = (low + high) >> 1; if (along[middle]! <= distance) low = middle; else high = middle; }
  const a = points[low]!, b = points[high]!;
  const share = (distance - along[low]!) / ((along[high]! - along[low]!) || 1);
  return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share };
}

/** The wires lit `time` seconds into `wave`, each with how far along it its light is, from 0 at its source to 1 at its target. */
export function litAt(wave: WaveSchedule, time: number): { key: string; share: number }[] {
  const lit: { key: string; share: number }[] = [];
  for (const [key, { start, duration }] of wave.wires) {
    if (time >= start && time < start + duration) lit.push({ key, share: (time - start) / duration });
  }
  return lit;
}

/** What the wave needs from the canvas: the wires drawn now, and whether it is moving nodes. */
export interface WaveStage {
  /** Every wire drawn now, with its path; `bus` for one on a bus trunk out of its source or into its target. */
  wires(): Iterable<{ key: string; from: string; to: string; d: string; bus?: 'out' | 'in' }>;
  /** Wire `key`'s path as drawn now and how strongly the wave lights it, from 0 (not at all) to 1, if it is still drawn. */
  wire(key: string): { d: string; strength: number } | undefined;
  /** Whether the canvas is moving nodes or the author is dragging: the wave holds meanwhile. */
  busy(): boolean;
}

/** The light on one wire: a copy of its path, a soft wide glow and a bright core, each stroked with a gradient of its own. */
type Light = { element: SVGGElement; gradients: SVGRadialGradientElement[]; paths: SVGPathElement[]; d?: string; path?: Measured };

export class Wave {
  readonly element = svg('g', { class: 'wire-wave', 'aria-hidden': 'true' });
  readonly #stage: WaveStage;
  /** Whether the sky is alive: the wave runs only then. */
  #alive = false;
  /** The wave in flight, or undefined while the graph rests. */
  #wave: WaveSchedule | undefined;
  /** Seconds since the wave or the rest began. Its clock stands still while the sky does and while the canvas is busy. */
  #clock = 0;
  /** How long the rest lasts. */
  #rest = waveLook.first;
  /** When `#clock` last caught up (performance.now, in seconds); undefined while it stands still. */
  #since: number | undefined;
  /** The timer of the next frame of the wave, or of the end of the rest. */
  #timer: number | undefined;
  readonly #lights = new Map<string, Light>();
  readonly #spare: Light[] = [];
  #made = 0;

  constructor(stage: WaveStage) {
    this.#stage = stage;
  }

  /**
   * A beat of the sky (Starfield's `onPulse`): alive, the wave goes on from
   * where it stood, if it is not already running; not alive, it stands still
   * and its lights go out.
   */
  beat(alive: boolean) {
    this.#alive = alive;
    if (!alive) {
      this.#catchUp();
      this.#since = undefined;
      clearTimeout(this.#timer);
      this.#timer = undefined;
      this.#show([]);
      return;
    }
    if (this.#timer !== undefined) return;
    this.#since ??= performance.now() / 1000;
    this.#step();
  }

  #catchUp() {
    const now = performance.now() / 1000;
    if (this.#since !== undefined) this.#clock += now - this.#since;
    this.#since = now;
  }

  #after(seconds: number) {
    this.#timer = window.setTimeout(() => { this.#timer = undefined; this.#step(); }, Math.max(0, seconds) * 1000);
  }

  /** One frame of the wave, or the end of the rest, and the timer of the next. Busy, it puts its lights out and waits for a beat. */
  #step() {
    if (!this.#alive) return;
    if (this.#stage.busy()) {
      this.#catchUp();
      this.#since = undefined;
      this.#show([]);
      return;
    }
    this.#catchUp();
    if (!this.#wave) {
      if (this.#clock < this.#rest) { this.#after(this.#rest - this.#clock); return; }
      this.#clock = 0;
      const wires = [...this.#stage.wires()].map(({ key, from, to, d, bus }) => ({ key, from, to, bus, length: pathLength(d) }));
      this.#wave = waveSchedule(wires);
    }
    if (this.#clock >= this.#wave.length) {
      this.#clock -= this.#wave.length;
      this.#wave = undefined;
      this.#rest = waveLook.rest;
      this.#show([]);
      this.#after(this.#rest - this.#clock);
      return;
    }
    this.#show(litAt(this.#wave, this.#clock));
    this.#after(1 / waveLook.rate);
  }

  /** Lights `lit` where their wires are drawn now, and puts out every other light. */
  #show(lit: readonly { key: string; share: number }[]) {
    const shown = new Set<string>();
    for (const { key, share } of lit) {
      const wire = this.#stage.wire(key);
      if (!wire || wire.strength <= 0) continue;
      const light = this.#lights.get(key) ?? this.#light(key);
      if (light.d !== wire.d) {
        light.d = wire.d;
        light.path = measure(wire.d);
        for (const path of light.paths) setAttributes(path, { d: wire.d });
      }
      const path = light.path!;
      const at = pointAlong(path, -waveLook.radius + share * (path.length + 2 * waveLook.radius));
      for (const gradient of light.gradients) setAttributes(gradient, { cx: round(at.x), cy: round(at.y) });
      setAttributes(light.element, { opacity: wire.strength < 1 ? round(wire.strength) : undefined });
      shown.add(key);
    }
    for (const [key, light] of this.#lights) {
      if (shown.has(key)) continue;
      light.element.remove();
      this.#lights.delete(key);
      this.#spare.push(light);
    }
  }

  /** A light for wire `key`: a spare one, or a new one with gradients of its own. Its stops are styled in space.css. */
  #light(key: string): Light {
    let light = this.#spare.pop();
    if (!light) {
      const id = `graph-wave-${this.#made++}`;
      const gradient = (name: string, stops: number) => {
        const element = svg('radialGradient', { id: `${id}-${name}`, class: `light-${name}`, gradientUnits: 'userSpaceOnUse', r: waveLook.radius });
        for (let index = 0; index < stops; index++) element.append(svg('stop', { offset: round(index / (stops - 1)), class: `stop-${index}` }));
        return element;
      };
      const gradients = [gradient('glow', 3), gradient('core', 4)];
      const paths = [svg('path', { class: 'wave-glow', stroke: `url(#${id}-glow)` }), svg('path', { class: 'wave-core', stroke: `url(#${id}-core)` })];
      const element = svg('g', {});
      element.append(svg('defs', {}), ...paths);
      element.firstElementChild!.append(...gradients);
      light = { element, gradients, paths };
    }
    setAttributes(light.element, { 'data-wave': key });
    this.#lights.set(key, light);
    this.element.append(light.element);
    return light;
  }
}
