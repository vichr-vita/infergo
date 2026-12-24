// The springs behind the canvas. Every node has an anchor, the position the
// author gave it and the one that is saved; the simulation holds only each
// node's offset from that anchor while something disturbs it. Every force is
// zero when every offset is zero, so the graph always comes to rest exactly
// on its anchors, and then the simulation sleeps until it is disturbed again.
// No DOM here: the canvas's Motion (motion.ts) builds the world from its anchors, steps
// the simulation once per frame while it is awake, and draws anchor plus
// offset. docs/proposals/space-mode.md has the reasoning.
//
// Who may move in a step, in Space mode. Every rule below is one of these
// four cases, and a body is in exactly one of them:
//   the held body        goes where the pointer puts it and nowhere else
//   a placed body        one the author let go of since the graph last rested: it glides to its anchor (a slide
//                        off the node it was set down on, a cancelled move) and nothing pulls, pushes or stops it
//   a body in the way    of the held body, or of a placed one still sliding: it steps up or down where it has
//                        room (#makeRoom), and no wire pulls it
//   every other body     swings on its anchor spring and, while a body is held, on its wires;
//                        it never comes closer to another than it rests (#keepApart) and never passes the node
//                        it is wired from (#keepFlow)
// In Corpo mode only the first two exist, and a glide (Organize, its Undo, the first draw) moves every body as a
// placed one.
import { overlaps, type Point, type Rect } from './layout';

/** One rigid piece of the graph: the nodes `keys`, whose boxes at their anchors span `rect`. */
export type Body = { keys: readonly string[]; rect: Rect };

/** A wire between two bodies, by index into the bodies, from its source to its target. */
export type Link = { from: number; to: number };

/** Distances are canvas units, times seconds. */
export const springs = {
  /**
   * The step is fixed, so the graph hangs still where pulls and pushes balance, whatever the frame rate; it is short
   * enough that every frame of a 240 Hz display has one. A frame takes at most `maxSteps`, so a stalled one cannot
   * throw the graph.
   */
  step: 1 / 240,
  maxSteps: 12,
  /**
   * The anchor spring: acceleration per unit of offset and per unit of speed. Well underdamped: a body that leaned
   * 57 units swings 25 past its anchor, 9 back, 5 past again, and is at rest in a little over a second. The graph
   * has weight.
   */
  stiffness: 200,
  damping: 7,
  /** While a body is held, a wire pulls its two ends' offsets together with this acceleration per unit of difference, */
  coupling: 360,
  /**
   * and feels a difference of at most this much. The pull passes from wire to wire, so a drag tugs the whole chain:
   * with the held node 300 units from where it was picked up, the nodes wired to it lean about 57 after it, theirs
   * 22, the next 10, and so on down. Let go, the wires pull no more and every node swings home on its own spring, all
   * in step.
   */
  reach: 70,
  /**
   * Corpo mode is still: no wire pulls, nothing is kicked, and nothing steps aside for the held body. Only a glide
   * moves there, and it is over in a third of a second.
   */
  calmGlideStiffness: 1600,
  calmGlideDamping: 80,
  /** Bodies make room for the held one while their boxes are closer than this, */
  margin: 10,
  /** giving way by this share of the way out each step, */
  giveWay: 0.15,
  /** changing the side they leave by only when the other ends this much nearer their anchor, */
  sideHold: 16,
  /** and never stepping further than this, about one row of the graph: further, a node stays where it is, under the held one. */
  stepMost: 100,
  /** A wire that runs left to right at rest keeps at least this gap between its ends, or its resting gap if smaller. */
  flowGap: 8,
  /**
   * The spring of a glide (Organize, its Undo, the first draw) and of a body the author has just let go of: close to
   * critically damped, so neither passes its anchor, and at rest in under half a second.
   */
  glideStiffness: 600,
  glideDamping: 46,
  /**
   * A body closer than this to its anchor and slower than this is at rest, and is put on its anchor. Half a unit is
   * under a screen pixel at every zoom but the nearest, and offsets are drawn in whole pixels, so the last of a
   * swing would draw nothing: resting there ends the frame loop a third of a second sooner.
   */
  restOffset: 0.5,
  restSpeed: 8,
  /**
   * While a body is held, the rest hang where the pulls balance: at rest once `restFrames` frames in a row move none
   * of them this far. One frame is not enough: a body at the end of a swing barely moves for a frame either.
   */
  restShift: 0.02,
  restFrames: 3,
  /**
   * The simulation rests this long after it was last disturbed, whatever its state: a net under the tests of
   * convergence. With a body held, the rest stay where they hang.
   */
  timeout: 4,
};

