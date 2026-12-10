// Pan and zoom for the canvas. The viewer's navigation.ts scrolls an SVG whose
// viewBox is fixed when it attaches; the editor's canvas grows as nodes move
// and must keep a node in place on screen, which scroll clamping at the edges
// cannot do. So the editor keeps the same gestures (drag empty canvas to pan,
// wheel to scroll, Ctrl+wheel and pinch to zoom at the pointer, Safari gesture
// events) on a plain transform: screen = canvas × k + (x, y).
//
// The pure functions below decide how far the view moves; View applies them.
// The only animation frames are a reveal (once, 150 ms) and the edge pan
// while a drag rests near an edge. At rest nothing runs.
import { boundsOf, type Rect } from './layout';

type Point = { x: number; y: number };
type Size = { width: number; height: number };

export type Transform = { x: number; y: number; k: number };

/** Space the floating controls take at each side of the canvas, in screen pixels. Fit keeps the graph clear of it. */
export type Insets = { top: number; right: number; bottom: number; left: number };

export const noInsets: Insets = { top: 16, right: 16, bottom: 16, left: 16 };

/** The zoom that fits `bounds` in a viewport inside `insets`, never above Actual size. */
export function fitZoom(bounds: Rect, width: number, height: number, insets: Insets = noInsets): number {
  if (!width || !height) return 1;
  const room = { width: width - insets.left - insets.right, height: height - insets.top - insets.bottom };
  return Math.max(0.05, Math.min(1, room.width / Math.max(1, bounds.width), room.height / Math.max(1, bounds.height)));
}

/** The transform Fit shows: the whole graph, centred in the room the insets leave. */
export function fitTransform(bounds: Rect, width: number, height: number, insets: Insets = noInsets): Transform {
  const k = fitZoom(bounds, width, height, insets);
  const roomWidth = width - insets.left - insets.right, roomHeight = height - insets.top - insets.bottom;
  return {
    x: insets.left + (roomWidth - bounds.width * k) / 2 - bounds.x * k,
    y: insets.top + (roomHeight - bounds.height * k) / 2 - bounds.y * k,
    k,
  };
}

/**
 * How much a node shows at a zoom. Detail is the zoom range where every name
 * simply scales with the canvas: from 0.92, where a 12 px name is 11 px on
 * screen. Below it, in `overview`, nodes look the same, but the text stops
 * shrinking (rule names at 11 px, fact names at 10 px once they reach it) and
 * the nodes grow to hold it, with fact names shown where they fit
 * (overview.ts). The floor is where rule names reach 11 px, so nothing jumps
 * there. Below `overview`, every node is an outline without text: on the
 * bonus ruleset, rule names start to collide at about 0.32.
 */
export const zoomTiers = { detail: 0.92, overview: 0.35 };

export type Tier = 'detail' | 'overview' | 'shapes';

export function tierOf(k: number): Tier {
  if (k >= zoomTiers.detail - 1e-6) return 'detail';
  return k >= zoomTiers.overview - 1e-6 ? 'overview' : 'shapes';
}

/**
 * The smallest zoom the first view fits at: from here up every name shows, at
 * least 10 px on screen, and every port is easy to hit.
 */
export const firstViewFloor = 0.8;

/**
 * The first view of a graph made of `rects`: Fit (never above Actual size)
 * when Fit's zoom is at least `firstViewFloor`, so every name can be read and
 * every port hit. Otherwise Actual size at the graph's left end, where the flow
 * starts, centred vertically on the graph when it is short enough, else on
 * the band of that left part that holds the most nodes, so an outlying node
 * never leaves the view on empty canvas. The minimap shows the rest.
 */
