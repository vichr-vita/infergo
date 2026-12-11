// The float of the nodes in Space mode. Every node card drifts a few units
// around its anchor and back, slowly, as if nothing held it up: each on a
// loop of its own, seeded from its key, so the graph never moves in step. The
// saved positions never change, and nothing floats in Light mode or under
// prefers-reduced-motion. A card the author holds (pressed, dragged, selected,
// renamed, or the end of a wire in hand) eases back to its anchor and floats
// again when it is let go. Settings (effects.ts) can make the cards float on
// the sky's beat instead, which costs far less, or not at all.
//
// The canvas (index.ts) calls `sync` with every card, the body it floats with
// (a rule and the results docked under it float as one, `seed`), and the cards
// held still, whenever those may have changed, and `pulse` on every beat of
// the sky. It asks `offset` how far a card floats when it bends a wire or
// places the card's dust (dust.ts).
//
// How it moves, and why. A card's float is a function of its seed and the time
// (`driftAt`), and so is every ease to and from its anchor (`#offsetAt`). The
// cards follow it on the compositor: each gets a Web Animation of the CSS
// `translate` property sampled from that function, a loop for a card that
// floats and a short sweep for one that eases. That moves compositor layers
// only (every node is one in Space mode, space.css): no style, layout, or
// paint on the main thread, which `transform` keyframes on top of the node's
// own transform would cost (Chromium runs those on the main thread). The wires
// are SVG paths, and bending all of them every frame is what a frame of motion
// costs, so they follow on the sky's beat instead (`pulse`, three times a
// second): each beat bends every wire to where its cards float half a beat
// later, which keeps a wire's end within about half a unit of its card. The
// dust follows on the same beat. While a card eases, the wires at it are bent
// on every frame until it is done.
//
// Two clocks keep that time. The float stands still, eases and all, whenever
// the sky does for the page (hidden tab, unfocused window): `#time` stops. The
// loops alone also stand still while the canvas moves nodes (a drag, the
// springs, a glide: `pause`), as the sky does, so a frame of motion pays for
// no running animation, and nothing jumps: `#loopTime` stops, and goes on
// from there once a beat finds the canvas at rest (`FloatStage.busy`). A card
// taken in hand still eases onto its anchor meanwhile.
//
// What it costs. The page does no work between beats, but the compositor
// draws every frame while anything animates, and with every node a layer that
// is most of the float's price: at rest in Space, headless Chromium on a GPU
// with the bonus ruleset used about 4 % of a core without the float and about
// 26 % with it, of which about 5 points are the beat's wires and dust. One
// floating card costs the same as all of them, and stepping the loops at a
// lower rate did not help.
//
// Stepped, the cheap float. The cards follow the same `driftAt`, but no loop
// runs: on each beat that bends the wires, every card is put where it floats
// then, as a plain `translate` (`#place`), so the compositor draws a frame
// only on the beat, which the wires and the dust take anyway. The wires are
// bent to exactly where their cards are put, not half a beat ahead. A card
// moves at most about a unit on a beat, which at the zooms the cards are read
// at is a pixel or two. Measured the same way, with the wave off, it costs
// about half what the smooth float does: some 16 points of a core over no
// float, about 6 of them for moving the cards and the rest for bending the
// wires to them. A short glide from one place to the next, an animation on
// every card each beat, cost more than the smooth float, so the cards jump.
import { effects } from '../effects';
import type { Point } from '../protocol';
import { currentTheme } from '../theme';
import { round } from './paint';
import { ambient, hash, random } from './starfield';

/** How cards float. Lengths are canvas units; times are seconds. */
export const floatLook = {
  /** How far a card wanders from its anchor along each axis, at most: its own reach lies between these. */
  reach: [2.4, 3.4] as readonly [number, number],
  /** How long a card takes to trace its loop once: its own period lies between these. */
  period: [20, 30] as readonly [number, number],
  /** How long a card takes to come to rest on its anchor, or to float again. */
  ease: 0.5,
  /** Points sampled along a loop and along an ease: the compositor draws straight between them. */
  loopSamples: 72,
  easeSamples: 12,
};

/**
 * One card's float: it traces a figure of two loops across and three along
 * the vertical in `period` seconds, `reach.x` and `reach.y` units out, from its
 * own phases.
 */
export type Drift = { period: number; reach: Point; phase: Point };

const turn = 2 * Math.PI;
const origin: Point = { x: 0, y: 0 };

