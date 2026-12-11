// The dust under the nodes in Space mode. Every node floats on a small cloud
// of lit haze that spreads past its edges onto the sky, with a few motes of
// light in it that wander and twinkle, slowly: in Space mode the canvas may
// spend a little for that, and Light mode draws none of it. A node under the
// pointer, in keyboard focus, or in hand lights its cloud up, and a selected
// node more (`glowLight`). Settings (effects.ts) can turn the dust off, and
// then none of it is drawn or placed.
//
// The canvas (index.ts) inserts `element` between the sky and the veil, so the
// dust lies under the wires and the nodes, calls `view` whenever the view
// changes, and `changed` whenever a node moves, resizes, or changes how lit it
// is. A cloud follows where the stage says its node is drawn now, through a
// drag and every spring, in the same frame (`changed` updates in a microtask,
// before the frame is painted). In Space mode the nodes float (float.ts), and
// their dust floats with them: the haze and the motes are drawn where the float
// has their node on each beat of the sky. A haze is soft all the way out, so a
// beat behind its node's glide shows nothing, and an animation of its own would
// double what the float costs the compositor.
//
// How it is drawn, and why. The haze of each node is a small canvas painted
// once from the node's seed (`cloudOf`), again only when the node changes size
// or the mode changes, and moved and faded as a compositor layer of its own,
// which paints nothing. It does not move by itself. The motes of every node
// share one canvas over the view, like the sky's: they are what moves at rest,
// and a sway draws only the small boxes they leave and enter, so the browser
// puts only those together again.
//
// At rest the motes move on the sky's beat (`beat`, from starfield.ts), in the
// frame that draws the stars, so they cost no frame of their own: a frame at
// rest costs about as much as what it draws. They move so slowly that a
// smoother rate shows nothing more, and they stand still whenever the sky
// does. Two earlier versions moved more and cost far more at rest: every puff
// drawn over the whole view eight times a second (a fifth of a core with a
// GPU, half of one without), and every cloud's haze and motes swayed as
// layers of their own (a sixth of a core with a GPU, a quarter without).
// While the cards float smoothly (float.ts) the compositor draws every frame,
// and every haze is a layer in each: then the dust costs about 9 points of a
// core with a GPU, and about 3 without the float.

import { effects } from '../effects';
import type { Point } from '../protocol';
import { currentTheme } from '../theme';
import type { Rect } from './layout';
import { round } from './paint';
import { hash, random } from './starfield';
import type { Transform } from './view';

type Size = { width: number; height: number };

/** How a cloud is drawn. Lengths are canvas units unless they say otherwise; times are seconds. */
export const dustLook = {
  /** How far past a node's edges its haze reaches. */
  reach: 22,
  /** One puff of haze per this much of a node's width, and two more. */
  puffEvery: 56,
  /** One mote per this much of a node's outline. */
  moteEvery: 72,
  /** Motes show from this zoom up; further out they would crowd into noise. */
  moteZoom: 0.5,
  /** Canvas pixels per canvas unit of the haze, which has no detail to keep. */
  hazeResolution: 0.5,
  /** How fast a cloud follows its node's light: the time constant of the ease, in seconds. */
  ease: 0.08,
};

/**
 * How lit a node's cloud is: gone with a node all but hidden (isolated out of a lineage), dimmed (by a drag, Find,
 * a lineage, or a file scope), at rest, pointed at or focused or held, selected.
 */
export type Glow = 'out' | 'dim' | 'rest' | 'hover' | 'selected';

/** The share of its light a cloud shows at each glow. A brighter cloud also spreads a little further (`spreadOf`). */
export const glowLight: Record<Glow, number> = { out: 0, dim: 0.3, rest: 1, hover: 1.9, selected: 2.8 };

/** How much larger a cloud is drawn at `light`: 6% more for each whole share of light above rest. */
export const spreadOf = (light: number) => 1 + 0.06 * Math.max(0, light - 1);

/** One soft blob of haze, centred at (x, y) from its node's top-left. */
export type Puff = { x: number; y: number; radius: number; alpha: number; warm: boolean };

/**
 * One mote of light just outside its node's edge, at (x, y) from the node's
 * top-left. It wanders up to `drift` units on a slow loop, once every
 * `period` seconds, and twinkles once every `twinkle`. Its radius is in
 * screen pixels: a mote is a point of light, the same size at any zoom.
 */
