// The wave of light through the wires in Space mode, which shows which way
// the graph flows. Now and then a soft light leaves the sources (the nodes no
// wire comes into) along each of their wires, and a node that every wire into
// it has reached sends it on along its own, like a rule that runs once its
// inputs are ready, until it has reached the last nodes. A new wave leaves
// every few seconds (`waveInterval`, in Settings), whether or not the last has
// finished, so a wave that takes longer to cross the graph than the interval
// is joined by the next, and several are in flight at once. The
// light looks like the flashlight's (flashlight.ts), a lit stretch of the
// wire, but dimmer, so the pointer's light still stands out. Nothing else
// changes: the cards do not light up when the wave reaches them.
//
// The canvas (index.ts) puts `element` in the scene between the wires and the
// nodes, calls `view` whenever the view changes, and `beat` on every beat of the sky
// (starfield.ts, `onPulse`), so the wave runs only while the sky is alive: in
// Space mode, in a visible tab of a focused window, for a user who has not
// asked for reduced motion. It also holds while the canvas moves nodes or the
// author drags (`WaveStage.busy`), with its lights out, and goes on from there
// once the canvas is at rest. Settings (effects.ts) can turn the wave off,
// make it cross the graph faster, leave less often, or move its
// lights more or less often; each change applies at once.
//
// When. As each wave starts, `waveSchedule` gives each wire drawn then a start
// and a travel time, from what the wires join and how long they are: about
// the same time on every wire, a little longer on a long one, so the wave
// crosses the graph a layer at a time. It is a function of the wires alone,
// so a folded hub's wires, a compact rule, and a collapsed file's bundle carry
// the wave on like any other wire: the wave goes through what is drawn and
// never waits for what is not. The wires into a rule's docked results run
// down one trunk out of the rule (layout.ts, `dockedCurve`), and their lights
// move at one speed, so they run down it as one light and part only where
// each wire turns into its result. Other wires share no more than a port, and
// leave or reach it level, so they part within a few units; each keeps its own
// time. A wire added
// during a wave waits for the next one, and a wire removed simply goes out.
// Each wave keeps its own schedule and start, and a wire two waves light at
// once carries both lights.
//
// How it is drawn, and why. Each frame draws the stretch of every wire in
// flight, of every wave, that lies within `waveLook.radius` of a point travelling along it,
// stroked twice with radial gradients centred on that point, as the
// flashlight's are centred on the pointer: a soft wide glow and a bright core.
// The point starts inside the source node and ends inside the target, so the
// light comes out of one and goes into the other. Each frame reads the wire's
// path as drawn, so the light follows a wire that bends with its floating
// cards (float.ts). A wire faded by a selection, a file scope, or a hovered
// node carries a fainter light (`WaveStage.wire`), and one faded out of sight
// or folded into its hub none.
//
// The lights are drawn on a canvas the size of the viewport, not as SVG. A
// change to an SVG path or gradient makes the browser paint the scene again
// and hand all its layers to the compositor, and in Space mode every node is
// a layer of its own: at rest in Space with the bonus ruleset, headless
// Chromium on a GPU, gradients moving on copies of the wires cost about 26
// points of a core over a whole cycle, and the canvas about 12. A canvas
// changes only its own pixels, so its frames skip paint. It sits in the scene
// under a transform that undoes the scene's, so it covers the viewport and
// redraws in the same frame as a pan or zoom, and it is hidden between waves.
//
// What it costs. The lights move `waveRate` times a second (effects.ts), and only
// while a wave is in flight: with none in flight no timer runs but the one that
// starts the next wave. Each move still needs a frame, which the compositor draws
// whole, every node layer included, so the rate is most of what is left of
// the price: about 17 points of a core over ten seconds in flight. Its
// busiest seconds cost about 21 points at 30 moves a second and 15 at 20, and
// the SVG version cost 9 points more at 60 than at 30. Over whole cycles with
// the cards floating smoothly, the wave adds about 9 points; at 20 moves a
// second about 2 less, at 60 about 6 more, and with a minute's interval
// between waves it costs little more than no wave at all. These were measured
// with one wave at a time; overlapping waves light more wires at once.
import { effects } from '../effects';
import type { Point } from '../protocol';
import { flattenPath } from './flashlight';
import { round } from './paint';
import type { Transform } from './view';

