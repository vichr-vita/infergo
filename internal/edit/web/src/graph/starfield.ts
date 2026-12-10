// The sky behind the graph in Space mode. The canvas inserts `element` and
// then `veil` (an unseen sheet that keeps motion over the sky cheap: see
// graph/space.css) as the viewport's first children and calls `view` whenever the pan, the zoom, or the
// canvas size changes. In Light mode the element is hidden (graph/space.css)
// and `view` returns at once.
//
// The sky is the one thing in the editor that moves while nobody touches it:
// some of its stars twinkle, and now and then a shooting star crosses it. It
// is drawn `ambient.rate` times a second for that (a shooting star, for under
// a second, `ambient.meteorRate` times), and not at all while the tab is
// hidden, the window has lost focus, the canvas is busy moving nodes, the
// user prefers reduced motion, or the mode is Light: see `#breathe`.
//
// The stars are generated once from a fixed seed, so every load shows the same
// sky, in three depths. Each depth is a square tile repeated across the
// viewport: it shifts by a small fraction of the pan (the far one least) and
// spreads a little with the zoom, so moving the view gives parallax and the
// sky has no edge.
import { currentTheme } from '../theme';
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

/**
 * A star in its layer's tile: `x` and `y` in 0..tile, a radius in CSS pixels, and an opacity. One that twinkles dims
 * and returns once every `period` seconds, starting `phase` of the way through.
 */
export type Star = { x: number; y: number; radius: number; alpha: number; tint: Tint; twinkle?: { period: number; phase: number } };

/** What the sky does while nobody touches the editor. Times are seconds. */
export const ambient = {
  /** Draws a second while idle. A twinkle is slow, so twelve steps a second read as smooth. */
  rate: 12,
  /** The share of plain stars that twinkle, and of the bright ones with a halo, */
  share: 0.12,
  brightShare: 0.6,
  /** how much of its light one loses at its dimmest, */
  depth: 0.7,
  /** and how long one takes to dim and return, at the least and at the most. */
  period: [2.4, 6.5] as readonly [number, number],
  /** A shooting star crosses a quarter of the sky this fast, drawn this many times a second while it lasts, */
  meteorTime: 0.7,
  meteorRate: 30,
  /** the first one this long after the sky comes alive, the next after a wait between these two. */
  meteorFirst: 7,
  meteorEvery: [22, 48] as readonly [number, number],
};

/** A small seeded generator (mulberry32), so the sky is the same on every load. */
function random(seed: number): () => number {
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
    const star: Star = {
      x: next() * layer.tile, y: next() * layer.tile, radius: skewed(layer.radius), alpha: skewed(layer.alpha),
      tint: tint < 0.07 ? 'warm' : tint < 0.14 ? 'cool' : 'plain',
    };
    const twinkles = flicker() < (star.radius >= haloFrom ? ambient.brightShare : ambient.share);
    const period = ambient.period[0] + (ambient.period[1] - ambient.period[0]) * flicker(), phase = flicker();
    return twinkles ? { ...star, twinkle: { period, phase } } : star;
  }));
}

/** The share of its light a star shows `seconds` into the sky's life: 1 for one that does not twinkle. */
export function twinkleAt(star: Star, seconds: number): number {
  if (!star.twinkle) return 1;
  const turn = seconds / star.twinkle.period + star.twinkle.phase;
  return 1 - ambient.depth * (0.5 - 0.5 * Math.cos(2 * Math.PI * turn));
}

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