export type Mote = { x: number; y: number; radius: number; alpha: number; cool: boolean; drift: number; period: number; twinkle: number; phase: number };

/** A node's cloud: its puffs, the box that holds them from the node's top-left, and its motes. */
export type Cloud = { puffs: Puff[]; box: { x: number; y: number; width: number; height: number }; motes: Mote[] };

/**
 * The cloud of node `key` with a box of `size`: the same for the same key and
 * size. Its puffs lie along the node, a little uneven, and reach about
 * `dustLook.reach` past each edge; its motes lie outside the node's box,
 * within that reach, most of them near the edge.
 */
export function cloudOf(key: string, size: Size): Cloud {
  const next = random(hash(key));
  const between = (low: number, high: number) => low + (high - low) * next();
  const { width, height } = size;
  const { reach } = dustLook;
  const count = 2 + Math.ceil(width / dustLook.puffEvery);
  const puffs = Array.from({ length: count }, (_, index): Puff => ({
    // From a little before the left edge to a little past the right, each shifted up to a third of its share.
    x: -0.06 * width + 1.12 * width * (index + 0.5 + between(-0.33, 0.33)) / count,
    y: height / 2 + between(-0.3, 0.3) * height,
    radius: (height / 2 + reach) * between(0.8, 1.1),
    alpha: between(0.18, 0.36),
    warm: next() < 0.22,
  }));
  const left = Math.floor(Math.min(...puffs.map(puff => puff.x - puff.radius))), top = Math.floor(Math.min(...puffs.map(puff => puff.y - puff.radius)));
  const box = {
    x: left, y: top,
    width: Math.ceil(Math.max(...puffs.map(puff => puff.x + puff.radius))) - left,
    height: Math.ceil(Math.max(...puffs.map(puff => puff.y + puff.radius))) - top,
  };
  const outline = 2 * (width + height);
  const motes = Array.from({ length: Math.max(3, Math.round(outline / dustLook.moteEvery)) }, (): Mote => {
    // A point on the node's outline, then out from it along that edge's normal: squaring keeps most motes near it.
    let along = next() * outline;
    const out = 3 + (reach - 8) * next() ** 2;
    let x: number, y: number;
    if (along < width) { x = along; y = -out; }
    else if ((along -= width) < height) { x = width + out; y = along; }
    else if ((along -= height) < width) { x = width - along; y = height + out; }
    else { along -= width; x = -out; y = height - along; }
    return {
      x, y, radius: between(0.5, 1.1), alpha: between(0.4, 0.95), cool: next() < 0.7,
      drift: between(2, 4), period: between(16, 30), twinkle: between(4, 8), phase: between(0, turn),
    };
  });
  return { puffs, box, motes };
}

const turn = 2 * Math.PI;

/** Where mote `mote` is at `seconds`, from its node's top-left, and the share of its light it shows. */
export function moteAt(mote: Mote, seconds: number): { x: number; y: number; alpha: number } {
  const angle = turn * seconds / mote.period + mote.phase;
  const shine = 0.5 + 0.5 * Math.sin(turn * seconds / mote.twinkle + mote.phase * 1.7);
  return {
    // Unequal periods along and across: a loop that never quite repeats its circle.
    x: mote.x + mote.drift * Math.cos(angle),
    y: mote.y + mote.drift * Math.sin(angle * 1.37),
    alpha: mote.alpha * (0.2 + 0.8 * shine * shine),
  };
}

/** What Dust needs from the canvas: every node drawn now, its box as drawn in canvas units, how lit it is, and how far it floats from that box (float.ts). */
export interface DustStage {
  nodes(): Iterable<{ key: string; rect: Rect; glow: Glow; float?: Point }>;
}

/** A soft round sprite of `colour`, drawn once and stamped for every puff or mote. */
function sprite(colour: string, stops: readonly (readonly [number, number])[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The dust needs a 2D canvas context');
  // The falloff in white first, then tinted: the token may carry an alpha of its own, which scales the whole sprite.
  const light = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [offset, alpha] of stops) light.addColorStop(offset, `rgb(255 255 255 / ${alpha})`);
  context.fillStyle = light;
  context.fillRect(0, 0, 64, 64);
  context.globalCompositeOperation = 'source-in';
  context.fillStyle = colour;
  context.fillRect(0, 0, 64, 64);
  return canvas;
}