/** How the wave looks and moves. Lengths are canvas units; times are seconds. */
export const waveLook = {
  /** How long a wire `reach` units long takes to carry the wave. */
  wireTime: 0.65,
  reach: 100,
  /** A wire's time follows the square root of its length, held between these shares of `wireTime`. */
  scale: [0.6, 2.5] as readonly [number, number],
  /** How long a node takes to send the wave on once every wire into it has brought it. */
  through: 0.08,
  /** The calm before the first wave, once the sky comes alive. The time between the starts of waves is a setting (effects.ts, `waveInterval`). */
  first: 1.5,
  /** The radius of the light around its centre. */
  radius: 44,
  /** The light's strength next to the flashlight's, whose gradients it shares: the glow's and the core's opacity from its centre out. */
  strength: 0.65,
  glow: [0.55, 0.2, 0] as readonly number[],
  core: [1, 0.75, 0.3, 0] as readonly number[],
};

/** A wire as the wave sees it: the nodes it joins, its length, and the trunk it runs down with others, if any (any name the wires on it share). */
export type WaveWire = { key: string; from: string; to: string; length: number; trunk?: string };

/** When the wave leaves a wire's source and how long it takes to reach its target, in seconds from the wave's start. */
export type WaveTiming = { start: number; duration: number };

/** One wave: when it travels each wire, and how long it lasts from its start until it reaches the last node. */
export type WaveSchedule = { wires: Map<string, WaveTiming>; length: number };

/** A wave in flight: its schedule, and when it left, in seconds on the wave's clock. */
export type WaveRun = { schedule: WaveSchedule; start: number };

/** The waves in flight, and when the last one left (undefined before the first). */
export type WaveFlight = { waves: WaveRun[]; last: number | undefined };

/**
 * Moves `flight` on to `clock`: sends a new wave, from `launch`, if the first
 * is due or `interval` seconds have passed since the last left, and drops the
 * waves that have finished. Returns the wires lit now, by every wave, and the
 * seconds until the next wave is due. A wave sent late, because the clock
 * jumped or the interval was shortened, still counts from now, so it is never
 * followed by a burst to catch up.
 */
export function advanceWaves(flight: WaveFlight, clock: number, interval: number, launch: () => WaveSchedule): { lit: { key: string; share: number }[]; untilNext: number } {
  const due = () => flight.last === undefined ? waveLook.first : flight.last + interval;
  if (clock >= due()) {
    flight.last = clock;
    const schedule = launch();
    if (schedule.length > 0) flight.waves.push({ schedule, start: clock });
  }
  flight.waves = flight.waves.filter(wave => clock < wave.start + wave.schedule.length);
  return { lit: flight.waves.flatMap(wave => litAt(wave.schedule, clock - wave.start)), untilNext: due() - clock };
}

/** How long a wire `length` units long takes to carry the wave. */
export function travelTime(length: number): number {
  const [least, most] = waveLook.scale;
  return waveLook.wireTime * Math.min(most, Math.max(least, Math.sqrt(Math.max(0, length) / waveLook.reach)));
}

/**
 * The wave through `wires`, `speed` times faster than its own pace. Every
 * node no wire comes into sends it at once; any other sends it
 * `waveLook.through` after the last wire into it has brought it. A wire
 * carries it from the time its source sends it, in its travel time, except
 * that the light on wires down one trunk moves at one speed (that of their
 * mean length), so it is at one point of the trunk on all of them. Wires that close a cycle, which a ruleset
 * should not have, cannot all wait for each other: the node of a cycle that
 * would be ready first is sent on without them.
 */
