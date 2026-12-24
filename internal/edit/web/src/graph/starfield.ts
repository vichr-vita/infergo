// The sky behind the graph in Space mode. The canvas inserts `element` and
// then `veil` (an unseen sheet that keeps motion over the sky cheap: see
// graph/space.css) as the viewport's first children and calls `view` whenever the pan, the zoom, or the
// canvas size changes. In Corpo mode the element is hidden (graph/space.css)
// and `view` returns at once.
//
// The sky is what moves in the editor while nobody touches it: some of its
// stars twinkle, and now and then a shooting star crosses it. The motes of
// the dust under the nodes (dust.ts) move on its beat (`onBeat`), and the
// wires follow the floating nodes (float.ts) on every beat, busy or not
// (`onPulse`).
// `ambient.rate` times a second a few of the stars that twinkle take a new
// brightness, and only the small boxes around those are drawn again (a
// shooting star, for under a second, `ambient.meteorRate` times a second,
// and only the box around its streak). A whole-window redraw at that rate
// was measured at an eighth of a CPU core with a GPU and a third without.
// Nothing is drawn while the tab is hidden, the window has lost focus, the
// canvas is busy moving nodes, the user prefers reduced motion, or the mode
// is Corpo: see `#breathe`. Settings (effects.ts) can still the stars: then
// the beat goes on for what moves on it, and draws nothing of the sky.
//
// The stars are generated once from a fixed seed, so every load shows the same
// sky, in three depths. Each depth is a square tile repeated across the
// viewport: it shifts by a small fraction of the pan (the far one least) and
// spreads a little with the zoom, so moving the view gives parallax and the
// sky has no edge.
import { effects } from '../effects';
import { currentTheme, skyHeld } from '../theme';
import type { Transform } from './view';

type Size = { width: number; height: number };

/** One depth of the sky. `pan` is the share of the canvas's pan it follows; its spacing scales with zoom^`zoom`. */
export type Layer = { tile: number; count: number; pan: number; zoom: number; radius: readonly [number, number]; alpha: readonly [number, number] };

/** Far to near. Tiles differ in size so their repeats never line up. */
export const layers: readonly Layer[] = [
  { tile: 2048, count: 620, pan: 0.03, zoom: 0.02, radius: [0.45, 0.8], alpha: [0.25, 0.55] },
  { tile: 2304, count: 240, pan: 0.08, zoom: 0.05, radius: [0.6, 1.05], alpha: [0.4, 0.75] },
  { tile: 2560, count: 140, pan: 0.16, zoom: 0.1, radius: [0.8, 1.7], alpha: [0.55, 0.95] },
];

/** A star at least this large, in CSS pixels, is one of the bright ones and has a halo `haloReach` times its radius. */
export const haloFrom = 1.2, haloReach = 7;

/** A plain star, or one of the few faintly warm or cool ones. */
export type Tint = 'plain' | 'warm' | 'cool';

/** A star in its layer's tile: `x` and `y` in 0..tile, a radius in CSS pixels, an opacity, and whether it twinkles. */
export type Star = { x: number; y: number; radius: number; alpha: number; tint: Tint; twinkles: boolean };

/** What the sky does while nobody touches the editor. Times are seconds. */
export const ambient = {
  /** Beats a second while idle. On each, some of the stars that twinkle take a new brightness. */
  rate: 3,
  /** The share of plain stars that twinkle, and of the bright ones with a halo, */
  share: 0.12,
  brightShare: 0.6,
  /** the share of those that change on one beat, */
  changing: 0.08,
  /** and the least of its light one shows; the most is all of it. */
  dimmest: 0.25,
  /** A shooting star crosses a quarter of the sky this fast, drawn this many times a second while it lasts, */
  meteorTime: 0.7,
  meteorRate: 30,
  /** the first one this long after the sky comes alive, the next after a wait between these two. */
  meteorFirst: 7,
  meteorEvery: [22, 48] as readonly [number, number],
};

/** FNV-1a: a seed from a node's key, so a node keeps its dust (dust.ts) and its float (float.ts) on every load. */
export function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  return value >>> 0;
}

