// The motion of the canvas: the springs (physics.ts), the frame loop that
// steps them, the glide of Organize, its Undo, and the first draw, and the
// one-shot effects of a new wire or node. The canvas (index.ts) creates one
// Motion with a Stage, tells it when anchors or the model change and what the
// pointer does, and asks it how far each node is drawn from its anchor.
//
// `Stage.anchors` are what is saved, navigated, and fitted. While something
// disturbs the graph, the simulation holds each node's offset from its anchor,
// and the canvas draws a node at anchor plus offset (`#shown` in index.ts). A
// wire is routed between anchors and bent to follow its two nodes (`#bend` in
// index.ts). The frame loop (#tick) runs only while the simulation is awake,
// and never under prefers-reduced-motion.
//
// What a frame draws depends on these fields:
//   #anchorsMoved  an anchor changed since the last frame (a drag, a glide's start): the frame draws everything
//                  that hangs on anchors (Stage.drawPositions); otherwise only the nodes adrift and their wires (#drawMotion)
//   #adrift        the nodes the last frame drew off their anchors, so the next can put them back exactly
//   #onFrame       what moves the view in step with a glide (Organize keeps a node still on screen); dropped as
//                  soon as the author moves the view, which #following tells from the glide's own view changes
//   #fresh         wires and nodes just made, lit for 700 ms; not tied to the loop
import { edgeKey, factKey, ruleKey, type Edge, type Graph } from '../derive';
import { h } from '../dom';
import type { Point } from '../protocol';
import { currentTheme } from '../theme';
import { boundsOf, dockedResults, type Rect } from './layout';
import { round, svg } from './paint';
import { Simulation, type Body, type Link } from './physics';

/**
 * What Motion needs from the canvas: the graph and its anchors to build the
 * world from, the drawing it asks for after a frame, and the elements its
 * effects attach to.
 */
export interface Stage {
  /** The model the canvas draws. */
  graph(): Graph;
  /** Every node's anchor, its top-left corner, by key. */
  anchors(): ReadonlyMap<string, Point>;
  /** Every node's box at its anchor, by key: a new map on each call, which the caller may change. */
  rects(): Map<string, Rect>;
  /** The nodes of a move under way, if one is under way: see Held. */
  held(): Held | undefined;
  /** Redraws everything that hangs on anchors: the nodes, the wires routed again, and what follows them. */
  drawPositions(): void;
  /** Redraws the nodes `keys` where they are drawn now and, if that moved any, the wires at their ports. */
  drawDrifted(keys: ReadonlySet<string>): void;
  /** Routes every wire again between the anchors. */
  drawWires(): void;
  /** Whether the view glides on its own (Fit, a reveal): the author's move, which a glide's view does not follow. */
  viewGliding(): boolean;
  /** Ends the fresh look of wire or node `key`: its node drops `.fresh`, and the wires draw their states again. */
  freshEnded(key: string): void;
  /** The element the whole graph is drawn in: `.arriving` on it fades the first draw in. */
  scene: HTMLElement;
  /** The layer of the nodes: a placed node's ripple goes just under it. */
  nodeLayer: HTMLElement;
  /** The wires drawn over the nodes: a new wire's spark runs there. */
  topWires: SVGSVGElement;
  /** The element of node `key`, which pops in when it lands. */
  node(key: string): HTMLElement | undefined;
  /** The path of wire `key` as drawn, which its spark follows. */
  wirePath(key: string): string | undefined;
}

/**
 * The nodes of a move under way, one body: the pressed node first, then the
 * results it carries. `picked` are their boxes where they were picked up, the
 * held body's anchors, and `offset` is how far the pressed node is from there.
 */
export type Held = { keys: readonly string[]; picked: ReadonlyMap<string, Rect>; offset: Point };

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Whether the mode is Corpo, where the springs are the calm ones (physics.ts). */
const calmTheme = () => currentTheme() === 'light';

/** One-shot impulses, in canvas units per second, and how far a landing node's shock reaches. */
const impulse = { snap: 340, shock: 380, shockReach: 180 };

/** The first draw in Space: every node starts this share of its distance from the middle further out, at most `spreadMost` units. */
const arrival = { spread: 0.3, spreadMost: 160 };

/** How long a new wire and a new node keep the class their one-shot animation runs on, in milliseconds. */
const freshFor = 700;

/**
 * Moves the canvas's nodes off their anchors and back. The canvas calls
 * syncWorld whenever an anchor, a size, or the model changes, the gesture
 * methods (pickUp, drag, letGo) as the author moves a node, and glide, arrive,
 * snap, and land for the motions of their own; it reads offset when it draws.
 */