/** The float of the cards seeded `seed`: the same on every load. */
export function driftOf(seed: string): Drift {
  // A sequence of its own: the seed's dust (dust.ts) starts from the plain hash.
  const next = random(hash(seed) ^ 0x6f1a7e);
  const between = ([low, high]: readonly [number, number]) => low + (high - low) * next();
  return {
    period: between(floatLook.period),
    reach: { x: between(floatLook.reach), y: between(floatLook.reach) },
    phase: { x: turn * next(), y: turn * next() },
  };
}

/** How far a card floats from its anchor at `seconds`. */
export function driftAt(drift: Drift, seconds: number): Point {
  const angle = turn * seconds / drift.period;
  // Two beats across to three down: a loop that crosses itself and comes back to the anchor's neighbourhood often.
  return { x: drift.reach.x * Math.sin(2 * angle + drift.phase.x), y: drift.reach.y * Math.sin(3 * angle + drift.phase.y) };
}

/** What Float needs from the canvas: to draw what hangs on the cards it moved, and whether it is moving nodes. */
export interface FloatStage {
  /** Cards `keys`, or every card, float somewhere new: the wires at them bend there, and their dust follows. */
  floated(keys?: ReadonlySet<string>): void;
  /** Whether the canvas is moving nodes or the author is dragging one: the loops stand still meanwhile. */
  busy(): boolean;
}

/** A card: the element it is drawn in and the animation that floats it now, or where a stepped float put it. */
type Card = {
  element: HTMLElement;
  animation?: Animation;
  placed?: Point;
  seed: string;
  drift: Drift;
  loop: Keyframe[];
  still: boolean;
  /** A change under way: from `from`, where the card was drawn at `start` (`#time`), to where it now belongs. */
  ease?: { from: Point; start: number };
};

const keyframe = (at: Point): Keyframe => ({ translate: `${round(at.x)}px ${round(at.y)}px` });

/** The keyframes of one loop of `drift`, from its start. */
const loopOf = (drift: Drift): Keyframe[] => Array.from({ length: floatLook.loopSamples + 1 }, (_, index) => keyframe(driftAt(drift, drift.period * index / floatLook.loopSamples)));

export class Float {
  readonly #stage: FloatStage;
  readonly #reduced = matchMedia('(prefers-reduced-motion: reduce)');
  readonly #cards = new Map<string, Card>();
  /** Whether cards float at all: in Space mode, for a user who has not asked for reduced motion, unless Settings turned it off. */
  #on: boolean;
  /** Whether they float on the sky's beat rather than on the compositor (Settings). */
  #stepped = effects().float === 'stepped';
  /** `#time` stands still from `#stoppedAt` (performance.now, in seconds) while the sky does; `#lost` is how long it stood before. */
  #stoppedAt: number | undefined = performance.now() / 1000;
  #lost = 0;
  /** `#loopTime` also stands still from `#frozenAt` (in `#time`) while the canvas moves nodes; `#frozenFor` is how long it stood before. */
  #frozenAt: number | undefined;
  #frozenFor = 0;
  /** When the wires last followed on a beat. */
  #lastPulse = -Infinity;
  /** The pending frame of the eases. */
  #frame: number | undefined;