type State = { x: number; y: number; vx: number; vy: number };

const still = (): State => ({ x: 0, y: 0, vx: 0, vy: 0 });

/** The saturating pull of a wire: the difference itself while small, never longer than `springs.reach`. */
function pull(dx: number, dy: number): Point {
  const scale = springs.reach / (springs.reach + Math.hypot(dx, dy));
  return { x: dx * scale, y: dy * scale };
}

export class Simulation {
  #bodies: Body[] = [];
  #links: Link[] = [];
  /** For each link, how far its source may gain on its target along x; undefined for a wire that runs backwards at rest. */
  #room: (number | undefined)[] = [];
  /**
   * The nodes the author let go of since the last rest. No wire pulls them and the flow does not move them, so a node
   * stays where it was put while what it disturbed settles around it.
   */
  #placed = new Set<string>();
  /** For each body, whether it holds a placed node. */
  #fixed: boolean[] = [];
  /** The body the others step aside for and the bodies in its way, as of the last step (#makeRoom). No wire pulls those: one that has no room to step aside would be drawn further under it. */
  #inTheWay: ReadonlySet<number> | undefined;
  #states: State[] = [];
  #index = new Map<string, number>();
  /** Pairs of bodies, as `low * count + high`, whose anchors already overlap: the author put them so, and they never push each other. */
  #together = new Set<number>();
  /** The body the author holds, or -1. */
  #held = -1;
  /** True while every node moves on its own, back to its anchor: see glide. */
  #gliding = false;
  #awake = false;
  /** Seconds awake since the last disturbance. */
  #elapsed = 0;
  /** Frames in a row that moved no body by `restShift`. */
  #quiet = 0;
  /** Time handed to advance and not yet stepped through. */
  #owed = 0;

  /** Whether the springs are the calm ones of Corpo mode. The canvas sets it. */
  calm = false;