export class Motion {
  #stage: Stage;
  #sim = new Simulation();
  /** The pending frame of the motion loop, the time of the last one, and how many it has drawn. */
  #frame?: number;
  #frameTime?: number;
  #frames = 0;
  /** The nodes the last frame drew away from their anchors: the next frame draws them again, back on them if need be. */
  #adrift = new Set<string>();
  /** True when an anchor moved since the last frame, which then redraws everything that depends on anchors. */
  #anchorsMoved = false;
  /** Moves the view after each frame of a glide, in step with it, until the author moves the view (see viewMoved). */
  #onFrame?: () => void;
  /** True while `#onFrame` runs, which tells its own view changes from the author's. */
  #following = false;
  /** Wires and nodes that have just appeared, while their one-shot animations run. */
  #fresh = new Set<string>();

  constructor(stage: Stage) {
    this.#stage = stage;
    // Corpo mode has the calm springs; a switch in the middle of a motion changes them at once.
    document.addEventListener('infergo:theme', () => { this.#sim.calm = calmTheme(); });
  }

  /** Whether every node is gliding back to its anchor on its own: the canvas draws plain wires meanwhile. */
  get gliding(): boolean { return this.#sim.gliding; }

  /** Whether the frame loop is running: something is moving by itself. */
  get running(): boolean { return this.#frame !== undefined; }

  /** How far node `key` is from its anchor now; undefined on it. */
  offset(key: string): Point | undefined { return this.#sim.offset(key); }

  /** Whether wire or node `key` has just appeared and is drawn `.fresh`. */
  isFresh(key: string): boolean { return this.#fresh.has(key); }

  /** The test hook `window.infergoCanvas.motion()`: whether a frame is requested, the frames drawn since the page opened, and each node's offset. */
  snapshot(): { running: boolean; frames: number; offsets: Record<string, Point> } {
    const offsets = Object.fromEntries(this.#sim.displaced().map(key => [key, this.#sim.offset(key)!]));
    return { running: this.#frame !== undefined, frames: this.#frames, offsets };
  }

  /** Called on every change of the view. One that is not the glide's own is the author's: the view stops following the glide. */
  viewMoved() {
    if (!this.#following) this.#onFrame = undefined;
  }

  /** Whether the canvas may move by itself: never under prefers-reduced-motion. */
  #lively(): boolean { return !reducedMotion(); }

  /**
   * Gives the simulation the bodies and wires of the graph as it is anchored
   * now: a rule and the results docked under it are one body, every other
   * fact its own, and the nodes of a move under way are the held body, at
   * the anchors they were picked up from. Called whenever an anchor, a size,
   * or the model changes, and when a move starts or ends.
   */
  syncWorld() {
    const graph = this.#stage.graph();
    const rects = this.#stage.rects();
    const held = this.#stage.held();
    if (held) for (const [key, rect] of held.picked) rects.set(key, rect);
    const bodies: Body[] = [];
    const bodyOf = new Map<string, number>();
    const add = (keys: string[]) => {
      const rect = boundsOf(keys.flatMap(key => rects.get(key) ?? []));
      if (!rect) return;
      for (const key of keys) bodyOf.set(key, bodies.length);
      bodies.push({ keys, rect });
    };
    if (held) add([...held.keys]);
    for (const id of graph.rules.keys()) {
      if (!bodyOf.has(ruleKey(id))) add([ruleKey(id), ...dockedResults(graph, id, rects).filter(key => !bodyOf.has(key))]);
    }
    for (const key of rects.keys()) if (!bodyOf.has(key)) add([key]);
    const links = new Map<number, Link>();
    for (const edge of graph.edges) {
      const rule = bodyOf.get(ruleKey(edge.rule)), fact = bodyOf.get(factKey(edge.fact));
      if (rule === undefined || fact === undefined || rule === fact) continue;
      const [from, to] = edge.kind === 'produce' ? [rule, fact] : [fact, rule];
      links.set(from * bodies.length + to, { from, to });
    }
    this.#sim.calm = calmTheme();
    this.#sim.setWorld(bodies, [...links.values()], held ? 0 : -1);
    if (held) this.#sim.drag(held.offset);
  }

  /** Anchors moved at once (a nudge, a glide with nothing to move): the world follows them and everything is drawn there. */
  reanchor() {
    this.syncWorld();
    this.#drawAll();
  }

  /** Starts the frame loop if the simulation has something to move and the loop is not running. */
  #wake() {
    if (this.#frame !== undefined || !this.#sim.awake) return;
    this.#frameTime = undefined;
    this.#frame = requestAnimationFrame(now => this.#tick(now));
  }

  /**
   * One frame of motion: steps the simulation by the time since the last
   * frame, then draws what moved. When the simulation falls asleep the loop
   * ends, and nothing runs again until something disturbs the graph.
   */
  #tick(now: number) {
    const seconds = this.#frameTime === undefined ? 1 / 60 : (now - this.#frameTime) / 1000;
    this.#frameTime = now;
    this.#frames++;
    const gliding = this.#sim.gliding;
    const awake = this.#sim.advance(seconds);
    if (this.#anchorsMoved) this.#drawAll();
    else this.#drawMotion();
    // A glide of the view (Fit, a reveal) is the author's too, and following would cut it short.
    if (this.#stage.viewGliding()) this.#onFrame = undefined;
    this.#following = true;
    this.#onFrame?.();
    this.#following = false;
    if (awake) { this.#frame = requestAnimationFrame(next => this.#tick(next)); return; }
    this.#frame = undefined;
    this.#onFrame = undefined;
    // A glide moved every node on its own; at rest they are bodies again, and the wires take their routes.
    if (gliding) { this.syncWorld(); this.#stage.drawWires(); }
  }

  /** Redraws everything that depends on where nodes are, after an anchor moved. */
  #drawAll() {
    this.#anchorsMoved = false;
    this.#adrift = new Set(this.#sim.displaced());
    this.#stage.drawPositions();
  }

  /** Redraws the nodes the simulation has moved since they were last drawn, and the wires at their ports. */
  #drawMotion() {
    const adrift = new Set(this.#sim.displaced());
    const keys = new Set([...adrift, ...this.#adrift]);
    this.#adrift = adrift;
    this.#stage.drawDrifted(keys);
  }

  /** A move starts: a glide under way ends where it is going, since the author takes over, and the held body joins the world. */
  pickUp() {
    if (this.#sim.gliding) { this.#sim.rest(); this.#onFrame = undefined; this.#drawAll(); }
    this.syncWorld();
  }

  /**
   * The held body's anchors moved `offset` from where it was picked up. The
   * next frame draws it, with the neighbours it tugs; under reduced motion it
   * is drawn at once and nothing else moves.
   */
  drag(offset: Point) {
    if (!this.#lively()) { this.#drawAll(); return; }
    this.#anchorsMoved = true;
    this.#sim.drag(offset);
    this.#wake();
  }

  /**
   * Ends a move, after the canvas has set the anchors where it ends: with
   * `back` the held body springs there from where it is drawn. Whatever it
   * disturbed springs back to its own anchor. `slid` is a node whose anchor
   * has just moved `by` off the node it was set down on (#clearDrop in
   * index.ts): it slides there from where it was set down.
   */
  letGo(back: boolean, slid?: { key: string; by: Point }) {
    this.#sim.release(back && this.#lively());
    this.syncWorld();
    if (slid && this.#lively()) this.#sim.displace(slid.key, { x: -slid.by.x, y: -slid.by.y });
    this.#drawAll();
    this.#wake();
  }

  /**
   * Glides each node to its anchor, which the canvas has just set, from where
   * `from` has it, all in step. `frame` runs after every frame, so the view
   * can move in step. Under reduced motion the nodes are there at once.
   */
  glide(from: ReadonlyMap<string, Point>, frame?: () => void) {
    if (this.#lively()) this.#startGlide(from);
    else this.#sim.rest();
    this.#onFrame = this.#sim.awake ? frame : undefined;
    if (!this.#sim.awake) {
      // Nothing to glide: the nodes are on their new anchors already.
      this.reanchor();
      frame?.();
    }
    this.#wake();
  }

  /** Glides every node from where `from` has it to its anchor, all in step. */
  #startGlide(from: ReadonlyMap<string, Point>) {
    const offsets = new Map<string, Point>();
    for (const [key, at] of this.#stage.anchors()) {
      const was = from.get(key) ?? at;
      offsets.set(key, { x: was.x - at.x, y: was.y - at.y });
    }
    this.#sim.glide(offsets);
    this.#drawAll();
  }

  /** The first draw in Space: the graph fades in as it gathers from a spread about its middle. Corpo mode draws it in place. */
  arrive() {
    if (!this.#lively() || this.#sim.calm || !this.#stage.anchors().size) return;
    const scene = this.#stage.scene;
    scene.classList.add('arriving');
    setTimeout(() => scene.classList.remove('arriving'), freshFor);
    const rects = this.#stage.rects();
    const bounds = boundsOf(rects.values()) ?? { x: 0, y: 0, width: 1, height: 1 };
    const middle = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const from = new Map<string, Point>();
    for (const [key, rect] of rects) {
      const dx = (rect.x + rect.width / 2 - middle.x) * arrival.spread, dy = (rect.y + rect.height / 2 - middle.y) * arrival.spread;
      const scale = Math.min(1, arrival.spreadMost / Math.max(1, Math.hypot(dx, dy)));
      from.set(key, { x: rect.x + dx * scale, y: rect.y + dy * scale });
    }
    this.#startGlide(from);
    this.#wake();
  }

  /**
   * A wire that has just joined two nodes is lit for a moment. In Space it
   * also tugs them toward each other and carries a spark from its source to
   * its target.
   */
  snap(edge: Edge) {
    this.#freshen(edgeKey(edge));
    const rects = this.#stage.rects();
    const rule = rects.get(ruleKey(edge.rule)), fact = rects.get(factKey(edge.fact));
    if (!rule || !fact || !this.#lively() || this.#sim.calm) return;
    // The wire is drawn by the render this model change is part of; the spark follows it on the next frame.
    requestAnimationFrame(() => this.#spark(edgeKey(edge)));
    const dx = fact.x + fact.width / 2 - rule.x - rule.width / 2, dy = fact.y + fact.height / 2 - rule.y - rule.height / 2;
    const length = Math.max(1, Math.hypot(dx, dy));
    const velocity = { x: dx / length * impulse.snap, y: dy / length * impulse.snap };
    this.#sim.kick(ruleKey(edge.rule), velocity);
    this.#sim.kick(factKey(edge.fact), { x: -velocity.x, y: -velocity.y });
    this.#wake();
  }

  /**
   * One spark along wire `key`, from its source to its target: a dot that
   * follows the wire's path once (graph.css) and removes itself. Where the
   * browser cannot move an element along a path there is no spark.
   */
  #spark(key: string) {
    const d = this.#stage.wirePath(key);
    if (!d || !CSS.supports('offset-path', 'path("M0 0")')) return;
    const spark = svg('g', { class: 'wire-spark' });
    spark.append(svg('circle', { class: 'spark-halo', r: 9 }), svg('circle', { r: 3 }));
    spark.style.setProperty('offset-path', `path("${d}")`);
    spark.addEventListener('animationend', () => spark.remove());
    this.#stage.topWires.append(spark);
  }

  /**
   * A node that has just been placed is lit for a moment. In Space it also
   * pops in, sends one ripple outward, and pushes the nodes around it away
   * for a moment.
   */
  land(key: string) {
    this.#freshen(key);
    const rects = this.#stage.rects();
    const rect = rects.get(key);
    if (!rect || !this.#lively() || this.#sim.calm) return;
    const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const ripple = h('div', { class: 'graph-ripple', 'aria-hidden': 'true' });
    const reach = { width: rect.width + 48, height: rect.height + 48 };
    // `translate`, not `transform`: the ripple's keyframes animate `scale`, which applies after `translate` and before `transform`.
    ripple.style.cssText = `width:${round(reach.width)}px;height:${round(reach.height)}px;translate:${round(centre.x - reach.width / 2)}px ${round(centre.y - reach.height / 2)}px`;
    ripple.addEventListener('animationend', () => ripple.remove());
    this.#stage.nodeLayer.before(ripple);
    // The pop is added to the node's own transform, which places it and keeps moving it while the pop plays.
    requestAnimationFrame(() => this.#stage.node(key)?.animate(
      [{ transform: 'scale(0.8)' }, { transform: 'scale(1.06)', offset: 0.6 }, { transform: 'scale(1)' }],
      { duration: 320, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', composite: 'add' },
    ));
    // The results docked under a new rule are part of it: they do not push it.
    const own = new Set([key, ...(key.startsWith('rule:') ? dockedResults(this.#stage.graph(), key.slice('rule:'.length), rects) : [])]);
    for (const [other, box] of rects) {
      if (own.has(other)) continue;
      const dx = box.x + box.width / 2 - centre.x, dy = box.y + box.height / 2 - centre.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      if (distance >= impulse.shockReach) continue;
      const speed = impulse.shock * (1 - distance / impulse.shockReach);
      this.#sim.kick(other, { x: dx / distance * speed, y: dy / distance * speed });
    }
    this.#wake();
  }

  /** Marks wire or node `key` as fresh (`.fresh`, which graph.css animates once) for a moment. */
  #freshen(key: string) {
    this.#fresh.add(key);
    setTimeout(() => {
      this.#fresh.delete(key);
      this.#stage.freshEnded(key);
    }, freshFor);
  }
}