  constructor(stage: FloatStage) {
    this.#stage = stage;
    this.#on = this.#lively();
    document.addEventListener('infergo:theme', () => this.#switch());
    document.addEventListener('infergo:effects', () => this.#switch());
    this.#reduced.addEventListener('change', () => this.#switch());
  }

  /** The test hook `window.infergoCanvas.float()`: whether cards float and how, whether the float stands still, and how far each card floats now. */
  snapshot(): { on: boolean; stepped: boolean; still: boolean; offsets: Record<string, Point> } {
    const offsets: Record<string, Point> = {};
    for (const key of this.#cards.keys()) { const at = this.offset(key); if (at) offsets[key] = at; }
    return { on: this.#on, stepped: this.#stepped, still: this.#stoppedAt !== undefined || this.#frozenAt !== undefined, offsets };
  }

  #lively(): boolean { return currentTheme() === 'space' && !this.#reduced.matches && effects().float !== 'off'; }

  /** Seconds of the float's life, which the eases keep: it stands still while the sky does. */
  #time(): number { return (this.#stoppedAt ?? performance.now() / 1000) - this.#lost; }

  /** The seconds the loops keep at `time`: they stand still also while the canvas moves nodes. */
  #loopTime(time: number): number { return Math.min(time, this.#frozenAt ?? Infinity) - this.#frozenFor; }

  /**
   * How far card `key` is drawn from its anchor for its wires and dust: where
   * it floats half a beat from now, so the beat's wire is as near its card
   * before the card gets there as after; exactly where it is while it eases or
   * the float stands still, and where the last beat put it when stepped.
   * Undefined on its anchor.
   */
  offset(key: string): Point | undefined {
    const card = this.#cards.get(key);
    if (!this.#on || !card || (card.still && !card.ease)) return undefined;
    const time = this.#time();
    if (card.placed && !(card.ease && time < card.ease.start + floatLook.ease)) return card.placed;
    const exact = this.#stoppedAt !== undefined || this.#frozenAt !== undefined || (card.ease && time < card.ease.start + floatLook.ease);
    return this.#offsetAt(card, exact ? time : time + 1 / (2 * ambient.rate));
  }

  /** Where `card` is drawn at `time`, from its anchor: on its loop, or at rest, or easing from where it was to there. */
  #offsetAt(card: Card, time: number): Point {
    const target = card.still ? origin : driftAt(card.drift, this.#loopTime(time));
    if (!card.ease) return target;
    const progress = Math.min(1, Math.max(0, (time - card.ease.start) / floatLook.ease));
    const share = progress * progress * (3 - 2 * progress);
    const { from } = card.ease;
    return { x: from.x + (target.x - from.x) * share, y: from.y + (target.y - from.y) * share };
  }

  /**
   * The cards drawn now, each with the element it is drawn in and the seed it
   * floats by, and the keys of the cards held still: every card that shares a
   * seed with one of those holds still too. A new card eases off its anchor,
   * and one whose seed or stillness changed eases from where it is drawn now;
   * a card that is gone stops.
   */
  sync(cards: Iterable<{ key: string; seed: string; element: HTMLElement }>, still: ReadonlySet<string>) {
    const list = [...cards];
    const stillSeeds = new Set(list.filter(card => still.has(card.key)).map(card => card.seed));
    const time = this.#time();
    const seen = new Set<string>();
    let easing = false;
    for (const { key, seed, element } of list) {
      seen.add(key);
      const isStill = stillSeeds.has(seed);
      let card = this.#cards.get(key);
      if (!card) {
        const drift = driftOf(seed);
        card = { element, seed, drift, loop: loopOf(drift), still: isStill, ease: { from: origin, start: time } };
        this.#cards.set(key, card);
        this.#animate(card);
        easing = true;
        continue;
      }
      const changed = card.seed !== seed || card.still !== isStill;
      if (changed) {
        card.ease = { from: this.#offsetAt(card, time), start: time };
        if (card.seed !== seed) { card.seed = seed; card.drift = driftOf(seed); card.loop = loopOf(card.drift); }
        card.still = isStill;
        easing = true;
      }
      // The node's element is kept across renders; one that replaced another takes over from it.
      if (card.element !== element) { card.animation?.cancel(); card.animation = undefined; card.element = element; }
      if (changed || (!card.animation && (card.ease || !card.still))) this.#animate(card);
    }
    for (const [key, card] of this.#cards) {
      if (seen.has(key)) continue;
      card.animation?.cancel();
      this.#cards.delete(key);
    }
    if (easing) this.#wake();
  }

  /**
   * The canvas is moving nodes (a frame of a drag, the springs, or a glide):
   * the loops stand still where they are until a beat finds it at rest.
   */
  pause() {
    if (this.#frozenAt !== undefined || !this.#on) return;
    this.#frozenAt = this.#time();
    this.#animateAll();
    this.#stage.floated();
  }

  /**
   * A beat of the sky (Starfield's `onPulse`), busy or not: alive, the float
   * goes on from where it stood, the loops too if the canvas is at rest, and
   * the wires follow their cards at most once a beat; not alive, every card
   * stands still where it is drawn and the wires are bent exactly there.
   */
  pulse(alive: boolean) {
    const now = performance.now() / 1000;
    if (!alive) {
      if (this.#stoppedAt !== undefined) return;
      this.#stoppedAt = now;
      for (const card of this.#cards.values()) card.animation?.pause();
      if (this.#frame !== undefined) { cancelAnimationFrame(this.#frame); this.#frame = undefined; }
      if (this.#on) this.#stage.floated();
      return;
    }
    let restart = false;
    if (this.#stoppedAt !== undefined) {
      this.#lost += now - this.#stoppedAt;
      this.#stoppedAt = undefined;
      restart = true;
    }
    if (this.#frozenAt !== undefined && !this.#stage.busy()) {
      this.#frozenFor += this.#time() - this.#frozenAt;
      this.#frozenAt = undefined;
      restart = true;
    }
    if (restart) {
      // Every animation starts again from the clocks, so none drifts from what the wires are bent to.
      this.#animateAll();
      this.#lastPulse = -Infinity;
      this.#wake();
    }
    if (now - this.#lastPulse < 0.9 / ambient.rate) return;
    this.#lastPulse = now;
    if (!this.#on || this.#frozenAt !== undefined || ![...this.#cards.values()].some(card => !card.still || card.ease)) return;
    if (this.#stepped) {
      const time = this.#time();
      for (const card of this.#cards.values()) if (card.placed) this.#place(card, this.#offsetAt(card, time));
    }
    this.#stage.floated();
  }

  /**
   * Space mode came or went, reduced motion changed, or Settings changed the
   * float: every card eases off its anchor, or stops on it at once, or takes
   * up its float the other way from where it is.
   */
  #switch() {
    const on = this.#lively(), stepped = effects().float === 'stepped';
    if (on === this.#on && stepped === this.#stepped) return;
    const time = this.#time();
    if (on && this.#on) {
      for (const card of this.#cards.values()) card.ease = { from: this.#offsetAt(card, time), start: time };
    } else {
      for (const card of this.#cards.values()) card.ease = on ? { from: origin, start: time } : undefined;
    }
    this.#on = on;
    this.#stepped = stepped;
    this.#animateAll();
    this.#stage.floated();
    this.#wake();
  }

  #animateAll() {
    for (const card of this.#cards.values()) this.#animate(card);
  }

  /** Puts a stepped card at `offset` from its anchor until the next beat. */
  #place(card: Card, offset: Point) {
    card.placed = offset;
    card.element.style.translate = `${round(offset.x)}px ${round(offset.y)}px`;
  }

  /**
   * Gives `card` the animation it runs now: a sweep to the end of its ease,
   * its loop, or none on its anchor; stepped, the place on its loop instead of
   * the loop. Each is pinned to the document's timeline, which keeps the time
   * performance.now() does: a start left to the browser would come a frame or
   * more after the clock was read, and leave the card that far behind its
   * wires. A loop that stands still is a paused one, which the compositor does
   * not run.
   */
  #animate(card: Card) {
    card.animation?.cancel();
    card.animation = undefined;
    const { element } = card;
    if (card.placed) { card.placed = undefined; element.style.translate = ''; }
    if (!this.#on || !element.isConnected) return;
    const time = this.#time();
    const ease = card.ease;
    const stopped = this.#stoppedAt !== undefined;
    let animation: Animation;
    if (ease && time < ease.start + floatLook.ease) {
      const left = ease.start + floatLook.ease - time;
      const frames = Array.from({ length: floatLook.easeSamples + 1 }, (_, index) => keyframe(this.#offsetAt(card, time + left * index / floatLook.easeSamples)));
      animation = element.animate(frames, { duration: left * 1000, fill: 'forwards' });
      if (stopped) { animation.pause(); animation.currentTime = 0; } else animation.startTime = (time + this.#lost) * 1000;
    } else if (!card.still && this.#stepped) {
      this.#place(card, this.#offsetAt(card, time));
      return;
    } else if (!card.still) {
      animation = element.animate(card.loop, { duration: card.drift.period * 1000, iterations: Infinity });
      if (stopped || this.#frozenAt !== undefined) { animation.pause(); animation.currentTime = this.#loopTime(time) * 1000; }
      else animation.startTime = (this.#lost + this.#frozenFor) * 1000;
    } else {
      return;
    }
    card.animation = animation;
  }

  /** Runs the eases' frames if a card is easing and the float is alive. */
  #wake() {
    if (this.#frame !== undefined || this.#stoppedAt !== undefined || !this.#on) return;
    if (![...this.#cards.values()].some(card => card.ease)) return;
    this.#frame = requestAnimationFrame(() => this.#tick());
  }

  /**
   * One frame of the eases: the wires at the cards that ease are bent to
   * where they are drawn now. A card whose ease is over takes up its loop,
   * or none on its anchor.
   */
  #tick() {
    this.#frame = undefined;
    const time = this.#time();
    const keys = new Set<string>();
    for (const [key, card] of this.#cards) {
      if (!card.ease) continue;
      keys.add(key);
      if (time < card.ease.start + floatLook.ease) continue;
      card.ease = undefined;
      this.#animate(card);
    }
    if (keys.size) this.#stage.floated(keys);
    this.#wake();
  }
}