export function firstView(rects: readonly Rect[], width: number, height: number, insets: Insets = noInsets): Transform {
  const bounds = boundsOf(rects) ?? { x: 0, y: 0, width: 1, height: 1 };
  const fit = fitTransform(bounds, width, height, insets);
  if (fit.k >= firstViewFloor - 1e-6) return fit;
  const k = 1;
  const room = { width: width - insets.left - insets.right, height: height - insets.top - insets.bottom };
  let middle: number;
  if (bounds.height * k <= room.height) middle = bounds.y + bounds.height / 2;
  else {
    const window = { left: bounds.x, right: bounds.x + room.width / k };
    const seen = rects.filter(rect => rect.x < window.right && rect.x + rect.width > window.left);
    const band = densestBand(seen, room.height / k);
    middle = (band.top + band.bottom) / 2;
  }
  return { x: Math.round(insets.left - bounds.x * k), y: Math.round(insets.top + room.height / 2 - middle * k), k };
}

/** The vertical span `length` tall that holds the most of `rects` whole, tightened to the rects it holds. */
function densestBand(rects: readonly Rect[], length: number): { top: number; bottom: number } {
  let best = { count: -1, top: 0, bottom: 0 };
  for (const start of rects) {
    const inside = rects.filter(rect => rect.y >= start.y && rect.y + rect.height <= start.y + length);
    if (inside.length <= best.count) continue;
    best = { count: inside.length, top: start.y, bottom: Math.max(...inside.map(rect => rect.y + rect.height)) };
  }
  return best.count < 0 ? { top: 0, bottom: 0 } : best;
}

/**
 * The node Organize keeps in place on screen: `selected` when it is drawn,
 * else the node whose centre is nearest the middle of the view among those at
 * least partly in it. Undefined when no node is in view.
 */
export function placeKeeper(rects: ReadonlyMap<string, Rect>, transform: Transform, size: Size, selected?: string): string | undefined {
  if (selected && rects.has(selected)) return selected;
  const { x, y, k } = transform;
  const middle = { x: (size.width / 2 - x) / k, y: (size.height / 2 - y) / k };
  let best: { key: string; distance: number } | undefined;
  for (const [key, rect] of rects) {
    if (!showsAny(transform, size, [rect])) continue;
    const distance = Math.hypot(rect.x + rect.width / 2 - middle.x, rect.y + rect.height / 2 - middle.y);
    if (!best || distance < best.distance) best = { key, distance };
  }
  return best?.key;
}

/** The pan, at the same zoom, that puts canvas point `after` where `before` is on screen under `transform`. */
export function keepPlace(transform: Transform, before: Point, after: Point): Transform {
  const { x, y, k } = transform;
  return { x: x + (before.x - after.x) * k, y: y + (before.y - after.y) * k, k };
}

/**
 * Where a box of `size` goes so it stays inside `area` (screen pixels from the
 * canvas's top-left) with `margin` to spare, starting from `at`, its wanted
 * top-left. `below` is extra room kept under it, for a problem line. A box
 * larger than the area keeps its top-left inside.
 */
export function clampBox(at: Point, size: Size, area: Size, margin = 12, below = 0): Point {
  const clamp = (value: number, length: number, room: number, extra: number) =>
    Math.max(margin, Math.min(value, room - margin - length - extra));
  return { x: clamp(at.x, size.width, area.width, 0), y: clamp(at.y, size.height, area.height, below) };
}

/**
 * Where a popover of `size` opens beside `node` (both screen pixels), `gap`
 * away and centred on it: on the side with more free room, right or left;
 * on the other side when only that one has room for it; then kept inside
 * `area`. Never over the node unless the area is too narrow for either side.
 */
export function besideBox(node: Rect, size: Size, area: Size, gap = 8, margin = 12): Point {
  const top = node.y + node.height / 2 - size.height / 2;
  const right = node.x + node.width + gap, left = node.x - gap - size.width;
  const roomRight = area.width - margin - right, roomLeft = node.x - gap - margin;
  const fitsRight = roomRight >= size.width, fitsLeft = roomLeft >= size.width;
  const x = fitsRight && fitsLeft ? (roomRight >= roomLeft ? right : left) : fitsRight ? right : fitsLeft ? left : right;
  return clampBox({ x, y: top }, size, area, margin);
}

/**
 * The smallest move that takes `rect` off `box` (both screen pixels), up or
 * left, `margin` clear of it, while `rect` stays inside `area` by `margin`:
 * how a node being revealed, or a form, keeps off the minimap. Zero when they
 * do not meet or neither move fits.
 */
