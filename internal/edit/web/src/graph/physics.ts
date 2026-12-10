// The springs behind the canvas. Every node has an anchor, the position the
// author gave it and the one that is saved; the simulation holds only each
// node's offset from that anchor while something disturbs it. Every force is
// zero when every offset is zero, so the graph always comes to rest exactly
// on its anchors, and then the simulation sleeps until it is disturbed again.
// No DOM here: the canvas (index.ts) builds the world from its anchors, steps
// the simulation once per frame while it is awake, and draws anchor plus
// offset. docs/proposals/space-mode.md has the reasoning.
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
  /** The anchor spring: acceleration per unit of offset and per unit of speed. Underdamped, so a body overshoots once. */
  stiffness: 220,
  damping: 13,
  /** A wire pulls its two ends' offsets together with this acceleration per unit of difference, */
  coupling: 180,
  /** and feels a difference of at most this much, so a long drag leads its neighbours only a little way. */
  reach: 190,
  /**
   * A wire's share of that pull by how many wires lie between it and where the motion started (the held body, or a
   * body that was kicked): whole there, a third one wire on, and none beyond, so a drag moves a neighbourhood and
   * not the graph, and so does what follows when it is let go.
   */
  hops: [1, 0.33],
  /**
   * Light mode is calmer: a weaker pull that reaches one wire and no further, a spring that returns without
   * overshooting, a glide that is over in a third of a second, no kicks, and nothing steps aside for the held body.
   */
  calmCoupling: 40,
  calmDamping: 30,
  calmGlideStiffness: 1600,
  calmGlideDamping: 80,
  /** Bodies make room for the held one while their boxes are closer than this, */
  margin: 10,
  /** giving way by this share of the way out each step, */
  giveWay: 0.15,
  /** and changing the side they leave by only when another ends this much nearer their anchor. */
  sideHold: 16,
  /** A wire that runs left to right at rest keeps at least this gap between its ends, or its resting gap if smaller. */
  flowGap: 8,
  /**
   * The spring of a glide (Organize, its Undo, the first draw) and of a body the author has just let go of: close to
   * critically damped, so neither passes its anchor, and at rest in under half a second.
   */
  glideStiffness: 600,
  glideDamping: 46,
  /** A body closer than this to its anchor and slower than this is at rest. */
  restOffset: 0.05,
  restSpeed: 2,
  /** While a body is held, the rest hang where the pulls balance: at rest once a frame moves none of them this far. */
  restShift: 0.02,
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
  /** For each link, its share of the pull: see `springs.hops`. */
  #shares: number[] = [];
  /** The nodes the motion under way started from: the held body's, and those kicked or displaced since the last rest. */
  #sources = new Set<string>();
  /**
   * The nodes the author let go of since the last rest. No wire pulls them and the flow does not move them, so a node
   * stays where it was put while what it disturbed settles around it.
   */
  #placed = new Set<string>();
  /** For each body, whether it holds a placed node. */
  #fixed: boolean[] = [];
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
  /** Time handed to advance and not yet stepped through. */
  #owed = 0;

  /** Whether the springs are the calm ones of Light mode. The canvas sets it. */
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
    if (held >= 0) this.#sources = new Set(bodies[held]!.keys);
    this.#fixed = bodies.map(body => body.keys.some(key => this.#placed.has(key)));
    this.#share();
    this.#stir();
  }

  /** Sets each wire's share of the pull from how many wires lie between it and the nearest body the motion started from. */
  #share() {
    const hops = this.#bodies.map(body => body.keys.some(key => this.#sources.has(key)) ? 0 : Infinity);
    let reached = hops.flatMap((hop, index) => hop ? [] : [index]);
    const furthest = this.calm ? 1 : springs.hops.length;
    for (let hop = 1; reached.length && hop < furthest; hop++) {
      const next: number[] = [];
      for (const { from, to } of this.#links) {
        for (const [near, far] of [[from, to], [to, from]] as const) {
          if (reached.includes(near) && hops[far] === Infinity) { hops[far] = hop; next.push(far); }
        }
      }
      reached = next;
    }
    this.#shares = this.#links.map(({ from, to }) => {
      const hop = Math.min(hops[from]!, hops[to]!);
      return hop < furthest ? springs.hops[hop]! : 0;
    });
  }

  /** Counts the body `index` among those the motion started from, unless a body is held: then the motion is its. */
  #startFrom(index: number) {
    if (this.#held >= 0) return;
    for (const key of this.#bodies[index]!.keys) this.#sources.add(key);
    this.#share();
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
    this.#shares = [];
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

  /** Adds `velocity` to the body holding node `key`: the tug of a new wire, the shock of a node landing. Nothing in Light. */
  kick(key: string, velocity: Point) {
    const index = this.#index.get(key);
    const state = index === undefined || index === this.#held || this.calm ? undefined : this.#states[index];
    if (!state) return;
    state.vx += velocity.x;
    state.vy += velocity.y;
    this.#startFrom(index!);
    this.#stir();
  }

  /** Draws the body holding node `key` `offset` away from its anchor, from where it springs home. */
  displace(key: string, offset: Point) {
    const index = this.#index.get(key);
    const state = index === undefined || index === this.#held ? undefined : this.#states[index];
    if (!state) return;
    state.x = offset.x;
    state.y = offset.y;
    this.#startFrom(index!);
    this.#stir();
  }

  /** Puts every body on its anchor at once and sleeps. */
  rest() {
    for (const [index, state] of this.#states.entries()) if (index !== this.#held) Object.assign(state, still());
    if (this.#held < 0) {
      this.#sources.clear();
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
      if (shift < springs.restShift || this.#elapsed > springs.timeout) this.#awake = false;
    } else if ((speed < springs.restSpeed && offset < springs.restOffset) || this.#elapsed > springs.timeout) {
      this.rest();
    }
    return this.#awake;
  }

  #stir() {
    this.#elapsed = 0;
    if (!this.#awake) this.#owed = 0;
    this.#awake = this.#held >= 0 || this.#states.some(state => state.x || state.y || state.vx || state.vy);
  }

  /** One step of `h` seconds. */
  #step(h: number) {
    const states = this.#states, held = this.#held;
    const ax = new Float64Array(states.length), ay = new Float64Array(states.length);
    const fixed = this.#fixed, calm = this.calm;
    const coupling = calm ? springs.calmCoupling : springs.coupling;
    for (const [index, state] of states.entries()) {
      const glide = this.#gliding || fixed[index];
      const stiffness = !glide ? springs.stiffness : calm ? springs.calmGlideStiffness : springs.glideStiffness;
      const damping = glide ? (calm ? springs.calmGlideDamping : springs.glideDamping) : calm ? springs.calmDamping : springs.damping;
      ax[index] = -stiffness * state.x - damping * state.vx;
      ay[index] = -stiffness * state.y - damping * state.vy;
    }
    for (const [index, { from, to }] of this.#links.entries()) {
      const strength = coupling * this.#shares[index]!;
      if (!strength) continue;
      const a = states[from]!, b = states[to]!;
      const towards = pull(b.x - a.x, b.y - a.y);
      if (!fixed[from]) { ax[from]! += strength * towards.x; ay[from]! += strength * towards.y; }
      if (!fixed[to]) { ax[to]! -= strength * towards.x; ay[to]! -= strength * towards.y; }
    }
    for (const [index, state] of states.entries()) {
      if (index === held) continue;
      state.vx += ax[index]! * h; state.vy += ay[index]! * h;
      state.x += state.vx * h; state.y += state.vy * h;
    }
    if (this.#gliding) return;
    // In Light nothing steps aside: the held body passes over the others, as it does without the springs.
    this.#keepApart(held < 0 ? undefined : this.calm ? new Set([held]) : this.#makeRoom());
    this.#keepFlow();
  }

  /** The box body `index` is drawn in now. */
  #box(index: number): Rect {
    const { rect } = this.#bodies[index]!, state = this.#states[index]!;
    return { x: rect.x + state.x, y: rect.y + state.y, width: rect.width, height: rect.height };
  }

  /**
   * While a body is held, the bodies in its way part from it, and the bodies
   * in their way part from them, outward from the held body. A body closer
   * than `margin` to one already settled this step, and closer than it rested,
   * leaves by the side whose way out ends nearest its own anchor: above or
   * below for a wide node, whichever side the held one came from. So a node
   * the held one is dragged across steps aside and then slips back behind it
   * rather than being pushed along. It moves a share of the way each step
   * and stops closing on what it left; its spring brings the other axis
   * home. The held body never gives way. Returns the held body and those
   * that made room.
   */
  #makeRoom(): Set<number> {
    const count = this.#bodies.length, states = this.#states;
    const settled = new Set([this.#held]);
    for (let walls = [this.#held]; walls.length;) {
      const pushed: number[] = [];
      for (const wall of walls) {
        const a = this.#box(wall);
        for (let index = 0; index < count; index++) {
          if (settled.has(index) || this.#together.has(Math.min(wall, index) * count + Math.max(wall, index))) continue;
          const b = this.#box(index);
          const overX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) + springs.margin;
          const overY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) + springs.margin;
          if (overX <= 0 || overY <= 0) continue;
          const state = states[index]!, rect = this.#bodies[index]!.rect;
          // The four ways out, each as the offset along its axis at which the body just clears the wall on that
          // side: left, right, up, down.
          const ways = [
            a.x - springs.margin - rect.width - rect.x, a.x + a.width + springs.margin - rect.x,
            a.y - springs.margin - rect.height - rect.y, a.y + a.height + springs.margin - rect.y,
          ];
          // How far from its anchor each leaves it: no way at all where the anchor is clear on that side already.
          const far = (side: number) => side % 2 ? Math.max(0, ways[side]!) : Math.max(0, -ways[side]!);
          // The one it is already leaving by is the side its centre lies on, along the axis of least overlap.
          const current = overX < overY ? (b.x + b.width / 2 < a.x + a.width / 2 ? 0 : 1) : (b.y + b.height / 2 < a.y + a.height / 2 ? 2 : 3);
          let best = current;
          for (let side = 0; side < 4; side++) if (far(side) < far(best) - (best === current ? springs.sideHold : 0)) best = side;
          // It moves toward where it just clears the wall and no further: the way home from there is its spring's.
          if (best < 2) {
            const shift = (ways[best]! - state.x) * springs.giveWay;
            state.x += shift;
            if (state.vx * shift < 0) state.vx = 0;
          } else {
            const shift = (ways[best]! - state.y) * springs.giveWay;
            state.y += shift;
            if (state.vy * shift < 0) state.vy = 0;
          }
          settled.add(index);
          pushed.push(index);
        }
      }
      walls = pushed;
    }
    return settled;
  }

  /**
   * A wire never pulls one body into another. Of two free bodies whose boxes
   * come closer than `margin` and whose anchors do not, the one further from
   * its anchor backs up along its own offset until they are clear, and stops
   * moving outward. Backing up only shortens an offset, so it pushes nothing
   * on and cannot keep the graph awake. Bodies that made room for the held
   * one (`parted`) stay where that put them; the other of the pair backs up.
   * A body just let go of that is on its way to its anchor (a slide off the
   * node it was set down on, a cancelled move) passes over whatever lies
   * between, as a glide does: stopping it short would throw it there at once.
   */
  // shortcut: every pair is looked at on every step, here and in #makeRoom and setWorld, which is a few thousand
  // box tests for the tens of nodes a ruleset has; bucket the bodies in a grid when rulesets reach a thousand nodes.
  #keepApart(parted?: ReadonlySet<number>) {
    const bodies = this.#bodies, states = this.#states, count = bodies.length, margin = springs.margin;
    for (let low = 0; low < count; low++) {
      for (let high = low + 1; high < count; high++) {
        const a = states[low]!, b = states[high]!;
        if (!(a.x || a.y || b.x || b.y) || this.#together.has(low * count + high)) continue;
        if ((this.#fixed[low] && (a.x || a.y)) || (this.#fixed[high] && (b.x || b.y))) continue;
        const further = Math.hypot(a.x, a.y) >= Math.hypot(b.x, b.y) ? low : high;
        const mover = !parted?.has(further) ? further : further === low ? high : low;
        if (parted?.has(mover)) continue;
        const state = states[mover]!, rect = bodies[mover]!.rect, wall = this.#box(mover === low ? high : low);
        if (rect.x + state.x + rect.width + margin <= wall.x || rect.x + state.x >= wall.x + wall.width + margin
          || rect.y + state.y + rect.height + margin <= wall.y || rect.y + state.y >= wall.y + wall.height + margin) continue;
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
      }
    }
  }

  /**
   * The flow never folds: along a wire that ran left to right at rest, the
   * source gains on the target by at most the wire's room. A pair that would
   * break that is moved apart equally and shares its speed along x; a last
   * pass, sources from left to right, moves only targets, which leaves no
   * wire short however they chain. The held body and one just let go of are
   * exempt: where they go is the author's decision.
   */
  #keepFlow() {
    const states = this.#states;
    for (const share of [0.5, 0.5, 0]) {
      for (const [index, { from, to }] of this.#links.entries()) {
        const room = this.#room[index];
        if (room === undefined || from === this.#held || to === this.#held || this.#fixed[from] || this.#fixed[to]) continue;
        const a = states[from]!, b = states[to]!;
        const excess = a.x - b.x - room;
        if (excess <= 0) continue;
        a.x -= excess * share;
        b.x += excess * (1 - share);
        if (a.vx > b.vx) a.vx = b.vx = (a.vx + b.vx) / 2;
      }
    }
  }
}