/** A puff falls off like a Gaussian, so overlapping puffs never show an edge. */
const hazeStops = [[0, 1], [0.25, 0.78], [0.5, 0.36], [0.75, 0.1], [1, 0]] as const;
/** A mote is a bright core in a small halo. */
const moteStops = [[0, 1], [0.25, 0.85], [0.45, 0.22], [1, 0]] as const;

type Sprites = { cool: HTMLCanvasElement; warm: HTMLCanvasElement; mote: HTMLCanvasElement; coolMote: HTMLCanvasElement };

/**
 * A haze is painted at full light, the selected node's, and shown at the
 * share of it a node's light asks for: an opacity can only take light away.
 */
const fullLight = glowLight.selected;

/** A mote's halo reaches this many times its radius. */
const moteReach = 4;

type Box = { x: number; y: number; width: number; height: number };

/** One node's cloud on the page: its haze canvas and what it was painted and placed for, and how lit it is now. */
type Drawn = { haze: HTMLCanvasElement; cloud: Cloud; width: number; height: number; light: number; transform: string; opacity: string; rect?: Rect; float?: Point; shine?: number };

export class Dust {
  readonly element = document.createElement('div');
  readonly #hazes = document.createElement('div');
  readonly #motes = document.createElement('canvas');
  readonly #stage: DustStage;
  readonly #reduced = matchMedia('(prefers-reduced-motion: reduce)');
  #transform: Transform = { x: 0, y: 0, k: 1 };
  #size: Size = { width: 0, height: 0 };
  readonly #drawn = new Map<string, Drawn>();
  /** The nodes the motes were last drawn for: where each is drawn and how lit it is. */
  #shown: { rect: Rect; drawn: Drawn }[] = [];
  /** True when a node or the view moved since the motes were drawn. A change of light alone leaves them as they are. */
  #stale = true;
  /** The boxes, in CSS pixels, the motes were last drawn in: the next draw clears only these. */
  #boxes: Box[] = [];
  #sprites: Sprites | undefined;
  /** Seconds of the dust's life: the clock the motes keep, which moves only on a beat. */
  #seconds = 0;
  #lastBeat: number | undefined;
  /** When the clouds were last updated, for the ease of their light. */
  #updated: number | undefined;
  #frame: number | undefined;
  #queued = false;