/** A small seeded generator (mulberry32), so the sky, and the dust under the nodes (dust.ts), are the same on every load. */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The stars of every layer, generated from `seed`. Called once per page. */
export function generateSky(seed = 0x5ca1ab1e): Star[][] {
  const next = random(seed);
  // Squaring skews toward the low end: most stars are small and dim, a few stand out.
  const skewed = ([low, high]: readonly [number, number]) => low + (high - low) * next() ** 2;
  // Which stars twinkle comes from a generator of its own, so the stars are where they were before any did.
  const flicker = random(seed ^ 0x7f4a7c15);
  return layers.map(layer => Array.from({ length: layer.count }, (): Star => {
    const tint = next();
    const x = next() * layer.tile, y = next() * layer.tile, radius = skewed(layer.radius), alpha = skewed(layer.alpha);
    return {
      x, y, radius, alpha, tint: tint < 0.07 ? 'warm' : tint < 0.14 ? 'cool' : 'plain',
      twinkles: flicker() < (radius >= haloFrom ? ambient.brightShare : ambient.share),
    };
  }));
}

/** How far a star's light reaches from its centre, in CSS pixels: its radius, or its halo's. */
const reachOf = (star: Star) => star.radius >= haloFrom ? star.radius * haloReach : star.radius;

type Box = { x: number; y: number; width: number; height: number };

/** The box on whole pixels that holds everything within `reach` of the line from `a` to `b`, or of the point `a`. */
function boxAround(a: { x: number; y: number }, reach: number, b = a): Box {
  const x = Math.floor(Math.min(a.x, b.x) - reach), y = Math.floor(Math.min(a.y, b.y) - reach);
  return { x, y, width: Math.ceil(Math.max(a.x, b.x) + reach) - x, height: Math.ceil(Math.max(a.y, b.y) + reach) - y };
}

/**
 * Where a star's centre is drawn in a viewport of `size`, once per repeat of its layer's tile. A star's light
 * reaches past its centre, so one just off the left or top edge is drawn too.
 */
function* spots(star: Star, place: ReturnType<typeof placeLayer>, size: Size): Generator<{ x: number; y: number }> {
  const reach = reachOf(star);
  const left = modulo(star.x * place.scale + place.x + reach, place.period) - reach;
  const top = modulo(star.y * place.scale + place.y + reach, place.period) - reach;
  for (let x = left; x < size.width + reach; x += place.period) {
    for (let y = top; y < size.height + reach; y += place.period) yield { x, y };
  }
}

const modulo = (value: number, period: number) => ((value % period) + period) % period;

/**
 * Where a layer's tile sits on screen for a view: its scale and its offset in
 * CSS pixels. A star at (x, y) in the tile draws at (x × scale + offset) modulo
 * tile × scale, repeated across the viewport. The spread is about the centre
 * of the viewport, so zooming never slides the whole sky to one side.
 */
export function placeLayer(layer: Layer, transform: Transform, size: Size): { scale: number; x: number; y: number; period: number } {
  const scale = transform.k ** layer.zoom;
  return {
    scale,
    x: transform.x * layer.pan + (size.width / 2) * (1 - scale),
    y: transform.y * layer.pan + (size.height / 2) * (1 - scale),
    period: layer.tile * scale,
  };
}

let draws = 0;

declare global {
  interface Window {
    /** Read-only for tests: how many times the sky has been drawn since the page loaded, and whether it is twinkling. */
    infergoSky?: { draws(): number; alive(): boolean };
  }
}

/**
 * The soft glow around a bright star, drawn once per colour and stamped under
 * each one, so a redraw rasterises no gradient.
 */
function halo(colour: string): HTMLCanvasElement {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 64;
  const context = sprite.getContext('2d');
  if (!context) throw new Error('The sky needs a 2D canvas context');
  const glow = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  glow.addColorStop(0, colour);
  glow.addColorStop(1, 'transparent');
  context.globalAlpha = 0.28;
  context.fillStyle = glow;
  context.fillRect(0, 0, 64, 64);
  return sprite;
}