  /** Whether another step would move anything. The canvas runs its frame loop only while this is true. */
  get awake(): boolean { return this.#awake; }

  get gliding(): boolean { return this.#gliding; }

  /**
   * Replaces the bodies and the wires between them, keeping each node's
   * offset and speed (a body takes the mean of its nodes'). `held` is the
   * index of the body the author is dragging, whose `rect` is where it was
   * picked up. Called whenever an anchor, a size, or the model changes.
   */
  setWorld(bodies: readonly Body[], links: readonly Link[], held = -1) {
    const before = new Map<string, State>();
    this.#bodies.forEach((body, index) => { for (const key of body.keys) before.set(key, this.#states[index]!); });
    this.#bodies = [...bodies];
    // Sources from left to right: #keepFlow's last pass relies on it.
    this.#links = [...links].sort((a, b) => bodies[a.from]!.rect.x - bodies[b.from]!.rect.x);
    this.#held = held;
    this.#gliding = false;
    this.#index = new Map();
    this.#states = bodies.map((body, index) => {
      const state = still();
      let known = 0;
      for (const key of body.keys) {
        this.#index.set(key, index);
        const was = before.get(key);
        if (!was) continue;
        known++;
        state.x += was.x; state.y += was.y; state.vx += was.vx; state.vy += was.vy;
      }
      if (index === held || !known) return still();
      state.x /= known; state.y /= known; state.vx /= known; state.vy /= known;
      return state;
    });
    this.#together = new Set();
    for (let low = 0; low < bodies.length; low++) {
      for (let high = low + 1; high < bodies.length; high++) {
        if (overlaps(bodies[low]!.rect, bodies[high]!.rect, springs.margin)) this.#together.add(low * bodies.length + high);
      }
    }
    this.#room = this.#links.map(({ from, to }) => {
      const gap = bodies[to]!.rect.x - (bodies[from]!.rect.x + bodies[from]!.rect.width);
      return gap >= 0 ? gap - Math.min(gap, springs.flowGap) : undefined;
    });
    this.#inTheWay = undefined;
    this.#fixed = bodies.map(body => body.keys.some(key => this.#placed.has(key)));
    this.#stir();
  }

  /** Moves the held body `offset` away from where it was picked up. Its neighbours follow on the next steps. */
  drag(offset: Point) {
    const state = this.#states[this.#held];
    if (!state) return;
    state.x = offset.x;
    state.y = offset.y;
    this.#stir();
  }

  /**
   * Lets go of the held body. With `back`, its anchor is again where it was
   * picked up and it springs there from where it is; without, its anchor is
   * where it is now. The canvas then calls setWorld with the anchors that
   * result.
   */
  release(back: boolean) {
    const state = this.#states[this.#held];
    if (state && !back) Object.assign(state, still());
    if (state) {
      for (const key of this.#bodies[this.#held]!.keys) this.#placed.add(key);
      this.#fixed[this.#held] = true;
    }
    this.#held = -1;
    this.#stir();
  }

  /**
   * Starts every node in `offsets` that far from its anchor and lets each
   * return on its own, without pushing or pulling the others: Organize, its
   * Undo, and the first draw. All move in step, so a wire that runs forward
   * before and after runs forward throughout. The glide ends when the
   * simulation falls asleep or setWorld is called.
   */
  glide(offsets: ReadonlyMap<string, Point>) {
    this.#bodies = [...offsets.keys()].map(key => ({ keys: [key], rect: { x: 0, y: 0, width: 0, height: 0 } }));
    this.#links = [];
    this.#room = [];
    this.#together = new Set();
    this.#placed.clear();
    this.#fixed = [];
    this.#held = -1;
    this.#gliding = true;
    this.#index = new Map(this.#bodies.map((body, index) => [body.keys[0]!, index]));
    this.#states = [...offsets.values()].map(offset => ({ ...still(), x: offset.x, y: offset.y }));
    this.#stir();
    // With nothing to move there is no glide, and the canvas sets the world again.
    this.#gliding = this.#awake;
  }

  /**
   * Adds `velocity` to the body holding node `key`: the tug of a new wire, the shock of a node landing. The body
   * swings on its own spring and its wires pull nothing along. Nothing in Corpo mode.
   */
  kick(key: string, velocity: Point) {
    const index = this.#index.get(key);
    const state = index === undefined || index === this.#held || this.calm ? undefined : this.#states[index];
    if (!state) return;
    state.vx += velocity.x;
    state.vy += velocity.y;
    this.#stir();
  }

  /** Draws the body holding node `key` `offset` away from its anchor, from where it springs home. */
  displace(key: string, offset: Point) {
    const index = this.#index.get(key);
    const state = index === undefined || index === this.#held ? undefined : this.#states[index];
    if (!state) return;
    state.x = offset.x;
    state.y = offset.y;
    this.#stir();
  }

  /** Puts every body on its anchor at once and sleeps. */
  rest() {
    for (const [index, state] of this.#states.entries()) if (index !== this.#held) Object.assign(state, still());
    if (this.#held < 0) {
      this.#placed.clear();
      this.#fixed.fill(false);
    }
    this.#gliding = false;
    this.#awake = false;
  }

  /** How far node `key` is drawn from its anchor; undefined on it. The held body is on its anchor: the pointer moves that. */
  offset(key: string): Point | undefined {
    const index = this.#index.get(key);
    const state = index === undefined || index === this.#held ? undefined : this.#states[index];
    return state && (state.x || state.y) ? { x: state.x, y: state.y } : undefined;
  }

  /** The nodes now drawn away from their anchors. */
  displaced(): string[] {
    return this.#bodies.flatMap((body, index) => {
      const state = this.#states[index]!;
      return index !== this.#held && (state.x || state.y) ? body.keys : [];
    });
  }

  /** Advances by one frame of `seconds`. Returns whether the simulation is still awake. */
  advance(seconds: number): boolean {
    if (!this.#awake) return false;
    this.#owed = Math.min(this.#owed + Math.max(seconds, 0), springs.step * springs.maxSteps);
    const before = this.#states.map(state => ({ x: state.x, y: state.y }));
    // The small slack keeps a frame of exactly n steps from taking n - 1 to rounding.
    if (this.#owed < springs.step * 0.999) return true;
    for (; this.#owed >= springs.step * 0.999; this.#owed -= springs.step) {
      this.#step(springs.step);
      this.#elapsed += springs.step;
    }
    let speed = 0, offset = 0, shift = 0;
    for (const [index, state] of this.#states.entries()) {
      if (index === this.#held) continue;
      speed = Math.max(speed, Math.hypot(state.vx, state.vy));
      offset = Math.max(offset, Math.hypot(state.x, state.y));
      shift = Math.max(shift, Math.hypot(state.x - before[index]!.x, state.y - before[index]!.y));
    }
    if (this.#held >= 0) {
      // Held still, nothing more needs drawing until the pointer moves again (drag wakes the simulation).
      this.#quiet = shift < springs.restShift ? this.#quiet + 1 : 0;
      // In Corpo mode nothing swings, so the first quiet frame is the last.
      if (this.#quiet >= (this.calm ? 1 : springs.restFrames) || this.#elapsed > springs.timeout) this.#awake = false;
    } else if ((speed < springs.restSpeed && offset < springs.restOffset) || this.#elapsed > springs.timeout) {
      this.rest();
    }
    return this.#awake;
  }

  #stir() {
    this.#elapsed = 0;
    this.#quiet = 0;
    if (!this.#awake) this.#owed = 0;
    this.#awake = this.#held >= 0 || this.#states.some(state => state.x || state.y || state.vx || state.vy);
  }

  /** One step of `h` seconds. */
  #step(h: number) {
    const states = this.#states, held = this.#held;
    const ax = new Float64Array(states.length), ay = new Float64Array(states.length);
    const fixed = this.#fixed, calm = this.calm;
    for (const [index, state] of states.entries()) {
      const glide = this.#gliding || fixed[index];
      const stiffness = !glide ? springs.stiffness : calm ? springs.calmGlideStiffness : springs.glideStiffness;
      const damping = !glide ? springs.damping : calm ? springs.calmGlideDamping : springs.glideDamping;
      ax[index] = -stiffness * state.x - damping * state.vx;
      ay[index] = -stiffness * state.y - damping * state.vy;
    }
    for (const { from, to } of held >= 0 && !calm ? this.#links : []) {
      const a = states[from]!, b = states[to]!;
      const towards = pull(b.x - a.x, b.y - a.y);
      if (!fixed[from] && !this.#inTheWay?.has(from)) { ax[from]! += springs.coupling * towards.x; ay[from]! += springs.coupling * towards.y; }
      if (!fixed[to] && !this.#inTheWay?.has(to)) { ax[to]! -= springs.coupling * towards.x; ay[to]! -= springs.coupling * towards.y; }
    }
    for (const [index, state] of states.entries()) {
      if (index === held) continue;
      state.vx += ax[index]! * h; state.vy += ay[index]! * h;
      state.x += state.vx * h; state.y += state.vy * h;
    }
    if (this.#gliding) return;
    // What the others step aside for: the held body, or one just let go of that is still sliding to its anchor.
    // In Corpo mode nothing steps aside: the held body passes over the others, as it does without the springs.
    const wall = calm ? -1 : held >= 0 ? held : states.findIndex((state, index) => fixed[index] && (state.x || state.y));
    this.#inTheWay = wall < 0 ? undefined : this.#makeRoom(wall);
    this.#keepApart(this.#inTheWay ?? (held < 0 ? undefined : new Set([held])));
    this.#keepFlow();
  }

  /** The box body `index` is drawn in now. */
  #box(index: number): Rect {
    const { rect } = this.#bodies[index]!, state = this.#states[index]!;
    return { x: rect.x + state.x, y: rect.y + state.y, width: rect.width, height: rect.height };
  }

  /**
   * Called each step while there is a body the others step aside for
   * (`wall`): the held body, or one just let go of that is still sliding to
   * its anchor, so the nodes it slides past stay out of its way until it has
   * passed. Moves the bodies in its way aside and returns the wall with
   * them. Below, "the held one" is that wall.
   *
   * - Who moves: a body closer than `margin` to the held one, unless their
   *   anchors already sit that close. Nothing is pushed on: a body moves
   *   only where it has room.
   * - Which way: up or down, never sideways, where a node would have to move
   *   its whole width and break the order of the flow. Of the two it takes
   *   the one that ends nearer its own anchor, if it would end clear of
   *   every other body there and no further than `stepMost` from its
   *   anchor; with neither so it stays under the held one. A body the held
   *   one is dragged across therefore steps aside and slips back behind it. It changes side only when the other is
   *   `sideHold` nearer, so it does not flicker between the two.
   * - How far: `giveWay` of the distance to just clear, each step.
   */
  #makeRoom(wall: number): Set<number> {
    const count = this.#bodies.length, states = this.#states;
    const inTheWay = new Set([wall]);
    const a = this.#box(wall);
    for (let index = 0; index < count; index++) {
      if (index === wall || this.#together.has(Math.min(wall, index) * count + Math.max(wall, index))) continue;
      const b = this.#box(index);
      if (!overlaps(a, b, springs.margin)) continue;
      inTheWay.add(index);
      const state = states[index]!, rect = this.#bodies[index]!.rect;
      // The two ways out, each as the offset at which the body just clears the held one: up, down.
      const ways = [a.y - springs.margin - rect.height - rect.y, a.y + a.height + springs.margin - rect.y];
      // How far from its anchor each leaves it, and no way at all where another body stands.
      const far = [0, 1].map(side => {
        const distance = Math.max(0, side ? ways[1]! : -ways[0]!);
        return distance > springs.stepMost || this.#crowds(index, wall, { ...b, y: rect.y + ways[side]! }) ? Infinity : distance;
      });
      // The one it is already leaving by is the side its centre lies on.
      const current = b.y + b.height / 2 < a.y + a.height / 2 ? 0 : 1;
      const side = far[1 - current]! < far[current]! - springs.sideHold ? 1 - current : current;
      if (far[side] === Infinity) continue;
      // It moves toward where it just clears the held one and no further: the way home from there is its spring's.
      const shift = (ways[side]! - state.y) * springs.giveWay;
      state.y += shift;
      if (state.vy * shift < 0) state.vy = 0;
    }
    return inTheWay;
  }

  /** Whether body `index`, were it drawn in `box`, would be closer than `margin` to a body other than `wall` and those its anchor is that close to. */
  #crowds(index: number, wall: number, box: Rect): boolean {
    const count = this.#bodies.length;
    for (let other = 0; other < count; other++) {
      if (other === index || other === wall || this.#together.has(Math.min(index, other) * count + Math.max(index, other))) continue;
      if (overlaps(box, this.#box(other), springs.margin)) return true;
    }
    return false;
  }

  /**
   * Called each step after the forces. Keeps a wire's pull from drawing one
   * body into another: where two bodies come closer than `margin` and their
   * anchors do not, one of them backs up along its own offset until they are
   * clear, and stops moving outward.
   *
   * - Which one: the body further from its anchor, unless it made room for
   *   the held body this step (`parted`); then the other one.
   * - Backing up only shortens an offset, so it pushes nothing on and cannot
   *   keep the graph awake.
   * - A body the author has just let go of is not stopped on its way to its
   *   anchor (a slide off the node it was set down on, a cancelled move): it
   *   passes over what lies between, as a glide does.
   */
  // shortcut: every pair is looked at on every step, here and in #makeRoom and setWorld, which is a few thousand
  // box tests for the tens of nodes a ruleset has; bucket the bodies in a grid when rulesets reach a thousand nodes.
  #keepApart(parted?: ReadonlySet<number>) {
    const bodies = this.#bodies, states = this.#states, count = bodies.length, margin = springs.margin;
    // During a drag every body is a little off its anchor, so nearly every pair gets here: the boxes are worked
    // out once and a pair that is clear, as nearly all are, costs four comparisons.
    const boxes = bodies.map((_, index) => this.#box(index));
    for (let low = 0; low < count; low++) {
      for (let high = low + 1; high < count; high++) {
        const one = boxes[low]!, other = boxes[high]!;
        if (one.x + one.width + margin <= other.x || other.x + other.width + margin <= one.x
          || one.y + one.height + margin <= other.y || other.y + other.height + margin <= one.y) continue;
        const a = states[low]!, b = states[high]!;
        if (!(a.x || a.y || b.x || b.y) || this.#together.has(low * count + high)) continue;
        if ((this.#fixed[low] && (a.x || a.y)) || (this.#fixed[high] && (b.x || b.y))) continue;
        const further = Math.hypot(a.x, a.y) >= Math.hypot(b.x, b.y) ? low : high;
        const mover = !parted?.has(further) ? further : further === low ? high : low;
        if (parted?.has(mover)) continue;
        const state = states[mover]!, rect = bodies[mover]!.rect, wall = boxes[mover === low ? high : low]!;
        // The largest share of its offset at which the mover clears the wall, on either axis.
        const shares = [
          state.x > 0 ? (wall.x - rect.x - rect.width - margin) / state.x : -1,
          state.x < 0 ? (wall.x + wall.width + margin - rect.x) / state.x : -1,
          state.y > 0 ? (wall.y - rect.y - rect.height - margin) / state.y : -1,
          state.y < 0 ? (wall.y + wall.height + margin - rect.y) / state.y : -1,
        ];
        const share = Math.max(...shares);
        // The wall stands on the mover's anchor: nothing to back up to.
        if (share < 0) continue;
        const outward = state.vx * state.x + state.vy * state.y;
        if (outward > 0) {
          const length = state.x * state.x + state.y * state.y;
          state.vx -= outward * state.x / length;
          state.vy -= outward * state.y / length;
        }
        state.x *= share;
        state.y *= share;
        boxes[mover] = this.#box(mover);
      }
    }
  }

  /**
   * The flow never folds: along a wire that ran left to right at rest, the
   * source gains on the target by at most the wire's room. A pair that would
   * break that gives the excess back from the offsets that cause it, the
   * source's lead to the right and the target's lag to the left, each by its
   * share, and stops closing. That only shortens offsets, so a body on its
   * anchor is never moved: a node that leans after the held one does not
   * push the node it is wired from. Three passes settle a chain. The held
   * body and one just let go of are exempt: where they go is the author's
   * decision.
   */
  #keepFlow() {
    const states = this.#states;
    for (let pass = 0; pass < 3; pass++) {
      for (const [index, { from, to }] of this.#links.entries()) {
        const room = this.#room[index];
        if (room === undefined || from === this.#held || to === this.#held || this.#fixed[from] || this.#fixed[to]) continue;
        const a = states[from]!, b = states[to]!;
        const excess = a.x - b.x - room;
        if (excess <= 0) continue;
        const lead = Math.max(a.x, 0), lag = Math.max(-b.x, 0);
        a.x -= excess * lead / (lead + lag);
        b.x += excess * lag / (lead + lag);
        if (lead && a.vx > 0) a.vx = 0;
        if (lag && b.vx < 0) b.vx = 0;
      }
    }
  }
}