  constructor(stage: DustStage) {
    this.#stage = stage;
    this.element.className = 'graph-dust';
    this.element.setAttribute('aria-hidden', 'true');
    this.#hazes.className = 'dust-hazes';
    this.#motes.className = 'dust-motes';
    this.element.append(this.#hazes, this.#motes);
    document.addEventListener('infergo:theme', () => {
      // The colours are tokens: every haze is painted again in the new mode's.
      this.#sprites = undefined;
      for (const drawn of this.#drawn.values()) drawn.width = drawn.height = -1;
      this.changed();
    });
    this.element.hidden = !effects().dust;
    document.addEventListener('infergo:effects', () => {
      if (this.element.hidden === !effects().dust) return;
      // Hidden, the hazes are no layers for the compositor to draw; shown again, they and the motes catch up with their nodes.
      this.element.hidden = !effects().dust;
      this.#stale = true;
      this.changed();
    });
  }

  /** Whether the dust is drawn: in Space mode, unless Settings turned it off. */
  #on(): boolean { return currentTheme() === 'space' && effects().dust; }

  /** The view changed to `transform` on a canvas of `size` CSS pixels: the hazes pan and zoom with the graph, and the motes are drawn again. */
  view(transform: Transform, size: Size) {
    this.#transform = { ...transform };
    this.#size = { ...size };
    const { x, y, k } = transform;
    this.#hazes.style.transform = `translate(${round(x)}px, ${round(y)}px) scale(${round(k * 1000) / 1000})`;
    this.#stale = true;
    this.changed();
  }

  /** A node moved, resized, appeared, went away, or changed its glow: the clouds follow before the frame paints. */
  changed() {
    if (this.#queued) return;
    this.#queued = true;
    queueMicrotask(() => { this.#queued = false; this.#update(); });
  }

  /**
   * One beat of the sky (Starfield's `onBeat`): the motes move on and are
   * drawn in the frame that draws the stars. The clock keeps the time since
   * the last beat, half a second at most, so the motes go on from where they
   * were after the sky has stood still.
   */
  beat() {
    const now = performance.now();
    this.#seconds += this.#lastBeat === undefined ? 0 : Math.min(0.5, (now - this.#lastBeat) / 1000);
    this.#lastBeat = now;
    if (!this.#on() || this.#frame !== undefined) return;
    this.#frame = requestAnimationFrame(() => { this.#frame = undefined; this.#drawMotes(); });
  }

  /**
   * Puts every node's haze where the node is drawn now, at its light, and
   * draws the motes: a new haze is made, one whose node changed size is
   * painted again, and one whose node went away is removed. While a light is
   * still easing it runs again on the next frame. In Light mode, or with the
   * dust turned off, it does nothing; the dust is hidden then (by space.css
   * in Light mode, by its `hidden` attribute when off).
   */
  #update() {
    // A beat's draw of the motes, or a step of an ease, that was due on the next frame is done here instead.
    if (this.#frame !== undefined) { cancelAnimationFrame(this.#frame); this.#frame = undefined; this.#stale = true; }
    if (!this.#on()) return;
    const now = performance.now();
    const elapsed = this.#updated === undefined ? Infinity : (now - this.#updated) / 1000;
    this.#updated = now;
    // The ease of a light is the one motion the pointer starts, and reduced motion skips it.
    const follow = this.#reduced.matches ? 1 : 1 - Math.exp(-elapsed / dustLook.ease);
    const shown: { rect: Rect; drawn: Drawn }[] = [];
    const seen = new Set<string>();
    let easing = false;
    for (const { key, rect, glow, float } of this.#stage.nodes()) {
      seen.add(key);
      const drawn = this.#cloud(key, rect);
      if (!drawn.rect || drawn.rect.x !== rect.x || drawn.rect.y !== rect.y || drawn.rect.width !== rect.width || drawn.rect.height !== rect.height) this.#stale = true;
      if (drawn.float?.x !== float?.x || drawn.float?.y !== float?.y) this.#stale = true;
      drawn.rect = rect;
      drawn.float = float;
      // Dimmed or gone, the motes fade too: the one change of light they show.
      const shine = Math.min(1, glowLight[glow]);
      if (drawn.shine !== shine) this.#stale = true;
      drawn.shine = shine;
      const target = glowLight[glow];
      drawn.light = Math.abs(target - drawn.light) < 0.01 ? target : drawn.light + (target - drawn.light) * follow;
      if (drawn.light !== target) easing = true;
      const { box } = drawn.cloud;
      const transform = `translate(${round(rect.x + (float?.x ?? 0) + box.x)}px, ${round(rect.y + (float?.y ?? 0) + box.y)}px) scale(${round(spreadOf(drawn.light))})`;
      const opacity = String(round(drawn.light / fullLight));
      if (drawn.transform !== transform) drawn.haze.style.transform = drawn.transform = transform;
      if (drawn.opacity !== opacity) drawn.haze.style.opacity = drawn.opacity = opacity;
      shown.push({ rect, drawn });
    }
    for (const [key, drawn] of this.#drawn) {
      if (seen.has(key)) continue;
      drawn.haze.remove();
      this.#drawn.delete(key);
      this.#stale = true;
    }
    this.#shown = shown;
    if (this.#stale) this.#drawMotes();
    if (easing) this.#frame = requestAnimationFrame(() => { this.#frame = undefined; this.#update(); });
  }

  /**
   * Draws every mote where it is now, for the nodes of the last update, after
   * wiping the boxes the last draw left: nothing else on the canvas changes.
   * Every draw puts the window together again, which is what a draw costs, so
   * the motes keep their light whatever their node's glow, except dimmed or gone: a
   * node lit up draws nothing here.
   */
  #drawMotes() {
    this.#stale = false;
    const canvas = this.#motes;
    const ratio = devicePixelRatio || 1;
    const width = Math.max(1, Math.round(this.#size.width * ratio)), height = Math.max(1, Math.round(this.#size.height * ratio));
    // Setting the size clears the canvas.
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; this.#boxes = []; }
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The dust needs a 2D canvas context');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    for (const box of this.#boxes) context.clearRect(box.x, box.y, box.width, box.height);
    const boxes: Box[] = [];
    this.#boxes = boxes;
    const { x: panX, y: panY, k } = this.#transform;
    if (k < dustLook.moteZoom) return;
    const sprites = this.#sprites ??= this.#makeSprites();
    const seconds = this.#seconds;
    const size = this.#size;
    for (const { rect, drawn } of this.#shown) {
      const shine = drawn.shine ?? 1;
      if (shine === 0) continue;
      const float = drawn.float ?? { x: 0, y: 0 };
      for (const mote of drawn.cloud.motes) {
        const at = moteAt(mote, seconds);
        const x = (rect.x + float.x + at.x) * k + panX, y = (rect.y + float.y + at.y) * k + panY;
        const reach = mote.radius * moteReach;
        if (x + reach < 0 || y + reach < 0 || x - reach > size.width || y - reach > size.height) continue;
        context.globalAlpha = at.alpha * shine;
        context.drawImage(mote.cool ? sprites.coolMote : sprites.mote, x - reach, y - reach, reach * 2, reach * 2);
        // On whole pixels, a pixel wider: what the next draw wipes holds every edge this one blended.
        const left = Math.floor(x - reach) - 1, top = Math.floor(y - reach) - 1;
        boxes.push({ x: left, y: top, width: Math.ceil(x + reach) + 1 - left, height: Math.ceil(y + reach) + 1 - top });
      }
    }
  }

  /** The cloud of node `key`, made on its first call and its haze painted again whenever the node's size changes. */
  #cloud(key: string, rect: Rect): Drawn {
    let drawn = this.#drawn.get(key);
    if (!drawn) {
      const haze = document.createElement('canvas');
      drawn = { haze, cloud: cloudOf(key, rect), width: -1, height: -1, light: glowLight.rest, transform: '', opacity: '' };
      this.#hazes.append(haze);
      this.#drawn.set(key, drawn);
    }
    if (Math.abs(drawn.width - rect.width) >= 0.5 || Math.abs(drawn.height - rect.height) >= 0.5) {
      drawn.width = rect.width;
      drawn.height = rect.height;
      drawn.cloud = cloudOf(key, rect);
      this.#paint(drawn);
    }
    return drawn;
  }

  /** Paints a haze at full light, sized in canvas units and spreading about the middle of its node. */
  #paint({ haze, cloud, width, height }: Drawn) {
    const sprites = this.#sprites ??= this.#makeSprites();
    const { box } = cloud;
    const resolution = dustLook.hazeResolution;
    haze.width = Math.max(1, Math.ceil(box.width * resolution));
    haze.height = Math.max(1, Math.ceil(box.height * resolution));
    haze.style.width = `${box.width}px`;
    haze.style.height = `${box.height}px`;
    haze.style.transformOrigin = `${round(width / 2 - box.x)}px ${round(height / 2 - box.y)}px`;
    const context = haze.getContext('2d');
    if (!context) throw new Error('The dust needs a 2D canvas context');
    context.setTransform(resolution, 0, 0, resolution, -box.x * resolution, -box.y * resolution);
    // Light adds up where puffs overlap, as it would.
    context.globalCompositeOperation = 'lighter';
    for (const puff of cloud.puffs) {
      context.globalAlpha = Math.min(1, puff.alpha * fullLight);
      context.drawImage(puff.warm ? sprites.warm : sprites.cool, puff.x - puff.radius, puff.y - puff.radius, puff.radius * 2, puff.radius * 2);
    }
  }

  // The dust's colours are tokens (ui/tokens.css), read again after each change of mode.
  #makeSprites(): Sprites {
    const style = getComputedStyle(document.documentElement);
    const read = (token: string) => {
      const value = style.getPropertyValue(token).trim();
      if (!value) throw new Error(`The dust needs the ${token} token`);
      return value;
    };
    return {
      cool: sprite(read('--dust-cool'), hazeStops),
      warm: sprite(read('--dust-warm'), hazeStops),
      mote: sprite(read('--star'), moteStops),
      coolMote: sprite(read('--star-cool'), moteStops),
    };
  }
}
