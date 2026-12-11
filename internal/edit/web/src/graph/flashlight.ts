// The light the pointer casts on the wires in Space mode, like a flashlight
// held over the canvas. Of the wires that come within `flashlight.radius`
// screen pixels of the pointer, the nearest one lights inside that disc:
// brightest at the pointer, fading to nothing at the disc's edge. Every other
// wire stays as it is, even where it crosses the disc. Wires that run together
// where they pass nearest, as the wires into a rule's docked results do down their trunk,
// are one line there, so they light together (`flashlight.together`). It is only a look: it
// takes no pointer events and changes no state.
//
// The canvas (index.ts) appends `element` to the wire layer under the nodes,
// so a wire that runs under a node stays hidden there. On a pointer move it
// finds the nearest wire with `nearestWire` over each wire's drawn path,
// flattened once per path with `polylineOf`, and calls `show` or `hide`.
//
// The light is a copy of the wire's path stroked with a radial gradient
// centred on the pointer, whose last stop is transparent at the disc's edge.
// So the part outside the disc draws nothing and nothing has to be clipped or
// masked: a pointer move only moves the gradient's centre. A canvas would draw
// the same, but would need a frame of its own for every move of a node.
import type { Point } from '../protocol';
import type { Rect } from './layout';
import { round, setAttributes, svg } from './paint';

export const flashlight = {
  /** The radius of the disc the pointer lights, in screen pixels at any zoom. */
  radius: 72,
  /** Curves are flattened to points at most this far apart, in canvas units, for measuring distances. */
  step: 6,
  /** Wires whose distances from the pointer differ by less than this, in canvas units, run together and light together. */
  together: 0.5,
};

/** A wire's path as points along it, and the box around them. */
export type Polyline = { points: Point[]; bounds: Rect };

/**
 * The points along SVG path `d`, at most about `step` units apart on curves.
 * Reads the absolute M, L, C, and Q commands the canvas writes its wires with
 * (layout.ts); anything else is a bug in the caller and throws.
 */
export function flattenPath(d: string, step = flashlight.step): Point[] {
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const points: Point[] = [];
  let index = 0;
  const number = () => {
    const token = tokens[index++];
    const value = Number(token);
    if (token === undefined || Number.isNaN(value)) throw new Error(`Wire path ${JSON.stringify(d)} has a malformed number`);
    return value;
  };
  const point = (): Point => ({ x: number(), y: number() });
  let at: Point | undefined;
  while (index < tokens.length) {
    const command = tokens[index++];
    if (command === 'M' || command === 'L') {
      at = point();
      points.push(at);
      continue;
    }
    if (!at) throw new Error(`Wire path ${JSON.stringify(d)} does not start with M`);
    if (command === 'C' || command === 'Q') {
      const controls = command === 'C' ? [point(), point()] : [point()];
      const end = point();
      const hull = [at, ...controls, end];
      let length = 0;
      for (let i = 1; i < hull.length; i++) length += Math.hypot(hull[i]!.x - hull[i - 1]!.x, hull[i]!.y - hull[i - 1]!.y);
      const parts = Math.max(1, Math.min(64, Math.ceil(length / step)));
      for (let part = 1; part <= parts; part++) points.push(bezierAt(hull, part / parts));
      at = end;
      continue;
    }
    throw new Error(`Wire path ${JSON.stringify(d)} has an unexpected command ${JSON.stringify(command)}`);
  }
  return points;
}

/** The point at `t` along the Bézier curve with control points `hull` (de Casteljau). */
function bezierAt(hull: readonly Point[], t: number): Point {
  let level = hull.slice();
  while (level.length > 1) {
    level = level.slice(1).map((point, i) => ({ x: level[i]!.x + (point.x - level[i]!.x) * t, y: level[i]!.y + (point.y - level[i]!.y) * t }));
  }
  return level[0]!;
}

/** Path `d` flattened, with its bounds. */
export function polylineOf(d: string): Polyline {
  const points = flattenPath(d);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return { points, bounds: points.length ? { x: left, y: top, width: right - left, height: bottom - top } : { x: 0, y: 0, width: 0, height: 0 } };
}

/** The distance from `point` to the nearest point of the line through `points`. Infinity when there are none. */
export function distanceToPolyline(point: Point, points: readonly Point[]): number {
  if (points.length === 1) return Math.hypot(point.x - points[0]!.x, point.y - points[0]!.y);
  let nearest = Infinity;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length)) : 0;
    nearest = Math.min(nearest, Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t)));
  }
  return nearest;
}

/**
 * The wire nearest `point` among `wires`, if any comes within `reach` of it
 * (all in canvas units), with every other wire as near to within
 * `flashlight.together`: wires that run together there. A wire whose bounds
 * lie further away than that is not measured.
 */
export function nearestWire(point: Point, wires: Iterable<readonly [string, Polyline]>, reach: number): { keys: string[]; distance: number } | undefined {
  const near: { key: string; distance: number }[] = [];
  let nearest = Infinity;
  for (const [key, { points, bounds }] of wires) {
    const outside = Math.hypot(
      Math.max(bounds.x - point.x, 0, point.x - bounds.x - bounds.width),
      Math.max(bounds.y - point.y, 0, point.y - bounds.y - bounds.height),
    );
    if (outside > Math.min(reach, nearest + flashlight.together)) continue;
    const distance = distanceToPolyline(point, points);
    if (distance > reach) continue;
    near.push({ key, distance });
    nearest = Math.min(nearest, distance);
  }
  if (!near.length) return undefined;
  return { keys: near.filter(wire => wire.distance - nearest < flashlight.together).map(wire => wire.key), distance: nearest };
}

/** The light on the nearest wire: a soft wide glow and a bright core, both stroked with gradients centred on the pointer. */
export class Flashlight {
  readonly element = svg('g', { class: 'wire-flashlight', 'aria-hidden': 'true' });
  readonly #gradients: SVGRadialGradientElement[];
  readonly #paths: SVGPathElement[];
  /** Whether a wire is lit now. */
  #lit = false;

  constructor() {
    // The gradients' stops are styled in space.css, from the --wire-light token.
    const gradient = (id: string, stops: number[]) => {
      const element = svg('radialGradient', { id, gradientUnits: 'userSpaceOnUse' });
      stops.forEach((offset, index) => element.append(svg('stop', { offset, class: `stop-${index}` })));
      return element;
    };
    this.#gradients = [gradient('graph-flashlight-glow', [0, 0.5, 1]), gradient('graph-flashlight-core', [0, 0.3, 0.65, 1])];
    this.#paths = [
      svg('path', { class: 'flashlight-glow', stroke: 'url(#graph-flashlight-glow)' }),
      svg('path', { class: 'flashlight-core', stroke: 'url(#graph-flashlight-core)' }),
    ];
    this.element.append(svg('defs', {}), ...this.#paths);
    this.element.firstElementChild!.append(...this.#gradients);
  }

  /** The wire lit now, if one is. */
  get lit(): boolean { return this.#lit; }

  /** Lights the wires drawn along `paths`, inside the disc of `radius` around `centre` (canvas units). */
  show(paths: readonly string[], centre: Point, radius: number) {
    this.#lit = true;
    const d = paths.join(' ');
    const disc = { cx: round(centre.x), cy: round(centre.y), r: round(radius) };
    for (const gradient of this.#gradients) setAttributes(gradient, disc);
    for (const path of this.#paths) setAttributes(path, { d });
    this.element.classList.add('on');
  }

  /** Puts the light out. It fades as it goes (space.css). */
  hide() {
    this.#lit = false;
    this.element.classList.remove('on');
  }
}
