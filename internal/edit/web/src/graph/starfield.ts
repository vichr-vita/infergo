// The sky behind the graph in Space mode. The canvas inserts `element` and
// then `veil` (an unseen sheet that keeps motion over the sky cheap: see
// graph/space.css) as the viewport's first children and calls `view` whenever the pan, the zoom, or the
// canvas size changes. Besides that, the sky redraws only when the mode
// changes to Space or the device pixel ratio changes: no animation loop, no
// timers. In Light mode the element is hidden (graph/space.css) and `view`
// returns at once.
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

/** A star in its layer's tile: `x` and `y` in 0..tile, a radius in CSS pixels, and an opacity. */
export type Star = { x: number; y: number; radius: number; alpha: number; tint: Tint };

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
  return layers.map(layer => Array.from({ length: layer.count }, (): Star => {
    const tint = next();
    return {
      x: next() * layer.tile, y: next() * layer.tile, radius: skewed(layer.radius), alpha: skewed(layer.alpha),
      tint: tint < 0.07 ? 'warm' : tint < 0.14 ? 'cool' : 'plain',
    };
  }));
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
    /** Read-only for tests: how many times the sky has been drawn since the page loaded. */
    infergoSky?: { draws(): number };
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

  constructor() {
    this.element.className = 'graph-sky';
    this.element.setAttribute('aria-hidden', 'true');
    this.veil.className = 'graph-veil';
    this.veil.setAttribute('aria-hidden', 'true');
    window.infergoSky = { draws: () => draws };
    document.addEventListener('infergo:theme', () => {
      this.#colours = this.#halos = undefined;
      this.#draw();
    });
    this.#watchPixelRatio();
  }

  /**
   * Draws the sky for the view `transform` on a canvas of `size` CSS pixels, on the next frame: however many times
   * the view changes within a frame, the sky is drawn once, for the last of them.
   */
  view(transform: Transform, size: { width: number; height: number }) {
    this.#last = { transform: { ...transform }, size: { ...size } };
    if (currentTheme() !== 'space') return;
    this.#pending ??= requestAnimationFrame(() => {
      this.#pending = undefined;
      this.#draw();
    });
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
    this.#stars.forEach((stars, index) => {
      const place = placeLayer(layers[index]!, transform, size);
      for (const star of stars) {
        context.fillStyle = colours[star.tint];
        context.globalAlpha = star.alpha;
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
    context.globalAlpha = 1;
    draws++;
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