const modulo = (value: number, period: number) => ((value % period) + period) % period;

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
  #last: { transform: Transform; size: Size } | undefined;
  #pending: number | undefined;
  #colours: Record<Tint, string> | undefined;
  #halos: Record<Tint, HTMLCanvasElement> | undefined;
  readonly #busy: () => boolean;
  readonly #reduced = matchMedia('(prefers-reduced-motion: reduce)');
  /** Whether the window has the focus. Kept from the events: a test can take the focus away with one. */
  #focused = document.hasFocus();
  /** The timer of the next idle draw while the sky is alive. */
  #timer: number | undefined;
  /** Seconds of the sky's life: the clock the twinkle reads. It stands still while the sky does. */
  #seconds = 0;
  #since: number | undefined;
  /** The shooting star in flight, and when the next one starts. */
  #meteor: { start: number; x: number; y: number; angle: number } | undefined;
  #nextMeteor = ambient.meteorFirst;
  readonly #chance = random(0x0dd5ca1e);

  /** `busy` says whether the canvas is moving nodes or the author is dragging: the sky stands still meanwhile, so it never adds to the cost of a frame of motion. */
  constructor(busy: () => boolean) {
    this.#busy = busy;
    this.element.className = 'graph-sky';
    this.element.setAttribute('aria-hidden', 'true');
    this.veil.className = 'graph-veil';
    this.veil.setAttribute('aria-hidden', 'true');
    window.infergoSky = { draws: () => draws, alive: () => this.#timer !== undefined };
    document.addEventListener('infergo:theme', () => {
      this.#colours = this.#halos = undefined;
      this.#draw();
      this.#breathe();
    });
    document.addEventListener('visibilitychange', () => this.#breathe());
    window.addEventListener('focus', () => { this.#focused = true; this.#breathe(); });
    window.addEventListener('blur', () => { this.#focused = false; this.#breathe(); });
    this.#reduced.addEventListener('change', () => this.#breathe());
    this.#watchPixelRatio();
    this.#breathe();
  }

  /**
   * Starts or stops the idle draws to match the page: alive only in Space
   * mode, in a visible tab of a focused window, for a user who has not asked
   * for reduced motion. Called whenever one of those changes.
   */
  #breathe() {
    const alive = currentTheme() === 'space' && !document.hidden && this.#focused && !this.#reduced.matches;
    if (alive === (this.#timer !== undefined)) return;
    // The first draw comes a beat later, never from within this call: the canvas that says whether it is busy may
    // still be under construction.
    if (alive) { this.#since = undefined; this.#timer = window.setTimeout(() => this.#beat(), 1000 / ambient.rate); return; }
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#meteor = undefined;
  }

  /** One idle draw, and the timer of the next: sooner while a shooting star is in flight. */
  #beat() {
    this.#timer = window.setTimeout(() => this.#beat(), 1000 / (this.#meteor ? ambient.meteorRate : ambient.rate));
    const now = performance.now() / 1000;
    const elapsed = this.#since === undefined ? 0 : now - this.#since;
    this.#since = now;
    // Busy, the clock stands still with the stars, so they go on from where they were.
    if (this.#busy() || !this.#last) return;
    this.#seconds += elapsed;
    if (this.#meteor && this.#seconds - this.#meteor.start > ambient.meteorTime) this.#meteor = undefined;
    if (!this.#meteor && this.#seconds >= this.#nextMeteor) {
      const [least, most] = ambient.meteorEvery;
      this.#nextMeteor = this.#seconds + least + (most - least) * this.#chance();
      // From somewhere in the upper two thirds, heading down and to one side.
      this.#meteor = { start: this.#seconds, x: 0.15 + 0.7 * this.#chance(), y: 0.05 + 0.5 * this.#chance(), angle: Math.PI * (0.15 + 0.2 * this.#chance()) * (this.#chance() < 0.5 ? 1 : -1) + Math.PI / 2 };
    }
    this.#schedule();
  }

  /** Draws on the next frame, once however many times it is asked within one. */
  #schedule() {
    this.#pending ??= requestAnimationFrame(() => {
      this.#pending = undefined;
      this.#draw();
    });
  }

  /**
   * Draws the sky for the view `transform` on a canvas of `size` CSS pixels, on the next frame: however many times
   * the view changes within a frame, the sky is drawn once, for the last of them.
   */
  view(transform: Transform, size: { width: number; height: number }) {
    this.#last = { transform: { ...transform }, size: { ...size } };
    if (currentTheme() !== 'space') return;
    this.#schedule();
  }

  // Redraws on a move to another screen or a browser zoom. The query matches
  // only the current ratio, so it fires once per change and is replaced.
  #watchPixelRatio() {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => {
      this.#watchPixelRatio();
      this.#draw();
    }, { once: true });
  }

  #draw() {
    if (currentTheme() !== 'space' || !this.#last) return;
    const { transform, size } = this.#last;
    const ratio = devicePixelRatio || 1;
    const width = Math.max(1, Math.round(size.width * ratio)), height = Math.max(1, Math.round(size.height * ratio));
    const canvas = this.element;
    // Setting the size clears the canvas, so it is set only when it changes.
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The sky needs a 2D canvas context');
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const colours = this.#colours ??= this.#readColours();
    const halos = this.#halos ??= { plain: halo(colours.plain), warm: halo(colours.warm), cool: halo(colours.cool) };
    const seconds = this.#seconds;
    this.#stars.forEach((stars, index) => {
      const place = placeLayer(layers[index]!, transform, size);
      for (const star of stars) {
        context.fillStyle = colours[star.tint];
        context.globalAlpha = star.alpha * twinkleAt(star, seconds);
        // A star's light reaches past its centre, so one just off the left or top edge is drawn too.
        const reach = star.radius >= haloFrom ? star.radius * haloReach : star.radius;
        const left = modulo(star.x * place.scale + place.x + reach, place.period) - reach;
        const top = modulo(star.y * place.scale + place.y + reach, place.period) - reach;
        for (let x = left; x < size.width + reach; x += place.period) {
          for (let y = top; y < size.height + reach; y += place.period) {
            if (star.radius >= haloFrom) context.drawImage(halos[star.tint], x - reach, y - reach, reach * 2, reach * 2);
            context.beginPath();
            context.arc(x, y, star.radius, 0, 2 * Math.PI);
            context.fill();
          }
        }
      }
    });
    if (this.#meteor) this.#streak(context, size, (seconds - this.#meteor.start) / ambient.meteorTime, colours.plain);
    context.globalAlpha = 1;
    draws++;
  }

  /** The shooting star `progress` (0 to 1) of the way along its path: a short line, bright at its head, that fades in and out. */
  #streak(context: CanvasRenderingContext2D, size: Size, progress: number, colour: string) {
    const meteor = this.#meteor;
    if (!meteor || progress < 0 || progress > 1) return;
    const reach = Math.hypot(size.width, size.height) / 4, tail = reach / 3;
    const along = (distance: number) => ({
      x: meteor.x * size.width + Math.cos(meteor.angle) * distance,
      y: meteor.y * size.height + Math.sin(meteor.angle) * distance,
    });
    const head = along(reach * progress), end = along(Math.max(0, reach * progress - tail));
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