export class Starfield {
  readonly element = document.createElement('canvas');
  readonly veil = document.createElement('div');
  readonly #stars = generateSky();
  /** The share of its light each star shows now, by layer and star: 1 until it twinkles. */
  readonly #light = this.#stars.map(stars => stars.map(() => 1));
  /** The stars that twinkle, as [layer, star]. */
  readonly #twinkling = this.#stars.flatMap((stars, layer) => stars.flatMap((star, index) => star.twinkles ? [[layer, index] as const] : []));
  #last: { transform: Transform; size: Size } | undefined;
  #pending: number | undefined;
  /** What the pending draw has to draw again: the boxes that changed, or everything. */
  #dirty: Box[] | 'all' = [];
  #colours: Record<Tint, string> | undefined;
  #halos: Record<Tint, HTMLCanvasElement> | undefined;
  readonly #busy: () => boolean;
  readonly #onBeat: () => void;
  readonly #onPulse: (alive: boolean) => void;
  readonly #reduced = matchMedia('(prefers-reduced-motion: reduce)');
  /** Whether the window has the focus. Kept from the events: a test can take the focus away with one. */
  #focused = document.hasFocus();
  /** The timer of the next beat while the sky is alive. */
  #timer: number | undefined;
  /** Seconds of the sky's life: the clock the shooting stars keep. It stands still while the sky does. */
  #seconds = 0;
  #since: number | undefined;
  /** The shooting star in flight with the box its streak was last drawn in, and when the next one starts. */
  #meteor: { start: number; x: number; y: number; angle: number; drawn?: Box } | undefined;
  #nextMeteor = ambient.meteorFirst;
  readonly #chance = random(0x0dd5ca1e);