export function waveSchedule(wires: readonly WaveWire[], speed = 1): WaveSchedule {
  const through = waveLook.through / speed;
  const into = new Map<string, WaveWire[]>(), out = new Map<string, WaveWire[]>();
  const nodes = new Set<string>();
  for (const wire of wires) {
    if (wire.from === wire.to) continue;
    nodes.add(wire.from); nodes.add(wire.to);
    (into.get(wire.to) ?? into.set(wire.to, []).get(wire.to)!).push(wire);
    (out.get(wire.from) ?? out.set(wire.from, []).get(wire.from)!).push(wire);
  }
  // Each wire's travel time; a trunk's wires at one speed. The light's centre runs `waveLook.radius` past each end
  // (Wave.#draw), so that is the distance a speed is over.
  const duration = new Map<string, number>();
  const trunks = new Map<string, WaveWire[]>();
  for (const wire of wires) {
    if (!wire.trunk) { duration.set(wire.key, travelTime(wire.length) / speed); continue; }
    (trunks.get(wire.trunk) ?? trunks.set(wire.trunk, []).get(wire.trunk)!).push(wire);
  }
  const run = (length: number) => length + 2 * waveLook.radius;
  for (const members of trunks.values()) {
    const mean = members.reduce((sum, wire) => sum + wire.length, 0) / members.length;
    const pace = run(mean) / travelTime(mean);
    for (const wire of members) duration.set(wire.key, run(wire.length) / pace / speed);
  }

  const timings = new Map<string, WaveTiming>();
  const sent = new Map<string, number>();
  const waiting = new Map<string, number>();
  for (const node of nodes) waiting.set(node, into.get(node)?.length ?? 0);
  // When each wire into `node` arrives, from the sources already sent.
  const arrivals = (node: string) => {
    const ready = (into.get(node) ?? []).filter(wire => sent.has(wire.from));
    const arrive = new Map(ready.map(wire => [wire.key, sent.get(wire.from)! + duration.get(wire.key)!]));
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
    send(node, ready.length ? last + through : 0);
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
export type Measured = { points: Point[]; along: number[]; length: number };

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

/** The stretch of a measured path between distances `from` and `to` along it, or undefined if none of it lies between them. */
export function stretchOf(path: Measured, from: number, to: number): Point[] | undefined {
  const start = Math.max(0, from), end = Math.min(path.length, to);
  if (end <= start) return undefined;
  const points = [pointAlong(path, start)];
  path.along.forEach((distance, index) => { if (distance > start && distance < end) points.push(path.points[index]!); });
  points.push(pointAlong(path, end));
  return points;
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
  /** Every wire drawn now, with its path; `trunk` names the trunk a wire runs down with others, if any. */
  wires(): Iterable<{ key: string; from: string; to: string; d: string; trunk?: string }>;
  /** Wire `key`'s path as drawn now and how strongly the wave lights it, from 0 (not at all) to 1, if it is still drawn. */
  wire(key: string): { d: string; strength: number } | undefined;
  /** Whether the canvas is moving nodes or the author is dragging: the wave holds meanwhile. */
  busy(): boolean;
}

/** A box in CSS pixels of the canvas. */
type Box = { x: number; y: number; width: number; height: number };

/** The colours of the light, as [red, green, blue] from 0 to 255: the glow's and the core's. */
type Colours = { glow: readonly number[]; core: readonly number[] };

export class Wave {
  /** The canvas the lights are drawn on, over the view (index.ts places it in the scene, under the nodes). */
  readonly element = document.createElement('canvas');
  readonly #stage: WaveStage;
  /** Whether the sky is alive: the wave runs only then, and only while Settings has it on (`#on`). */
  #alive = false;
  /** The waves in flight, which is none while the graph is between waves. */
  #flight: WaveFlight = { waves: [], last: undefined };
  /** Seconds since the first calm began. Its clock stands still while the sky does and while the canvas is busy. */
  #clock = 0;
  /** When `#clock` last caught up (performance.now, in seconds); undefined while it stands still. */
  #since: number | undefined;
  /** The timer of the next frame of the waves, or of the start of the next wave. */
  #timer: number | undefined;
  /** The view, and the size of the canvas in CSS pixels. */
  #transform: Transform = { x: 0, y: 0, k: 1 };
  #size = { width: 0, height: 0 };
  #ratio = 1;
  /** Each wire's path, measured, kept while the path stays the same. */
  #paths = new Map<string, { d: string; path: Measured }>();
  /** The wires lit on the last frame, and the boxes they were drawn in, which the next frame clears. */
  #lit: { key: string; share: number }[] = [];
  #drawn: Box[] = [];
  #colours: Colours | undefined;

  constructor(stage: WaveStage) {
    this.#stage = stage;
    this.element.className = 'wire-wave';
    this.element.hidden = true;
    this.element.setAttribute('aria-hidden', 'true');
    document.addEventListener('infergo:theme', () => { this.#colours = undefined; });
    document.addEventListener('infergo:effects', () => this.#settle());
  }

  /** Whether Settings has the wave on. */
  #on(): boolean { return effects().wave; }

  /**
   * Settings changed: turned off, the waves go out and the graph starts
   * over from the first calm; on, it goes on at once with the new interval,
   * speed, and rate. A wave in flight keeps the speed it started with.
   */
  #settle() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (!this.#on()) {
      this.#since = undefined;
      this.#flight = { waves: [], last: undefined };
      this.#clock = 0;
      this.#show([]);
      return;
    }
    if (!this.#alive) return;
    this.#since ??= performance.now() / 1000;
    this.#step();
  }

  /** The wires lit now: the test hook `window.infergoCanvas.wave()`. */
  lit(): string[] { return this.#lit.map(({ key }) => key); }

  /**
   * The view changed to `transform` on a viewport of `size` CSS pixels. The
   * canvas covers the viewport: it sits in the scene under a transform that
   * undoes the scene's, so the lights are drawn in the same frame as the move.
   */
  view(transform: Transform, size: { width: number; height: number }) {
    // Rounded as the scene's own transform is (index.ts, #applyTransform), so the two cancel exactly.
    const x = round(transform.x), y = round(transform.y), k = round(transform.k * 1000) / 1000;
    this.#transform = { x, y, k };
    this.element.style.transform = `scale(${1 / k}) translate(${-x}px, ${-y}px)`;
    const ratio = devicePixelRatio || 1;
    if (size.width !== this.#size.width || size.height !== this.#size.height || ratio !== this.#ratio) {
      this.#size = { ...size };
      this.#ratio = ratio;
      this.element.width = Math.round(size.width * ratio);
      this.element.height = Math.round(size.height * ratio);
      this.element.style.width = `${size.width}px`;
      this.element.style.height = `${size.height}px`;
      this.#drawn = [];
    }
    if (this.#lit.length) this.#draw(this.#lit);
  }

  /**
   * A beat of the sky (Starfield's `onPulse`): alive, the wave goes on from
   * where it stood, if it is not already running; not alive, it stands still
   * and its lights go out.
   */
  beat(alive: boolean) {
    this.#alive = alive;
    if (!this.#on()) return;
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

  /** Steps again in `seconds`, rounded up to a whole millisecond: a step that comes early only sets another timer, for ever on a test's clock that stands still. */
  #after(seconds: number) {
    this.#timer = window.setTimeout(() => { this.#timer = undefined; this.#step(); }, Math.ceil(Math.max(0, seconds) * 1000));
  }

  /** One frame of the waves, or the start of the next, and the timer of the next. Busy, it puts its lights out and waits for a beat. */
  #step() {
    if (!this.#alive || !this.#on()) return;
    if (this.#stage.busy()) {
      this.#catchUp();
      this.#since = undefined;
      this.#show([]);
      return;
    }
    this.#catchUp();
    const { lit, untilNext } = advanceWaves(this.#flight, this.#clock, effects().waveInterval, () => {
      const wires = [...this.#stage.wires()].map(({ key, from, to, d, trunk }) => ({ key, from, to, trunk, length: pathLength(d) }));
      return waveSchedule(wires, effects().waveSpeed);
    });
    this.#show(lit);
    // With no wave in flight no frame is due, only the start of the next wave.
    this.#after(this.#flight.waves.length ? Math.min(1 / effects().waveRate, untilNext) : untilNext);
  }

  /** Lights `lit` where their wires are drawn now, and clears what the last frame drew. */
  #show(lit: readonly { key: string; share: number }[]) {
    if (!lit.length && !this.#lit.length) return;
    this.#draw(lit);
  }

  /** Clears the boxes the last frame drew in and draws `lit`: the stretch of each wire near its light, twice, glow and core. */
  #draw(lit: readonly { key: string; share: number }[]) {
    const context = this.element.getContext('2d');
    if (!context) throw new Error('The wave needs a 2D canvas');
    context.setTransform(this.#ratio, 0, 0, this.#ratio, 0, 0);
    for (const box of this.#drawn) context.clearRect(box.x, box.y, box.width, box.height);
    this.#drawn = [];
    this.#lit = [];
    const { x, y, k } = this.#transform;
    const radius = waveLook.radius * k;
    const paths = new Map<string, { d: string; path: Measured }>();
    for (const light of lit) {
      const wire = this.#stage.wire(light.key);
      if (!wire || wire.strength <= 0) continue;
      const kept = paths.get(light.key) ?? this.#paths.get(light.key);
      const { path } = kept?.d === wire.d ? kept : { path: measure(wire.d) };
      paths.set(light.key, { d: wire.d, path });
      const centre = -waveLook.radius + light.share * (path.length + 2 * waveLook.radius);
      const stretch = stretchOf(path, centre - waveLook.radius, centre + waveLook.radius);
      if (!stretch) continue;
      this.#lit.push(light);
      // Read only when there is a light to draw: Corpo mode has no such tokens, and clearing needs none.
      const colours = this.#colours ??= readColours();
      // On the canvas, in CSS pixels.
      const at = pointAlong(path, centre);
      const cx = at.x * k + x, cy = at.y * k + y;
      const points = stretch.map(point => ({ x: point.x * k + x, y: point.y * k + y }));
      context.globalAlpha = waveLook.strength * wire.strength;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      for (const [colour, width, stops] of [[colours.glow, 8, waveLook.glow], [colours.core, 2, waveLook.core]] as const) {
        const gradient = context.createRadialGradient(cx, cy, 0, cx, cy, radius);
        stops.forEach((opacity, index) => gradient.addColorStop(index / (stops.length - 1), `rgb(${colour.join(' ')} / ${opacity})`));
        context.strokeStyle = gradient;
        context.lineWidth = width;
        context.beginPath();
        points.forEach((point, index) => (index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y)));
        context.stroke();
      }
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (const point of points) { left = Math.min(left, point.x); right = Math.max(right, point.x); top = Math.min(top, point.y); bottom = Math.max(bottom, point.y); }
      this.#drawn.push({ x: Math.floor(left - 6), y: Math.floor(top - 6), width: Math.ceil(right - left + 12), height: Math.ceil(bottom - top + 12) });
    }
    this.#paths = paths;
    // With no light on it the canvas is hidden, so between waves it adds no layer to the frames of the sky.
    this.element.hidden = !this.#lit.length;
  }
}

/** The light's colours, from the --primary and --wire-light tokens (ui/tokens.css), read again after each change of mode. */
function readColours(): Colours {
  const style = getComputedStyle(document.documentElement);
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!probe) throw new Error('The wave needs a 2D canvas');
  const read = (token: string) => {
    const value = style.getPropertyValue(token).trim();
    if (!value) throw new Error(`The wave needs the ${token} token`);
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = value;
    probe.fillRect(0, 0, 1, 1);
    return [...probe.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  };
  return { glow: read('--primary'), core: read('--wire-light') };
}