export function clearOf(rect: Rect, box: Rect, area: Size, margin = 12): { dx: number; dy: number } {
  const meets = rect.x < box.x + box.width + margin && box.x < rect.x + rect.width + margin
    && rect.y < box.y + box.height + margin && box.y < rect.y + rect.height + margin;
  if (!meets) return { dx: 0, dy: 0 };
  const dy = box.y - margin - (rect.y + rect.height), dx = box.x - margin - (rect.x + rect.width);
  const moves = [{ dx: 0, dy }, { dx, dy: 0 }].filter(move => rect.y + move.dy >= margin && rect.x + move.dx >= margin && rect.x + move.dx + rect.width <= area.width);
  return moves.sort((a, b) => Math.abs(a.dx + a.dy) - Math.abs(b.dx + b.dy))[0] ?? { dx: 0, dy: 0 };
}

/** Whether a viewport of `size` under `transform` shows at least part of one of `rects`. */
export function showsAny(transform: Transform, size: Size, rects: Iterable<Rect>): boolean {
  const { x, y, k } = transform;
  if (!(k > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  for (const rect of rects) {
    const left = rect.x * k + x, top = rect.y * k + y;
    if (left < size.width && left + rect.width * k > 0 && top < size.height && top + rect.height * k > 0) return true;
  }
  return false;
}

/**
 * The pan that brings `rect` (graph units) fully into a viewport of `size`
 * under `transform`. Zero when it is already fully visible. Otherwise the
 * smallest move that leaves `margin` pixels around it; a rect larger than the
 * viewport is centred across and shows its top.
 */
export function revealShift(rect: Rect, transform: Transform, size: Size, margin = 24): { dx: number; dy: number } {
  const { x, y, k } = transform;
  const { width, height } = size;
  const left = rect.x * k + x, top = rect.y * k + y, right = left + rect.width * k, bottom = top + rect.height * k;
  if (left >= 0 && top >= 0 && right <= width && bottom <= height) return { dx: 0, dy: 0 };
  let dx = 0, dy = 0;
  if (rect.width * k + 2 * margin > width) dx = width / 2 - (left + right) / 2;
  else if (left < margin) dx = margin - left;
  else if (right > width - margin) dx = width - margin - right;
  if (rect.height * k + 2 * margin > height) dy = Math.min(margin, height / 2) - top;
  else if (top < margin) dy = margin - top;
  else if (bottom > height - margin) dy = height - margin - bottom;
  return { dx, dy };
}

/** How the view pans while a drag rests near an edge. */
export const edgePanning = {
  /** Distance inside an edge, in pixels, where panning starts. */
  band: 40,
  /** Distance past an edge, in pixels, where panning stops: the pointer has left for another region. */
  overshoot: 72,
  /** Screen pixels per second at the edge and beyond it. */
  maxSpeed: 600,
  /** Panning stops once the graph's edge is this far inside the viewport. */
  margin: 24,
  /** Speed while the pointer is over a rule that takes the fact, so it stays under the pointer long enough to drop. */
  overTarget: 0.3,
};

/**
 * Panning speed along one axis, in screen pixels per second, for a pointer at
 * `at` in a viewport `length` long. Positive moves the graph towards higher
 * coordinates, which brings what lies before the low edge into view. The speed
 * grows with the square of how deep the pointer is in the band, and is the
 * maximum at the edge and up to `overshoot` past it.
 */
export function edgeSpeed(at: number, length: number, settings = edgePanning): number {
  const { band, overshoot, maxSpeed } = settings;
  const depth = (distance: number) => {
    if (distance < -overshoot || distance >= band) return 0;
    if (distance <= 0) return 1;
    return ((band - distance) / band) ** 2;
  };
  return maxSpeed * (depth(at) - depth(length - at));
}

/**
 * The pan for one frame of `seconds` while a drag's pointer is at `pointer`
 * (viewport pixels), limited so the graph's `bounds` (screen pixels) never
 * moves further than `margin` inside the viewport. Zero means nothing left to pan.
 */
export function edgePan(pointer: Point, size: Size, bounds: Rect, seconds: number, settings = edgePanning): { dx: number; dy: number } {
  const across = (value: number, length: number) => value >= -settings.overshoot && value <= length + settings.overshoot;
  if (!across(pointer.x, size.width) || !across(pointer.y, size.height)) return { dx: 0, dy: 0 };
  const limit = (move: number, low: number, high: number, length: number) => {
    // Moving the graph forward is allowed while its low edge is left of the margin.
    if (move > 0) return Math.max(0, Math.min(move, settings.margin - low));
    if (move < 0) return Math.min(0, Math.max(move, length - settings.margin - high));
    return 0;
  };
  const dx = limit(edgeSpeed(pointer.x, size.width, settings) * seconds, bounds.x, bounds.x + bounds.width, size.width);
  const dy = limit(edgeSpeed(pointer.y, size.height, settings) * seconds, bounds.y, bounds.y + bounds.height, size.height);
  return { dx, dy };
}

const near = (a: Transform, b: Transform) => Math.abs(a.k - b.k) < 1e-3 && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1;

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export class View {
  readonly viewport: HTMLElement;
  #apply: (transform: Transform) => void;
  #onPressed: (fitted: boolean, actual: boolean) => void;
  #bounds: Rect = { x: 0, y: 0, width: 1, height: 1 };
  /** The graph's bounds as drawn at a zoom, where cards grow to hold their names; see setGrownBounds. */
  #grownBounds?: (k: number) => Rect;
  /** Fit for the size it was computed at, until the bounds, the insets, or the size change. */
  #fitCache?: { width: number; height: number; target: Transform };
  #insets: Insets = noInsets;
  #transform: Transform = { x: 0, y: 0, k: 1 };
  /** True while the view shows exactly Fit, for the Fit button's pressed state. */
  #fitted = false;
  #pointers = new Map<number, Point>();
  #pan?: { start: Point; last: Point; moved: boolean; pinch?: { distance: number; midpoint: Point } };
  #swallowClick = false;
  #lastPointer?: Point;
  #gestureZoom?: number;
  #glide?: number;
  #edge?: { frame: number; last?: number };

  /**
   * `apply` draws a new transform; `onPressed` reports whether the view is
   * exactly Fit map and whether it is at Actual size, for their aria-pressed.
   */
  constructor(viewport: HTMLElement, apply: (transform: Transform) => void, onPressed: (fitted: boolean, actual: boolean) => void) {
    this.viewport = viewport;
    this.#apply = apply;
    this.#onPressed = onPressed;
    this.#listen();
  }

  get transform(): Transform { return this.#transform; }
  get fitted(): boolean { return this.#fitted; }
  /** Whether a glide (glideTo) is under way, which any other move of the view would cut short. */
  get gliding(): boolean { return this.#glide !== undefined; }
  get size(): Size { return { width: this.viewport.clientWidth, height: this.viewport.clientHeight }; }

  get bounds(): Rect { return this.#bounds; }

  /** Graph bounds, for Fit, the zoom floor, and edge panning. Never moves the view: nodes moving must not refit it. */
  setBounds(bounds: Rect) {
    this.#bounds = bounds;
    this.#fitCache = undefined;
    this.#report();
  }

  /**
   * How big the graph draws at a zoom, when nodes grow below the detail floor:
   * Fit takes the zoom at which the graph as drawn there fits.
   */
  setGrownBounds(grown: (k: number) => Rect) {
    this.#grownBounds = grown;
    this.#fitCache = undefined;
  }

  /** Room the floating controls take, which Fit keeps clear. */
  setInsets(insets: Insets) {
    this.#insets = insets;
    this.#fitCache = undefined;
  }

  /** Fit for a viewport of `width` by `height`: the plain fit, then refitted a few times to the bounds as drawn at its zoom. */
  #fit(width: number, height: number): Transform {
    const cached = this.#fitCache;
    if (cached && cached.width === width && cached.height === height) return cached.target;
    let target = fitTransform(this.#bounds, width, height, this.#insets);
    for (let round = 0; round < 3 && this.#grownBounds; round++) {
      const next = fitTransform(this.#grownBounds(target.k), width, height, this.#insets);
      const settled = Math.abs(next.k - target.k) < 1e-4;
      target = next;
      if (settled) break;
    }
    this.#fitCache = { width, height, target };
    return target;
  }

  /** Moves the view at once. Any move stops a reveal that is still gliding. */
  set(transform: Transform, fitted = false) {
    this.#stopGlide();
    this.#show(transform, fitted);
  }

  #show(transform: Transform, fitted: boolean) {
    this.#transform = transform;
    this.#fitted = fitted;
    this.#apply(transform);
    this.#report();
  }

  #report() {
    const { width, height } = this.size;
    const fit = width && height ? this.#fit(width, height) : undefined;
    this.#onPressed(!!fit && near(this.#transform, fit), Math.abs(this.#transform.k - 1) < 1e-3);
  }

  /** Glides to `transform` over 150 ms, or jumps there when the user prefers reduced motion. */
  glideTo(transform: Transform, fitted = false) {
    this.#stopGlide();
    const from = this.#transform;
    if (reducedMotion() || typeof requestAnimationFrame !== 'function') { this.#show(transform, fitted); return; }
    let start: number | undefined;
    const step = (now: number) => {
      start ??= now;
      const t = Math.min(1, (now - start) / 150);
      const ease = 1 - (1 - t) ** 3;
      this.#show({ x: from.x + (transform.x - from.x) * ease, y: from.y + (transform.y - from.y) * ease, k: from.k + (transform.k - from.k) * ease }, fitted);
      this.#glide = t < 1 ? requestAnimationFrame(step) : undefined;
    };
    this.#glide = requestAnimationFrame(step);
  }

  #stopGlide() {
    if (this.#glide === undefined) return;
    cancelAnimationFrame(this.#glide);
    this.#glide = undefined;
  }

  /** Converts a client point to viewport-relative pixels. */
  local(client: Point): Point {
    const rect = this.viewport.getBoundingClientRect();
    return { x: client.x - rect.left - this.viewport.clientLeft, y: client.y - rect.top - this.viewport.clientTop };
  }

  /** Converts a client point to graph units. */
  toGraph(client: Point): Point {
    const at = this.local(client);
    const { x, y, k } = this.#transform;
    return { x: (at.x - x) / k, y: (at.y - y) / k };
  }

  #centre(): Point {
    const rect = this.viewport.getBoundingClientRect();
    return { x: rect.left + this.viewport.clientLeft + this.viewport.clientWidth / 2, y: rect.top + this.viewport.clientTop + this.viewport.clientHeight / 2 };
  }

  #minZoom() {
    return Math.min(0.2, fitZoom(this.#bounds, this.viewport.clientWidth, this.viewport.clientHeight, this.#insets));
  }

  /** Zooms to `k`, keeping the graph point under `anchor` (client coordinates) where it is. */
  zoomTo(k: number, anchor: Point = this.#centre()) {
    const next = Math.max(this.#minZoom(), Math.min(2, k));
    const at = this.local(anchor);
    const { x, y, k: current } = this.#transform;
    const graph = { x: (at.x - x) / current, y: (at.y - y) / current };
    this.set({ x: at.x - graph.x * next, y: at.y - graph.y * next, k: next });
  }

  zoomBy(factor: number, anchor?: Point) { this.zoomTo(this.#transform.k * factor, anchor); }

  /** Fits the whole graph. `glide` moves there over 150 ms. */
  fit(glide = false) {
    const { width, height } = this.size;
    if (!width || !height) return;
    const target = this.#fit(width, height);
    if (glide) this.glideTo(target, true);
    else this.set(target, true);
  }

  /** The first view of `rects`: see firstView. `glide` moves there over 150 ms. */
  open(rects: readonly Rect[], glide = false) {
    const { width, height } = this.size;
    if (!width || !height) return;
    const target = firstView(rects, width, height, this.#insets);
    const fitted = near(target, this.#fit(width, height));
    if (glide) this.glideTo(target, fitted);
    else this.set(target, fitted);
  }

  /** Brings `rect` fully into view by the smallest pan, gliding there; does nothing when it is already in view. */
  reveal(rect: Rect, margin = 24) {
    const { dx, dy } = revealShift(rect, this.#transform, this.size, margin);
    if (!dx && !dy) return;
    const { x, y, k } = this.#transform;
    this.glideTo({ x: x + dx, y: y + dy, k });
  }

  panBy(dx: number, dy: number) {
    const { x, y, k } = this.#transform;
    this.set({ x: x + dx, y: y + dy, k });
  }

  /**
   * Starts panning towards the edge the pointer rests near, while `pointer`
   * returns the drag's client point. Each frame calls `moved`, so the caller can
   * aim at whatever is now under the still pointer, and slows down while
   * `overTarget` says that is a rule that takes the fact. The loop stops by
   * itself when the drag ends, the pointer leaves the edge band, or the
   * graph's edge is in view, so no frames run at rest. `bounded` false pans
   * past the graph's edge, for a node being moved out of it.
   */
  edgePan(pointer: () => Point | undefined, moved: () => void, from: Point, overTarget: () => boolean = () => false, bounded = true) {
    if (this.#edge || typeof requestAnimationFrame !== 'function' || !this.#edgeStep(from, 1 / 60, true, bounded)) return;
    const edge: { frame: number; last?: number } = { frame: 0 };
    const step = (now: number) => {
      const client = pointer();
      if (!client) { this.#edge = undefined; return; }
      const elapsed = edge.last === undefined ? 1 / 60 : Math.min(0.05, (now - edge.last) / 1000);
      const seconds = elapsed * (overTarget() ? edgePanning.overTarget : 1);
      edge.last = now;
      if (!this.#edgeStep(client, seconds, false, bounded)) { this.#edge = undefined; return; }
      moved();
      edge.frame = requestAnimationFrame(step);
    };
    this.#edge = edge;
    edge.frame = requestAnimationFrame(step);
  }

  /** One frame of edge panning for a pointer at `client`. Returns false when there is nothing to pan. */
  #edgeStep(client: Point, seconds: number, dryRun: boolean, bounded: boolean): boolean {
    const size = this.size;
    if (!size.width || !size.height) return false;
    const { x, y, k } = this.#transform;
    const b = this.#bounds;
    // Unbounded: a graph far larger than any screen, so only the pointer decides.
    const bounds = bounded ? { x: b.x * k + x, y: b.y * k + y, width: b.width * k, height: b.height * k } : { x: -1e7, y: -1e7, width: 2e7, height: 2e7 };
    const { dx, dy } = edgePan(this.local(client), size, bounds, seconds);
    if (!dx && !dy) return false;
    if (!dryRun) this.panBy(dx, dy);
    return true;
  }

  #listen() {
    const viewport = this.viewport;
    // Focus can scroll even an overflow: hidden box to reveal an element. The
    // transform does the panning, so undo any scroll.
    viewport.addEventListener('scroll', () => {
      if (viewport.scrollLeft || viewport.scrollTop) { viewport.scrollLeft = 0; viewport.scrollTop = 0; }
    });
    // A resize (the inspector opening, the window changing) leaves the view
    // where it is, so a click that opens the inspector never moves the node.
    new ResizeObserver(() => this.#report()).observe(viewport);

    viewport.addEventListener('wheel', event => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
      if (event.ctrlKey || event.metaKey) {
        if (this.#gestureZoom !== undefined) return;
        // A trackpad pinch sends small deltas; a mouse notch sends 100 or more,
        // which is capped so one notch zooms about 1.28 times rather than 3.
        const delta = Math.max(-25, Math.min(25, event.deltaY * unit));
        this.zoomBy(Math.exp(-delta * 0.01), { x: event.clientX, y: event.clientY });
      } else {
        const dx = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
        const dy = event.shiftKey && !event.deltaX ? 0 : event.deltaY;
        this.panBy(-dx * unit, -dy * unit);
      }
    }, { passive: false });

    // Safari reports trackpad pinch as gesture events instead of Ctrl+wheel.
    viewport.addEventListener('gesturestart', event => { event.preventDefault(); this.#gestureZoom = this.#transform.k; });
    viewport.addEventListener('gesturechange', event => {
      event.preventDefault();
      const scale = (event as unknown as { scale?: number }).scale;
      if (this.#gestureZoom !== undefined && typeof scale === 'number' && scale > 0) this.zoomTo(this.#gestureZoom * scale, this.#lastPointer);
    });
    viewport.addEventListener('gestureend', event => { event.preventDefault(); this.#gestureZoom = undefined; });

    viewport.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' && (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)) return;
      // Nodes move or pull wires, and controls in the overlays keep their own presses.
      if (event.target instanceof Element && event.target.closest('[data-node], [data-no-pan], button, input, select, textarea, label, form')) return;
      const point = { x: event.clientX, y: event.clientY };
      this.#pointers.set(event.pointerId, point);
      if (this.#pointers.size === 1) this.#pan = { start: point, last: point, moved: false };
      else if (this.#pan) {
        const gesture = this.#gesture();
        this.#pan.moved = true;
        if (gesture) this.#pan.pinch = gesture;
      }
    });
    viewport.addEventListener('pointermove', event => { this.#lastPointer = { x: event.clientX, y: event.clientY }; });
    window.addEventListener('pointermove', event => {
      if (!this.#pointers.has(event.pointerId) || !this.#pan) return;
      const point = { x: event.clientX, y: event.clientY };
      this.#pointers.set(event.pointerId, point);
      const pan = this.#pan;
      if (!pan.moved && Math.hypot(point.x - pan.start.x, point.y - pan.start.y) < 5) return;
      if (!pan.moved) {
        pan.moved = true;
        viewport.classList.add('panning');
        // Capture after the threshold, so a plain click keeps its target and focus.
        if (!viewport.hasPointerCapture(event.pointerId)) viewport.setPointerCapture(event.pointerId);
      }
      event.preventDefault();
      const gesture = this.#gesture();
      if (pan.pinch && gesture && gesture.distance > 0) {
        this.zoomTo(this.#transform.k * gesture.distance / pan.pinch.distance, gesture.midpoint);
        this.panBy(gesture.midpoint.x - pan.pinch.midpoint.x, gesture.midpoint.y - pan.pinch.midpoint.y);
        pan.pinch = gesture;
      } else if (this.#pointers.size === 1) {
        this.panBy(point.x - pan.last.x, point.y - pan.last.y);
        pan.last = point;
      }
    }, { passive: false });
    const end = (event: PointerEvent) => {
      if (!this.#pointers.delete(event.pointerId)) return;
      if (this.#pan?.moved) this.#swallowClick = true;
      if (this.#pointers.size === 1 && this.#pan) {
        const remaining = [...this.#pointers.values()][0]!;
        this.#pan = { start: remaining, last: remaining, moved: true };
      } else if (!this.#pointers.size) {
        this.#pan = undefined;
        viewport.classList.remove('panning');
      }
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', () => this.cancelPan());
    window.addEventListener('pointerdown', () => { this.#swallowClick = false; }, true);
    // Window capture, registered before drag.ts installs its own, so the click
    // that ends a pan never reaches a node or the canvas drop zone.
    window.addEventListener('click', event => {
      if (!this.#swallowClick) return;
      this.#swallowClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }

  /** Forgets the presses under way, so one that opened a context menu or lost the window never turns into a pan. */
  cancelPan() {
    this.#pointers.clear();
    this.#pan = undefined;
    this.viewport.classList.remove('panning');
  }

  #gesture() {
    const [first, second] = [...this.#pointers.values()];
    if (!first || !second) return undefined;
    return {
      midpoint: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
      distance: Math.hypot(first.x - second.x, first.y - second.y),
    };
  }
}