  /**
   * `busy` says whether the canvas is moving nodes or the author is dragging: the sky stands still meanwhile, so it
   * never adds to the cost of a frame of motion. `onBeat` runs on each beat of the stars, just before the frame that
   * draws them, so whatever else moves at rest (the dust, dust.ts) is drawn in that frame and costs no frame of its own.
   * `onPulse` runs with `true` on every beat, also while the canvas is busy, and with `false` when the sky stops, so
   * the float of the nodes (float.ts) keeps its wires in step with it and stands still whenever the sky does.
   */
  constructor(busy: () => boolean, onBeat: () => void, onPulse: (alive: boolean) => void) {
    this.#busy = busy;
    this.#onBeat = onBeat;
    this.#onPulse = onPulse;
    this.element.className = 'graph-sky';
    this.element.setAttribute('aria-hidden', 'true');
    this.veil.className = 'graph-veil';
    this.veil.setAttribute('aria-hidden', 'true');
    window.infergoSky = { draws: () => draws, alive: () => this.#timer !== undefined };
    document.addEventListener('infergo:theme', () => {
      this.#colours = this.#halos = undefined;
      this.#draw('all');
      this.#breathe();
    });
    document.addEventListener('infergo:eclipse', () => this.#breathe());
    document.addEventListener('visibilitychange', () => this.#breathe());
    window.addEventListener('focus', () => { this.#focused = true; this.#breathe(); });
    window.addEventListener('blur', () => { this.#focused = false; this.#breathe(); });
    this.#reduced.addEventListener('change', () => this.#breathe());
    document.addEventListener('infergo:effects', () => {
      if (effects().twinkle) return;
      // Stilled, every star shows all its light, and a shooting star in flight is gone.
      for (const light of this.#light) light.fill(1);
      this.#meteor = undefined;
      this.#schedule('all');
    });
    this.#watchPixelRatio();
    this.#breathe();
  }

  /**
   * Starts or stops the beats to match the page: alive only in Space
   * mode, while no eclipse holds the sky still, in a visible tab of a focused window, for a user who has not asked
   * for reduced motion. Called whenever one of those changes.
   */
  #breathe() {
    const alive = currentTheme() === 'space' && !skyHeld() && !document.hidden && this.#focused && !this.#reduced.matches;
    if (alive === (this.#timer !== undefined)) return;
    // The first draw comes a beat later, never from within this call: the canvas that says whether it is busy may
    // still be under construction.
    if (alive) { this.#since = undefined; this.#timer = window.setTimeout(() => this.#beat(), 1000 / ambient.rate); return; }
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#onPulse(false);
    // A streak cut short is wiped, so a still sky never shows half a shooting star.
    if (this.#meteor?.drawn) this.#schedule([this.#meteor.drawn]);
    this.#meteor = undefined;
  }

  /** One beat, and the timer of the next: sooner while a shooting star is in flight. */
  #beat() {
    this.#timer = window.setTimeout(() => this.#beat(), 1000 / (this.#meteor ? ambient.meteorRate : ambient.rate));
    this.#onPulse(true);
    const now = performance.now() / 1000;
    const elapsed = this.#since === undefined ? 0 : now - this.#since;
    this.#since = now;
    // Busy, the clock stands still with the stars, so they go on from where they were.
    if (this.#busy() || !this.#last) return;
    const { transform, size } = this.#last;
    const dirty: Box[] = [];
    // A beat of the stars is due every 1 / rate seconds, also while the faster beats of a shooting star run.
    const beats = Math.floor((this.#seconds + elapsed) * ambient.rate) - Math.floor(this.#seconds * ambient.rate);
    this.#seconds += elapsed;
    if (beats > 0) this.#onBeat();
    if (!effects().twinkle) return;
    for (let change = 0; change < (beats > 0 ? Math.ceil(this.#twinkling.length * ambient.changing) : 0); change++) {
      const [layer, index] = this.#twinkling[Math.floor(this.#chance() * this.#twinkling.length)]!;
      this.#light[layer]![index] = ambient.dimmest + (1 - ambient.dimmest) * this.#chance();
      const star = this.#stars[layer]![index]!;
      for (const at of spots(star, placeLayer(layers[layer]!, transform, size), size)) dirty.push(boxAround(at, reachOf(star) + 1));
    }
    if (this.#meteor?.drawn) dirty.push(this.#meteor.drawn);
    if (this.#meteor && this.#seconds - this.#meteor.start > ambient.meteorTime) this.#meteor = undefined;
    if (!this.#meteor && this.#seconds >= this.#nextMeteor) {
      const [least, most] = ambient.meteorEvery;
      this.#nextMeteor = this.#seconds + least + (most - least) * this.#chance();
      // From somewhere in the upper two thirds, heading down and to one side.
      this.#meteor = { start: this.#seconds, x: 0.15 + 0.7 * this.#chance(), y: 0.05 + 0.5 * this.#chance(), angle: Math.PI * (0.15 + 0.2 * this.#chance()) * (this.#chance() < 0.5 ? 1 : -1) + Math.PI / 2 };
    }
    if (this.#meteor) {
      const { head, end } = this.#streakLine(this.#meteor, size);
      this.#meteor.drawn = boxAround(head, 3, end);
      dirty.push(this.#meteor.drawn);
    }
    if (dirty.length) this.#schedule(dirty);
  }

  /** Draws `dirty` again, or everything, on the next frame: once, however many times it is asked within one. */
  #schedule(dirty: Box[] | 'all') {
    this.#dirty = dirty === 'all' || this.#dirty === 'all' ? 'all' : [...this.#dirty, ...dirty];
    this.#pending ??= requestAnimationFrame(() => {
      this.#pending = undefined;
      const what = this.#dirty;
      this.#dirty = [];
      this.#draw(what);
    });
  }

  /**
   * Draws the sky for the view `transform` on a canvas of `size` CSS pixels, on the next frame: however many times
   * the view changes within a frame, the sky is drawn once, for the last of them.
   */
  view(transform: Transform, size: { width: number; height: number }) {
    this.#last = { transform: { ...transform }, size: { ...size } };
    if (currentTheme() !== 'space') return;
    this.#schedule('all');
  }

  // Redraws on a move to another screen or a browser zoom. The query matches
  // only the current ratio, so it fires once per change and is replaced.
  #watchPixelRatio() {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => {
      this.#watchPixelRatio();
      this.#draw('all');
    }, { once: true });
  }

  /**
   * Draws the sky: all of it, or only inside the boxes of `dirty`, where it is wiped and every star that reaches
   * in is drawn again. The canvas clips to the boxes, so the rest of it is neither cleared nor painted.
   */
  #draw(dirty: readonly Box[] | 'all') {
    if (currentTheme() !== 'space' || !this.#last) return;
    const { transform, size } = this.#last;
    const ratio = devicePixelRatio || 1;
    const width = Math.max(1, Math.round(size.width * ratio)), height = Math.max(1, Math.round(size.height * ratio));
    const canvas = this.element;
    // Setting the size clears the canvas, so it is set only when it changes, and then everything is drawn.
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; dirty = 'all'; }
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The sky needs a 2D canvas context');
    context.save();
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (dirty !== 'all') {
      context.beginPath();
      for (const box of dirty) context.rect(box.x, box.y, box.width, box.height);
      context.clip();
    }
    context.clearRect(0, 0, size.width + 1, size.height + 1);
    const colours = this.#colours ??= this.#readColours();
    const halos = this.#halos ??= { plain: halo(colours.plain), warm: halo(colours.warm), cool: halo(colours.cool) };
    // A box of `dirty` that a star's light reaches, when only those are drawn: the canvas would clip the others
    // away, but asking it to draw a thousand stars for the eight that changed is most of what a beat would cost.
    const within = (x: number, y: number, reach: number) => dirty === 'all'
      || dirty.some(box => x + reach > box.x && x - reach < box.x + box.width && y + reach > box.y && y - reach < box.y + box.height);
    this.#stars.forEach((stars, layer) => {
      const place = placeLayer(layers[layer]!, transform, size);
      for (const [index, star] of stars.entries()) {
        const reach = reachOf(star);
        for (const { x, y } of spots(star, place, size)) {
          if (!within(x, y, reach)) continue;
          context.fillStyle = colours[star.tint];
          context.globalAlpha = star.alpha * this.#light[layer]![index]!;
          if (star.radius >= haloFrom) context.drawImage(halos[star.tint], x - reach, y - reach, reach * 2, reach * 2);
          context.beginPath();
          context.arc(x, y, star.radius, 0, 2 * Math.PI);
          context.fill();
        }
      }
    });
    if (this.#meteor) this.#streak(context, size, colours.plain);
    context.restore();
    draws++;
  }

  /** The two ends of the shooting star's streak now: its head, and its tail a third of its path behind. */
  #streakLine(meteor: { start: number; x: number; y: number; angle: number }, size: Size): { head: { x: number; y: number }; end: { x: number; y: number }; progress: number } {
    const progress = Math.min(1, Math.max(0, (this.#seconds - meteor.start) / ambient.meteorTime));
    const reach = Math.hypot(size.width, size.height) / 4, tail = reach / 3;
    const along = (distance: number) => ({
      x: meteor.x * size.width + Math.cos(meteor.angle) * distance,
      y: meteor.y * size.height + Math.sin(meteor.angle) * distance,
    });
    return { head: along(reach * progress), end: along(Math.max(0, reach * progress - tail)), progress };
  }

  /** The shooting star where it is now: a short line, bright at its head, that fades in and out. */
  #streak(context: CanvasRenderingContext2D, size: Size, colour: string) {
    const meteor = this.#meteor;
    if (!meteor) return;
    const { head, end, progress } = this.#streakLine(meteor, size);
    const light = context.createLinearGradient(end.x, end.y, head.x, head.y);
    light.addColorStop(0, 'transparent');
    light.addColorStop(1, colour);
    context.globalAlpha = 0.7 * Math.sin(Math.PI * progress);
    context.strokeStyle = light;
    context.lineWidth = 1.2;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(end.x, end.y);
    context.lineTo(head.x, head.y);
    context.stroke();
  }

  // The star colours are tokens (ui/tokens.css), read again after each change of mode.
  #readColours(): Record<Tint, string> {
    const style = getComputedStyle(document.documentElement);
    const read = (token: string) => {
      const value = style.getPropertyValue(token).trim();
      if (!value) throw new Error(`The sky needs the ${token} token`);
      return value;
    };
    return { plain: read('--star'), warm: read('--star-warm'), cool: read('--star-cool') };
  }
}
