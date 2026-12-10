// The canvas: every rule and every fact is a node the user drags, wires, and
// arranges, left to right. Rules are cards, facts are pills, and wires are
// thin horizontal curves from a node's right edge to the next node's left
// edge. main.ts mounts it once into #graph-root.
//
// Structure, built once in mount and updated in place:
//   .graph-viewport      data-drop-zone="canvas"; pans and zooms through View; draws the dot grid
//     .graph-scene       one CSS transform for everything below
//       svg.graph-wires  the wires
//       .graph-nodes     the nodes, HTML, positioned by transform
//       svg.graph-wires-top  copies of the wires shown whole, over the nodes; the pending wire
//     .graph-overlay     unscaled: inline forms, the refused note, the toolbar drag ghost
//     .graph-chrome      the part of the canvas the inspector sheet leaves free; holds the floating controls
//       .graph-toolbar   Rule and Input tiles, Organize
//       .graph-zoom      zoom out, zoom in, Fit
//       .graph-minimap   the overview of a graph wider than the view (minimap.ts)
//
// Gestures. A press on a node's body moves it, a rule with the results docked
// under it; on its out port it pulls a
// wire (a fact's goes through the store's hold, aim, drop; a rule's makes a
// new result). A press on empty canvas pans (View). Positions are the user's:
// see layout.ts. They are saved through the store whenever the user moves,
// creates, or organizes, and never just because the page opened.
//
// Motion. `#positions` are the anchors: what is saved, navigated, and fitted.
// While something disturbs the graph, the simulation (physics.ts) holds each
// node's offset from its anchor, and a node is drawn at anchor plus offset
// (#shown). A wire is routed between anchors and bent to follow its two nodes
// (#bend). The frame loop (#tick) runs only while the simulation is awake,
// and never under prefers-reduced-motion.
//
// What a frame draws depends on these fields:
//   #anchorsMoved  an anchor changed since the last frame (a drag, a glide's start): the frame draws everything
//                  that hangs on anchors (#drawPositions); otherwise only the nodes adrift and their wires (#drawMotion)
//   #adrift        the nodes the last frame drew off their anchors, so the next can put them back exactly
//   #onFrame       what moves the view in step with a glide (Organize keeps a node still on screen); dropped as
//                  soon as the author moves the view, which #following tells from the glide's own view changes
//   #fresh         wires and nodes just made, lit for 700 ms; not tied to the loop
import { deleteNote, edgeKey, factKey, factKind, nodeKeys, ruleKey, verdictMessage, type Edge, type FactInfo, type Graph, type Removal, type Verdict } from '../derive';
import { h, setText } from '../dom';
import { dragging, dragPoint, reaim, beginDragOnly, type ZoneDrop } from '../drag';
import { icon } from '../icons';
import type { Diagnostic, Fact, Layout, Op, Point } from '../protocol';
import type { Region, Shell } from '../region';
import { matchesQuery, validTargets, type State, type Store } from '../store';
import { currentTheme } from '../theme';
import { applyAndSettle } from '../widgets/actions';
import { matchCount, orderMatches, stepMatch } from './find';
import { Forms, type Place, type PlaceholderKind } from './forms';
import { Minimap } from './minimap';
import { nearestRemaining, neighbour, stepTarget, wiredTo, type Direction } from './keys';
import {
  arrowPath, bentPath, boundsOf, dockedResults, freeSpot, heldRoute, looseRoute, nearestFree, metrics, nameLines, nodeSize, organize, overlaps, placeAll, pullPath, rectAt, reconcile, spacing, trunks, wireRoute,
  type Measure, type NodeContent, type Rect, type Route, type Size,
} from './layout';
import { declutter, factBox, factSize, overviewSizes, partsAt, ruleBox, ruleSize, type Overview, type OverviewFact, type OverviewRule } from './overview';
import { Parts, round, setAttributes, svg } from './paint';
import { Simulation, type Body, type Link } from './physics';
import { Starfield } from './starfield';
import { besideBox, clampBox, clearOf, keepPlace, placeKeeper, revealShift, showsAny, tierOf, View, type Insets, type Tier, type Transform } from './view';
import { focusQuietly } from '../widgets/tooltip';

declare global {
  interface Window {
    /**
     * Read-only snapshots for tests: node positions by key, the view transform,
     * the keys of nodes whose name is cut off although the node is below its
     * maximum width (always empty when sizing is right), and the zoom tier.
     */
    infergoCanvas?: {
      positions(): Record<string, Point>; transform(): Transform; truncated(): string[]; tier(): Tier;
      /** Whether the frame loop is running, the frames it has drawn since the page opened, and each node's offset from its anchor now. */
      motion(): { running: boolean; frames: number; offsets: Record<string, Point> };
    };
  }
}

export const mount: Region = (root, store, shell) => {
  const canvas = new Canvas(root, store, shell);
  window.infergoCanvas = {
    positions: () => canvas.positions(), transform: () => ({ ...canvas.transform }), truncated: () => canvas.truncated(), tier: () => tierOf(canvas.transform.k),
    motion: () => canvas.motion(),
  };
};

const directions: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

/** Distance in screen pixels a press must travel before it moves a node or drags a tile. */
const moveThreshold = 4;

/** Alt with an arrow key moves the focused node this far, in canvas units. */
const nudge = 16;

/** Where the pointer holds a tile's ghost, in canvas units from the new node's top-left corner. */
const grab = { rule: { x: 26, y: 18 }, fact: { x: 18, y: 13 } };

/** Placeholder sizes, for placing one at the centre of the view clear of other nodes. */
const placeholderSize = { rule: { width: 200, height: metrics.rule.height }, fact: { width: 220, height: metrics.fact.height } };

/**
 * Canvas text measurement in the fonts graph.css draws node text in: rule
 * names in --font-sans at 12 px and weight 600, fact names in --font-mono at
 * 12 px, badge counts in --font-sans at 11 px. Cached: each text is measured
 * once per font load.
 */
function canvasMeasure(): Measure {
  const context = document.createElement('canvas').getContext('2d');
  const style = getComputedStyle(document.documentElement);
  const mono = style.getPropertyValue('--font-mono').trim() || 'monospace';
  const sans = style.getPropertyValue('--font-sans').trim() || 'sans-serif';
  const fonts = { rule: `600 12px ${sans}`, fact: `400 12px ${mono}`, badge: `500 11px ${sans}` };
  const cache = new Map<string, number>();
  return (text, font) => {
    const key = `${font}\u0000${text}`;
    let width = cache.get(key);
    if (width === undefined) {
      if (context) { context.font = fonts[font]; width = context.measureText(text).width; }
      else width = Array.from(text).length * 7.2;
      cache.set(key, width);
    }
    return width;
  };
}

/** How long a hovered node's names and wires stay shown after the pointer leaves it for empty canvas, so crossing a gap between a rule and its facts never flickers. */
const hoverLinger = 250;

/** Room kept under a naming form, inside the visible canvas, for the problem line it may show. */
const formProblemRoom = 32;

/** Where the last pan and zoom of a ruleset are remembered in localStorage. */
const viewStorageKey = (state: State) => `infergo.view:${state.model.package}:${state.model.files.map(file => file.path).join(',')}`;

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Whether the mode is Light, where the springs are the calm ones (physics.ts). */
const calmTheme = () => currentTheme() === 'light';

/** One-shot impulses, in canvas units per second, and how far a landing node's shock reaches. */
const impulse = { snap: 340, shock: 380, shockReach: 180 };
/** A node set down on top of another slides at most this far to a free spot: about a rule with its result, and a gap. */
const slideMost = 96;
/** Offsets are drawn to this many screen pixels: see #shown. */
const drawnStep = 1;

/** The first draw in Space: every node starts this share of its distance from the middle further out, at most `spreadMost` units. */
const arrival = { spread: 0.3, spreadMost: 160 };

const onAnchor: Point = { x: 0, y: 0 };

/** How long a new wire and a new node keep the class their one-shot animation runs on, in milliseconds. */
const freshFor = 700;

/** Problems the compiler reported, by node and edge. */
type Findings = {
  counts: Map<string, { errors: number; warnings: number }>;
  /** Edges drawn in --error: on a cycle or carrying a mismatched type. */
  errorEdges: Set<string>;
  pruned: Set<string>;
};

/**
 * Counts each diagnostic on the node it is about: a rule when it names one
 * (every rule of a cycle), else the fact. Wires along a cycle, in either
 * direction the reporter lists it, and reads with a type mismatch are errors.
 */
function gatherFindings(graph: Graph, diagnostics: readonly Diagnostic[], pruned: readonly string[]): Findings {
  const counts = new Map<string, { errors: number; warnings: number }>();
  const errorEdges = new Set<string>();
  const count = (key: string, diagnostic: Diagnostic) => {
    const entry = counts.get(key) ?? { errors: 0, warnings: 0 };
    if (diagnostic.severity === 'error') entry.errors++;
    else entry.warnings++;
    counts.set(key, entry);
  };
  const link = (from: string, to: string) => {
    for (const fact of graph.rules.get(from)?.produces ?? []) {
      if (!graph.rules.get(to)?.reads.some(read => read.name === fact.name)) continue;
      errorEdges.add(edgeKey({ kind: 'produce', rule: from, fact: fact.name }));
      errorEdges.add(edgeKey({ kind: 'read', rule: to, fact: fact.name }));
    }
  };
  for (const diagnostic of diagnostics) {
    const { rule, fact } = diagnostic;
    if (diagnostic.kind === 'cycle') {
      const members = diagnostic.related?.length ? diagnostic.related : rule ? [rule] : [];
      members.forEach((member, index) => {
        const next = members[(index + 1) % members.length]!;
        link(member, next);
        link(next, member);
      });
      for (const member of new Set(members)) if (graph.rules.has(member)) count(ruleKey(member), diagnostic);
      continue;
    }
    if (rule && graph.rules.has(rule)) {
      count(ruleKey(rule), diagnostic);
      if (diagnostic.kind === 'type_mismatch' && fact) errorEdges.add(edgeKey({ kind: 'read', rule, fact }));
    } else if (fact && graph.facts.has(fact)) count(factKey(fact), diagnostic);
  }
  return { counts, errorEdges, pruned: new Set(pruned) };
}

/** The few words a refused drop target shows beside it. The toast and the inspector carry the full sentence. */
function refusalNote(verdict: Verdict, fact: string, rule: string, graph: Graph): string {
  if (verdict.ok) return '';
  switch (verdict.reason) {
    case 'cycle': return 'Would close a cycle';
    case 'reads': return `Already reads ${fact}`;
    case 'produces': return `Produces ${fact}`;
    case 'unsupported': return verdictMessage(verdict, fact, rule, graph);
  }
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

function problemsText(counts: { errors: number; warnings: number } | undefined): string {
  if (!counts) return '';
  return [counts.errors && plural(counts.errors, 'error'), counts.warnings && plural(counts.warnings, 'warning')].filter(Boolean).join(', ');
}

/** A short screen reader label: kind, name, type, and wiring. */
function ruleLabel(graph: Graph, id: string, counts?: { errors: number; warnings: number }): string {
  const rule = graph.rules.get(id)!;
  const produces = rule.produces.map(fact => fact.name).join(', ') || 'nothing';
  const problems = problemsText(counts);
  return `${id}. Reads ${plural(rule.reads.length, 'fact')}, produces ${produces}.${problems ? ` ${problems}.` : ''}`;
}

function factLabel(info: FactInfo, counts?: { errors: number; warnings: number }): string {
  const origin = info.input ? 'input' : info.producers.length ? `from ${info.producers.join(' and ')}` : 'no producer';
  const problems = problemsText(counts);
  return `${info.name}, ${info.type}, ${info.requested ? 'requested output, ' : ''}${origin}. Read by ${plural(info.readers.length, 'rule')}.${problems ? ` ${problems}.` : ''}`;
}

/** A rule's tooltip: its requirement, and its name too when `named`, where the card hides or shortens it. */
function ruleTip(rule: { id: string; requirement?: string }, named: boolean): string | undefined {
  return named ? [rule.id, rule.requirement].filter(Boolean).join(' · ') : rule.requirement || undefined;
}

/** A fact's tooltip: its type and what kind of fact it is, which the pill shows only as an icon; also its name when `named`, in the shapes tier where no name shows. */
function factTip(info: FactInfo, missing: boolean, named: boolean): string {
  const kind = missing ? 'no producer' : info.input ? 'input' : info.requested ? 'requested output' : 'derived';
  return `${named ? `${info.name} · ` : ''}${info.type} · ${kind}`;
}

const keyName = (key: string) => key.slice(key.indexOf(':') + 1);

/** A toolbar tile being dragged: a click past no threshold, else a ghost that follows the pointer. */
type TileDrag = { kind: 'rule' | 'input'; pointerId: number; start: Point; last: Point; moved: boolean; ghost?: HTMLElement; button: HTMLElement };

/** Where a naming form sits: its top-left at canvas point `at` on screen, moved back by `offset` screen pixels. */
type Anchor = { at: Point; offset: Point };

class Canvas {
  #root: HTMLElement;
  #store: Store;
  #shell: Shell;
  #measure = canvasMeasure();

  #viewport = h('div', { class: 'graph-viewport', 'data-drop-zone': 'canvas', tabindex: -1, role: 'group', 'aria-label': 'Rules and facts', 'aria-describedby': 'graph-help' });
  #scene = h('div', { class: 'graph-scene' });
  #svg = svg('svg', { class: 'graph-wires', width: 1, height: 1, 'aria-hidden': 'true' });
  #wireLayer = svg('g');
  #topSvg = svg('svg', { class: 'graph-wires graph-wires-top', width: 1, height: 1, 'aria-hidden': 'true' });
  #topLayer = svg('g');
  #pendingWire = svg('path', { class: 'wire-pending' });
  #nodeLayer = h('div', { class: 'graph-nodes' });
  #overlay = h('div', { class: 'graph-overlay' });
  #chrome = h('div', { class: 'graph-chrome' });
  #note = h('div', { class: 'graph-note', hidden: true, 'aria-hidden': 'true' });
  #toolbar = h('div', { class: 'graph-toolbar', role: 'toolbar', 'aria-label': 'Add to the canvas', 'data-no-pan': true });
  #zoom = h('div', { class: 'graph-zoom', role: 'toolbar', 'aria-label': 'Zoom', 'data-no-pan': true });

  #nodes = new Parts<HTMLDivElement>(this.#nodeLayer, () => h('div'));
  #wires = new Parts<SVGGElement>(this.#wireLayer);
  #topWires = new Parts<SVGGElement>(this.#topLayer);
  /** For each wire, its path and its arrowhead between its two nodes' anchors, and those nodes: what #bend draws. */
  #routes = new Map<string, { route: Route; source: Rect; target: Rect; from: string; to: string; held?: { produce: boolean } }>();
  #minimap = new Minimap(centre => this.#centreOn(centre));
  #sky = new Starfield();

  #view: View;
  #forms: Forms;

  /** True once the saved layout has been read. Nothing is drawn before. */
  #ready = false;
  /** The graph `#positions` were reconciled with. */
  #graph?: Graph;
  /** Top-left corner of every node, by key, in canvas units. */
  #positions = new Map<string, Point>();
  /** Positions of nodes that went away this session. */
  #memory = new Map<string, Point>();
  /** Positions chosen for nodes being created, used when the model that has them arrives. */
  #pending = new Map<string, Point>();
  #sizes = new Map<string, Size>();
  /** True once a layout file exists: from then on, new and renamed nodes are saved too. */
  #arranged = false;
  /** False when the saved layout could not be read, so nothing overwrites it. */
  #canSave = true;
  #saving = false;
  #saveAgain = false;
  #viewOpened = false;
  /** The zoom tier drawn, and the zoom --zoom was last set to. */
  #tier?: Tier;
  #labelZoom?: number;
  /** The pending write of the remembered view. */
  #rememberTimer?: ReturnType<typeof setTimeout>;

  /** The node with the one tab stop (roving focus). */
  #current?: string;
  #hovered?: string;
  /** Clears `#hovered` a moment after the pointer left every node. */
  #hoverTimer?: ReturnType<typeof setTimeout>;
  /** The rule whose facts stay named while the pointer moves on to one of them. */
  #hoverRule?: string;
  #focused?: string;
  /** The fact under a wire pulled from a rule's port. */
  #pullOver?: string;
  /** Fact keys named on demand in the overview tier, and the rules whose wiring shows: see #namedFacts. */
  #named = new Set<string>();
  #showing = new Set<string>();
  /** The looks of the overview tier, decided when the view last settled (see #drawOverview); undefined outside it. */
  #overview?: Overview;
  /** Each node's name width at 12 px in canvas units: a rule's on one line and, with a hump, on two; a fact's. */
  #texts = new Map<string, { one: number; two?: number }>();
  /** Waits for the view and the nodes to settle before deciding the overview's looks and the wires' ends again. */
  #settleTimer?: ReturnType<typeof setTimeout>;
  /** Results docked under or over their rule, from the last full wire drawing. */
  #docked = new Set<string>();
  /** The node focus was on and what it was wired to, kept while a model change may delete it. */
  #leaving?: { key: string; rect: Rect; wired: string[] };
  /** The wire the pointer is on, lit while it stays there. */
  #openWire?: string;
  /** A node to focus and select once a model that has it is drawn. */
  #focusWhenDrawn?: string;
  /** The current Find match, marked with data-find-current. */
  #findCurrent?: string;
  #findings: Findings = { counts: new Map(), errorEdges: new Set(), pruned: new Set() };

  /**
   * A node press: becomes a move past the threshold, else a click that selects.
   * `carried` are the results docked under a pressed rule, which move with it.
   */
  #press?: {
    key: string; pointerId: number; start: Point; last: Point; grab: Point; origin: Point; moved: boolean; element: HTMLElement;
    carried: { key: string; offset: Point; origin: Point }[];
  };
  /** A wire pulled out of a rule's out port. `point` is its end in canvas units, `last` the pointer. */
  #pull?: { rule: string; pointerId: number; start: Point; last: Point; point: Point; moved: boolean };
  #tile?: TileDrag;

  #sim = new Simulation();
  /** The pending frame of the motion loop, the time of the last one, and how many it has drawn. */
  #frame?: number;
  #frameTime?: number;
  #frames = 0;
  /** The nodes the last frame drew away from their anchors: the next frame draws them again, back on them if need be. */
  #adrift = new Set<string>();
  /** True when an anchor moved since the last frame, which then redraws everything that depends on anchors. */
  #anchorsMoved = false;
  /** Moves the view after each frame of a glide, in step with it, until the author moves the view (see #applyTransform). */
  #onFrame?: () => void;
  /** True while `#onFrame` runs, which tells its own view changes from the author's. */
  #following = false;
  /** Wires and nodes that have just appeared, while their one-shot animations run. */
  #fresh = new Set<string>();

  constructor(root: HTMLElement, store: Store, shell: Shell) {
    this.#root = root;
    this.#store = store;
    this.#shell = shell;
    this.#build();
    this.#view = new View(this.#viewport, transform => this.#applyTransform(transform), fitted => {
      this.#zoom.querySelector('[data-action="fit"]')?.setAttribute('aria-pressed', String(fitted));
    });
    this.#forms = new Forms(this.#overlay, store, () => this.#focusCurrent(true));
    this.#view.setGrownBounds(k => this.#grownBounds(k));
    this.#listen();
    store.watch(s => [s.graph, s.check, s.selection, s.held, s.query, s.highlight], () => this.#render());
    store.watch(s => [s.query, s.graph], () => this.#syncFind(), { immediate: false });
    store.watch(s => s.selection, () => this.#revealSelected(), { immediate: false });
    // A fact dropped on a rule selects the rule (store.drop); focus follows it there, wherever the gesture started.
    let aimed: string | undefined;
    store.watch(s => s.held, held => {
      if (held) { aimed = held.over && held.verdict?.ok ? held.over : undefined; return; }
      const target = aimed;
      aimed = undefined;
      const active = document.activeElement;
      if (!target || store.state.selection.rule !== target || (active && active !== document.body && !root.contains(active))) return;
      if (this.#nodes.get(ruleKey(target))) this.#moveTo(ruleKey(target), true);
    }, { immediate: false });
    // After an undo or redo, focus goes to the node it gave back, unless the user has moved on to another region.
    store.onRestore(focus => {
      const key = focus.rule ? ruleKey(focus.rule) : focus.fact ? factKey(focus.fact) : undefined;
      const active = document.activeElement;
      const idle = !active || active === document.body || root.contains(active) || !!document.getElementById('toast-host')?.contains(active);
      if (key && idle && this.#nodes.get(key) && !this.#forms.isOpen) this.#moveTo(key, true);
    });
    // Light has the calm springs; a switch in the middle of a motion changes them at once.
    document.addEventListener('infergo:theme', () => { this.#sim.calm = calmTheme(); });
    document.addEventListener('infergo:find-step', event => this.#syncFind((event as CustomEvent<{ delta: 1 | -1 }>).detail.delta));
    document.addEventListener('infergo:find-close', event => {
      if (!this.#findCurrent || !this.#nodes.get(this.#findCurrent)) return;
      event.preventDefault();
      this.#moveTo(this.#findCurrent);
    });
    new ResizeObserver(() => {
      this.#updateInsets(); this.#openView(); this.#minimap.view(this.#view.transform, this.#view.size); this.#sky.view(this.#view.transform, this.#view.size);
    }).observe(this.#viewport);
    // Names are measured in fonts that may still be loading; measure again once they are in.
    if (document.fonts && document.fonts.status !== 'loaded') {
      void document.fonts.ready.then(() => { this.#measure = canvasMeasure(); this.#render(); });
    }
    void this.#load();
  }

  get transform(): Transform { return this.#view.transform; }

  positions(): Record<string, Point> {
    return Object.fromEntries([...this.#positions].map(([key, at]) => [key, { ...at }]));
  }

  motion(): { running: boolean; frames: number; offsets: Record<string, Point> } {
    const offsets = Object.fromEntries(this.#sim.displaced().map(key => [key, this.#sim.offset(key)!]));
    return { running: this.#frame !== undefined, frames: this.#frames, offsets };
  }

  truncated(): string[] {
    const cut: string[] = [];
    for (const [key, item] of this.#nodes.entries()) {
      const name = item.element.querySelector<HTMLElement>('.node-name');
      const max = key.startsWith('rule:') ? metrics.rule.maxWidth : metrics.fact.maxWidth;
      // A name shortened on purpose below the detail floor (`.shortened`) is not cut off.
      if (name && !item.element.classList.contains('shortened') && name.scrollWidth > name.clientWidth && (this.#sizes.get(key)?.width ?? 0) < max) cut.push(key);
    }
    return cut;
  }

  // ---- Structure ----------------------------------------------------------

  #build() {
    const tile = (kind: 'rule' | 'input', label: string, tip: string, kbd: string) => {
      const button = h('button', {
        type: 'button', class: 'palette-tile', 'data-palette': kind, 'aria-label': tip, 'data-tip': tip, 'data-tip-kbd': kbd, 'aria-keyshortcuts': kbd,
      },
      h('span', { class: `palette-preview palette-${kind}`, 'aria-hidden': 'true' },
        kind === 'rule' ? icon('square-function', 12) : icon('log-in', 10), h('span', { class: 'palette-line' })),
      h('span', { class: 'palette-label', 'aria-hidden': 'true' }, label));
      return button;
    };
    const organize = h('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'data-action': 'organize', 'aria-label': 'Organize', 'data-tip': 'Organize' }, icon('workflow'));
    this.#toolbar.append(tile('rule', 'Rule', 'New rule', 'N'), tile('input', 'Input', 'New input', 'I'), h('span', { class: 'graph-divider', role: 'separator' }), organize);
    const zoomButton = (action: string, name: 'minus' | 'plus' | 'maximize', label: string, kbd: string) =>
      h('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'data-action': action, 'aria-label': label, 'data-tip': label, 'data-tip-kbd': kbd }, icon(name));
    this.#zoom.append(zoomButton('zoom-out', 'minus', 'Zoom out', '-'), zoomButton('zoom-in', 'plus', 'Zoom in', '+'), zoomButton('fit', 'maximize', 'Fit', '0'));
    this.#svg.append(this.#wireLayer);
    this.#topSvg.append(this.#topLayer, this.#pendingWire);
    this.#scene.append(this.#svg, this.#nodeLayer, this.#topSvg);
    this.#overlay.append(this.#note);
    this.#chrome.append(this.#toolbar, this.#zoom, this.#minimap.element);
    this.#viewport.append(this.#sky.element, this.#sky.veil, this.#scene, this.#overlay, this.#chrome);
    this.#root.classList.add('graph');
    this.#root.append(this.#viewport, h('p', { id: 'graph-help', class: 'sr-only' },
      'Arrow keys move between nodes along wires. Alt with an arrow moves the node. Enter opens a rule in the code editor. '
      + 'W picks up a fact, A adds a read, N adds a rule, I adds an input, F2 renames, Delete removes.'));
  }

  #updateInsets() {
    const left = this.#toolbar.offsetLeft + this.#toolbar.offsetWidth + 16;
    const insets: Insets = { top: 24, right: 24, bottom: 24, left: Number.isFinite(left) && left > 16 ? left : 88 };
    this.#view.setInsets(insets);
  }

  #applyTransform({ x, y, k }: Transform) {
    // A view change that is not the glide's own is the author's: the view stops following the glide.
    if (!this.#following) this.#onFrame = undefined;
    this.#scene.style.transform = `translate(${round(x)}px, ${round(y)}px) scale(${round(k * 1000) / 1000})`;
    // The dot grid: a dot every 20 canvas units, every 40 or 80 when that would crowd under 10 px.
    let step = 20 * k;
    while (step < 10) step *= 2;
    this.#viewport.style.backgroundSize = `${round(step)}px ${round(step)}px`;
    this.#viewport.style.backgroundPosition = `${round(x - step / 2)}px ${round(y - step / 2)}px`;
    this.#drawTier(k);
    this.#scheduleSettle();
    this.#forms.reposition();
    this.#drawNote(this.#store.state);
    const size = this.#view?.size ?? { width: this.#viewport.clientWidth, height: this.#viewport.clientHeight };
    this.#minimap.view({ x, y, k }, size);
    this.#sky.view({ x, y, k }, size);
    this.#yieldMinimap();
    if (this.#viewOpened) this.#rememberView();
  }

  /**
   * The zoom tier: `.overview` or `.far` on the viewport, and below the detail
   * floor the one custom property, --zoom, from which graph.css keeps the
   * text, the ports, and the borders at their screen size; also `.no-icons` and `.no-tiles` once the kind
   * icons and the rule's icon tile would be under 10 px, and `.no-controls`
   * once the Edit button and the count badge would be too small to press and
   * read (below 0.8; see partsAt). Each class changes
   * only when the zoom crosses its threshold. Tips name the node in the shapes
   * tier, where no name shows, so a tier change redraws nodes.
   */
  #drawTier(k: number) {
    const tier = tierOf(k);
    if (tier !== 'detail' && this.#labelZoom !== k) {
      this.#labelZoom = k;
      this.#viewport.style.setProperty('--zoom', String(round(k * 1000) / 1000));
    }
    const parts = partsAt(k);
    this.#viewport.classList.toggle('no-icons', tier === 'overview' && !parts.icon);
    this.#viewport.classList.toggle('no-tiles', tier === 'overview' && !parts.tile);
    this.#viewport.classList.toggle('no-controls', tier === 'overview' && !parts.controls);
    if (tier === this.#tier) return;
    this.#tier = tier;
    this.#viewport.classList.toggle('overview', tier === 'overview');
    this.#viewport.classList.toggle('far', tier === 'shapes');
    if (this.#ready) this.#drawNodes(this.#store.state);
  }

  /** Remembers the view for this ruleset a moment after it stops moving. Storage may be unavailable; the page works without it. */
  #rememberView() {
    clearTimeout(this.#rememberTimer);
    this.#rememberTimer = setTimeout(() => {
      try {
        localStorage.setItem(viewStorageKey(this.#store.state), JSON.stringify(this.#view.transform));
      } catch { /* Storage unavailable or full: the next load shows the first view. */ }
    }, 300);
  }

  /** The remembered view for this ruleset, when it still shows at least one node. */
  #rememberedView(): Transform | undefined {
    let saved: unknown;
    try {
      saved = JSON.parse(localStorage.getItem(viewStorageKey(this.#store.state)) ?? 'null');
    } catch {
      return undefined;
    }
    if (!saved || typeof saved !== 'object') return undefined;
    const { x, y, k } = saved as Partial<Transform>;
    if (typeof x !== 'number' || typeof y !== 'number' || typeof k !== 'number') return undefined;
    const transform = { x, y, k: Math.max(0.05, Math.min(2, k)) };
    return showsAny(transform, this.#view.size, this.#rects().values()) ? transform : undefined;
  }

  /** Pans, keeping the zoom, so `centre` (canvas units) is at the middle of the canvas. The minimap's press. */
  #centreOn(centre: Point) {
    const { width, height } = this.#view.size;
    const k = this.#view.transform.k;
    this.#view.set({ x: width / 2 - centre.x * k, y: height / 2 - centre.y * k, k });
  }

  /** Redraws the minimap's nodes, then its outline of the view. */
  #drawMinimap(state: State) {
    const rules: Rect[] = [], facts: Rect[] = [];
    for (const [key, rect] of this.#rects()) (key.startsWith('rule:') ? rules : facts).push(rect);
    const { rule, fact } = state.selection;
    const selected = rule ? this.#rect(ruleKey(rule)) : fact ? this.#rect(factKey(fact)) : undefined;
    this.#minimap.nodes(rules, facts, selected, this.#bounds());
    this.#minimap.view(this.#view.transform, this.#view.size);
  }

  #toScreen(point: Point): Point {
    const { x, y, k } = this.#view.transform;
    return { x: point.x * k + x, y: point.y * k + y };
  }

  #rect(key: string): Rect | undefined {
    const at = this.#positions.get(key);
    const size = this.#sizes.get(key);
    return at && size ? rectAt(at, size) : undefined;
  }

  #rects(): Map<string, Rect> {
    const rects = new Map<string, Rect>();
    for (const key of this.#positions.keys()) {
      const rect = this.#rect(key);
      if (rect) rects.set(key, rect);
    }
    return rects;
  }

  #bounds(): Rect {
    return boundsOf(this.#rects().values()) ?? { x: 0, y: 0, width: 1, height: 1 };
  }

  /**
   * Where node `key` is drawn now: its anchor, plus its offset while the
   * simulation moves it, in steps of `drawnStep` screen pixels, so a node
   * that creeps the last of the way home takes a new place on few frames and
   * its text is never drawn between two pixels.
   */
  #shown(key: string): Point | undefined {
    const at = this.#positions.get(key), drift = this.#drift(key);
    return !at || drift === onAnchor ? at : { x: at.x + drift.x, y: at.y + drift.y };
  }

  /** How far node `key` is drawn from its anchor: `onAnchor` itself when it is on it. */
  #drift(key: string): Point {
    const offset = this.#sim.offset(key);
    if (!offset) return onAnchor;
    const step = drawnStep / this.#view.transform.k;
    return { x: Math.round(offset.x / step) * step, y: Math.round(offset.y / step) * step };
  }

  #shownRect(key: string): Rect | undefined {
    const at = this.#shown(key), size = this.#sizes.get(key);
    return at && size ? rectAt(at, size) : undefined;
  }

  // ---- Positions ----------------------------------------------------------

  async #load() {
    const result = await this.#store.loadLayout();
    const saved = new Map<string, Point>();
    if (result.kind === 'ok') {
      for (const [key, at] of Object.entries(result.value.nodes)) {
        if (Number.isFinite(at.x) && Number.isFinite(at.y)) saved.set(key, { x: at.x, y: at.y });
      }
    } else {
      // Saving now would replace a file we could not read, so nothing is saved this session.
      this.#canSave = false;
      this.#store.notify({ kind: 'error', message: `Positions not loaded: ${result.kind === 'refused' ? result.refusal.message : result.error}` });
    }
    const state = this.#store.state;
    this.#measureAll(state);
    const keys = nodeKeys(state.graph);
    if (saved.size) {
      this.#arranged = true;
      const { positions, memory } = reconcile({ after: state.graph, positions: saved, memory: new Map(), pending: new Map(), sizes: this.#sizes });
      this.#positions = positions;
      this.#memory = memory;
      // Nodes added in the IDE while the editor was closed were just placed; keep them.
      if (keys.some(key => !saved.has(key))) this.#save();
    } else {
      this.#positions = this.#organized(state.graph);
    }
    this.#graph = state.graph;
    this.#ready = true;
    this.#render();
    this.#arrive();
  }

  /**
   * The first layout of a ruleset with no saved positions: dagre's layout of
   * everything, or, if dagre fails, every node placed beside its neighbours,
   * since the page needs some position for each node to draw at all.
   */
  #organized(graph: Graph): Map<string, Point> {
    try {
      return organize(graph, this.#sizes);
    } catch (error) {
      console.error('Organize failed', error);
      return placeAll(graph, nodeKeys(graph), new Map(), this.#sizes);
    }
  }

  // Positions for a new model: see reconcile in layout.ts.
  #settle(graph: Graph) {
    const { positions, memory, changed } = reconcile({
      before: this.#graph, after: graph, positions: this.#positions, memory: this.#memory, pending: this.#pending, sizes: this.#sizes,
    });
    // A node the author just placed lands; a wire that appears between two nodes already here snaps them together.
    const landed = [...this.#pending.keys()].filter(key => positions.has(key) && !this.#positions.has(key));
    const before = this.#graph;
    const had = new Set(before?.edges.map(edgeKey));
    const joined = before ? graph.edges.filter(edge => !had.has(edgeKey(edge)) && this.#positions.has(ruleKey(edge.rule)) && this.#positions.has(factKey(edge.fact))) : [];
    for (const key of positions.keys()) this.#pending.delete(key);
    this.#positions = positions;
    this.#memory = memory;
    this.#graph = graph;
    if (changed && this.#arranged) this.#save();
    this.#syncWorld();
    // An undo or an edit in the IDE may bring many wires at once; only a wire or two reads as a snap.
    if (joined.length <= 2) for (const edge of joined) this.#snap(edge);
    for (const key of landed) this.#land(key);
  }

  /** Saves every position, so the file always describes what is on screen. A save requested during one runs after it. */
  #save() {
    if (!this.#canSave) return;
    this.#arranged = true;
    if (this.#saving) { this.#saveAgain = true; return; }
    this.#saving = true;
    const nodes: Layout['nodes'] = {};
    for (const key of [...this.#positions.keys()].sort()) {
      const at = this.#positions.get(key)!;
      nodes[key] = { x: Math.round(at.x), y: Math.round(at.y) };
    }
    void this.#store.saveLayout({ version: 1, nodes }).finally(() => {
      this.#saving = false;
      if (this.#saveAgain) { this.#saveAgain = false; this.#save(); }
    });
  }

  // ---- Motion -------------------------------------------------------------

  /** Whether the canvas may move by itself: never under prefers-reduced-motion. */
  #lively(): boolean { return !reducedMotion(); }

  /**
   * Gives the simulation the bodies and wires of the graph as it is anchored
   * now: a rule and the results docked under it are one body, every other
   * fact its own, and the nodes of a move under way are the held body, at
   * the anchors they were picked up from. Called whenever an anchor, a size,
   * or the model changes, and when a move starts or ends.
   */
  #syncWorld() {
    const graph = this.#store.state.graph;
    const rects = this.#rects();
    const press = this.#press?.moved ? this.#press : undefined;
    const sized = (key: string, at: Point) => { const size = this.#sizes.get(key); if (size) rects.set(key, rectAt(at, size)); };
    if (press) {
      sized(press.key, press.origin);
      for (const result of press.carried) sized(result.key, result.origin);
    }
    const bodies: Body[] = [];
    const bodyOf = new Map<string, number>();
    const add = (keys: string[]) => {
      const rect = boundsOf(keys.flatMap(key => rects.get(key) ?? []));
      if (!rect) return;
      for (const key of keys) bodyOf.set(key, bodies.length);
      bodies.push({ keys, rect });
    };
    if (press) add([press.key, ...press.carried.map(result => result.key)]);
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
    this.#sim.setWorld(bodies, [...links.values()], press ? 0 : -1);
    if (press) this.#sim.drag({ x: (this.#positions.get(press.key)?.x ?? press.origin.x) - press.origin.x, y: (this.#positions.get(press.key)?.y ?? press.origin.y) - press.origin.y });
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
    if (this.#anchorsMoved) this.#drawPositions();
    else this.#drawMotion();
    // A glide of the view (Fit, a reveal) is the author's too, and following would cut it short.
    if (this.#view.gliding) this.#onFrame = undefined;
    this.#following = true;
    this.#onFrame?.();
    this.#following = false;
    if (awake) { this.#frame = requestAnimationFrame(next => this.#tick(next)); return; }
    this.#frame = undefined;
    this.#onFrame = undefined;
    // A glide moved every node on its own; at rest they are bodies again, and the wires take their routes.
    if (gliding) { this.#syncWorld(); this.#drawWires(this.#store.state); }
  }

  /** Redraws the nodes the simulation has moved since they were last drawn, and the wires at their ports. */
  #drawMotion() {
    const adrift = new Set(this.#sim.displaced());
    const changed = new Set<string>();
    for (const key of new Set([...adrift, ...this.#adrift])) {
      const element = this.#nodes.get(key);
      if (element && this.#place(element, key)) changed.add(key);
    }
    this.#adrift = adrift;
    if (!changed.size) return;
    const state = this.#store.state;
    for (const [key, route] of this.#routes) if (changed.has(route.from) || changed.has(route.to)) this.#bend(key);
    this.#drawWireStates(state);
    this.#drawPending(state);
    this.#drawNote(state);
  }

  /**
   * Makes `target` the anchors of its nodes and glides each node there from
   * where it is drawn now, all in step.
   * `frame` runs after every frame, so the view can move in step. Under
   * reduced motion the nodes are there at once. The anchors are final when
   * this returns, so the caller may save them.
   */
  #glideTo(target: ReadonlyMap<string, Point>, frame?: () => void) {
    const from = new Map<string, Point>();
    for (const key of this.#positions.keys()) from.set(key, this.#shown(key)!);
    for (const [key, at] of target) if (this.#positions.has(key)) this.#positions.set(key, at);
    this.#view.setBounds(this.#bounds());
    if (this.#lively()) this.#startGlide(from);
    else this.#sim.rest();
    this.#onFrame = this.#sim.awake ? frame : undefined;
    if (!this.#sim.awake) {
      // Nothing to glide: the nodes are on their new anchors already.
      this.#syncWorld();
      this.#drawPositions();
      frame?.();
    }
    this.#wake();
  }

  /** Glides every node from where `from` has it to its anchor, all in step. */
  #startGlide(from: ReadonlyMap<string, Point>) {
    const offsets = new Map<string, Point>();
    for (const [key, at] of this.#positions) {
      const was = from.get(key) ?? at;
      offsets.set(key, { x: was.x - at.x, y: was.y - at.y });
    }
    this.#sim.glide(offsets);
    this.#drawPositions();
  }

  /** The first draw in Space: the graph fades in as it gathers from a spread about its middle. Light draws it in place. */
  #arrive() {
    if (!this.#lively() || this.#sim.calm || !this.#positions.size) return;
    this.#scene.classList.add('arriving');
    setTimeout(() => this.#scene.classList.remove('arriving'), freshFor);
    const bounds = this.#bounds();
    const middle = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const from = new Map<string, Point>();
    for (const [key, rect] of this.#rects()) {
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
  #snap(edge: Edge) {
    this.#freshen(edgeKey(edge));
    const rule = this.#rect(ruleKey(edge.rule)), fact = this.#rect(factKey(edge.fact));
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
    const d = this.#wires.get(key)?.querySelector('.wire-line')?.getAttribute('d');
    if (!d || !CSS.supports('offset-path', 'path("M0 0")')) return;
    const spark = svg('g', { class: 'wire-spark' });
    spark.append(svg('circle', { class: 'spark-halo', r: 9 }), svg('circle', { r: 3 }));
    spark.style.setProperty('offset-path', `path("${d}")`);
    spark.addEventListener('animationend', () => spark.remove());
    this.#topSvg.append(spark);
  }

  /**
   * A node that has just been placed is lit for a moment. In Space it also
   * pops in, sends one ripple outward, and pushes the nodes around it away
   * for a moment.
   */
  #land(key: string) {
    this.#freshen(key);
    const rect = this.#rect(key);
    if (!rect || !this.#lively() || this.#sim.calm) return;
    const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const ripple = h('div', { class: 'graph-ripple', 'aria-hidden': 'true' });
    const reach = { width: rect.width + 48, height: rect.height + 48 };
    // `translate`, not `transform`: the ripple's keyframes animate `scale`, which applies after `translate` and before `transform`.
    ripple.style.cssText = `width:${round(reach.width)}px;height:${round(reach.height)}px;translate:${round(centre.x - reach.width / 2)}px ${round(centre.y - reach.height / 2)}px`;
    ripple.addEventListener('animationend', () => ripple.remove());
    this.#nodeLayer.before(ripple);
    // The pop is added to the node's own transform, which places it and keeps moving it while the pop plays.
    requestAnimationFrame(() => this.#nodes.get(key)?.animate(
      [{ transform: 'scale(0.8)' }, { transform: 'scale(1.06)', offset: 0.6 }, { transform: 'scale(1)' }],
      { duration: 320, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', composite: 'add' },
    ));
    // The results docked under a new rule are part of it: they do not push it.
    const own = new Set([key, ...(key.startsWith('rule:') ? dockedResults(this.#store.state.graph, keyName(key), this.#rects()) : [])]);
    for (const [other, box] of this.#rects()) {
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
      this.#nodes.get(key)?.classList.remove('fresh');
      this.#drawWireStates(this.#store.state);
    }, freshFor);
  }

  /**
   * Lays everything out again at the same zoom. The selected node, else the
   * node nearest the middle of the view, stays where it is on screen while
   * the others glide around it; with no node in view, the first view follows.
   * Its Undo puts back the positions and the view from before.
   */
  #organize() {
    const state = this.#store.state;
    const before = new Map(this.#positions);
    const viewBefore = this.#view.transform;
    let after: Map<string, Point>;
    try {
      after = organize(state.graph, this.#sizes);
    } catch (error) {
      // Nothing moved, and the toast says so: a fallback layout under an "Organized" toast would hide the failure.
      console.error('Organize failed', error);
      this.#store.notify({ kind: 'error', message: 'Organize failed' });
      return;
    }
    const { rule, fact } = state.selection;
    const keeper = placeKeeper(this.#rects(), viewBefore, this.#uncovered(), rule ? ruleKey(rule) : fact ? factKey(fact) : undefined);
    const from = keeper && this.#shown(keeper);
    this.#glideTo(after, from ? () => this.#view.set(keepPlace(viewBefore, from, this.#shown(keeper!) ?? from)) : undefined);
    // The anchors are the new layout already, whatever the glide still has to draw.
    this.#save();
    if (!from) this.#view.open([...this.#rects().values()], true);
    this.#store.notify({
      kind: 'info', message: 'Organized',
      action: {
        label: 'Undo',
        run: () => {
          this.#glideTo(before);
          this.#save();
          this.#view.glideTo(viewBefore);
        },
      },
    });
  }

  // ---- Render -------------------------------------------------------------

  #measureAll(state: State) {
    this.#findings = gatherFindings(state.graph, state.check?.diagnostics ?? [], state.check?.pruned ?? []);
    const sizes = new Map<string, Size>();
    const problems = (key: string) => {
      const counts = this.#findings.counts.get(key);
      return counts ? counts.errors + counts.warnings : 0;
    };
    const texts = new Map<string, { one: number; two?: number }>();
    for (const id of state.graph.rules.keys()) {
      const content: NodeContent = { kind: 'rule', name: id, problems: problems(ruleKey(id)) };
      sizes.set(ruleKey(id), nodeSize(content, this.#measure));
      const lines = nameLines(id);
      texts.set(ruleKey(id), { one: this.#measure(id, 'rule'), ...(lines[1] ? { two: Math.max(...lines.map(line => this.#measure(line, 'rule'))) } : {}) });
    }
    for (const info of state.graph.facts.values()) {
      const content: NodeContent = { kind: 'fact', name: info.name, problems: problems(factKey(info.name)) };
      sizes.set(factKey(info.name), nodeSize(content, this.#measure));
      texts.set(factKey(info.name), { one: this.#measure(info.name, 'fact') });
    }
    this.#sizes = sizes;
    this.#texts = texts;
  }

  #render() {
    if (!this.#ready) return;
    const state = this.#store.state;
    if (state.graph !== this.#graph) {
      // Measured before the new sizes replace the old: the focused node may be one the new model deletes.
      const current = this.#current, rect = current ? this.#rect(current) : undefined;
      this.#leaving = current && rect && this.#graph ? { key: current, rect, wired: wiredTo(this.#graph, current) } : undefined;
    }
    this.#measureAll(state);
    if (state.graph !== this.#graph) this.#settle(state.graph);
    // Sizes follow the findings, and bodies follow sizes. A glide keeps its own bodies until it ends.
    else if (!this.#sim.gliding) this.#syncWorld();
    const focusedInside = this.#nodeLayer.contains(document.activeElement);
    this.#settleCurrent(state);
    this.#drawNodes(state);
    this.#drawWires(state);
    this.#drawPending(state);
    this.#drawNote(state);
    this.#syncTabStops();
    this.#view.setBounds(this.#bounds());
    this.#openView();
    this.#drawMinimap(state);
    this.#scheduleSettle();
    const waiting = this.#focusWhenDrawn;
    if (waiting && this.#nodes.get(waiting)) {
      this.#focusWhenDrawn = undefined;
      this.#store.select(waiting.startsWith('rule:') ? { rule: keyName(waiting) } : { fact: keyName(waiting) });
      this.#moveTo(waiting, true);
    } else if (focusedInside && !this.#nodeLayer.contains(document.activeElement) && !this.#forms.isOpen) {
      // The focused node went away (deleted): focus moves to the node that replaced it.
      this.#focusCurrent(true);
    }
    this.#yieldMinimap();
  }

  // The first view, once there is something to show and the canvas has a size.
  #openView() {
    if (this.#viewOpened || !this.#ready || !this.#viewport.clientWidth || !this.#viewport.clientHeight) return;
    this.#viewOpened = true;
    this.#updateInsets();
    this.#view.setBounds(this.#bounds());
    const remembered = this.#rememberedView();
    if (remembered) this.#view.set(remembered);
    else this.#view.open([...this.#rects().values()]);
  }

  // The roving focus must name a node that still exists. When the node it
  // named was deleted: the selected node, else its nearest neighbour along a
  // wire that is left, else the nearest node.
  #settleCurrent(state: State) {
    if (this.#current && this.#positions.has(this.#current)) return;
    const { rule, fact } = state.selection;
    const selected = rule ? ruleKey(rule) : fact ? factKey(fact) : undefined;
    const leaving = this.#leaving?.key === this.#current ? this.#leaving : undefined;
    this.#current = selected && this.#positions.has(selected) ? selected
      : leaving ? nearestRemaining(leaving.rect, leaving.wired, this.#rects()) ?? nodeKeys(state.graph)[0]
      : nodeKeys(state.graph)[0];
  }

  /** The node whose wires are lit: hovered, else focused, else the fact lit elsewhere. */
  #litKey(state: State): string | undefined {
    return this.#hovered ?? this.#focused ?? (state.highlight ? factKey(state.highlight) : undefined);
  }

  /**
   * What the overview tier names on demand: a fact hovered, focused,
   * selected, held, under a pulled wire, or matching Find, and the facts a
   * hovered, focused, or selected rule reads and produces; and those rules,
   * which paint above their facts. A fact named for its own sake always shows
   * its whole name, above its neighbours. A fact named for a rule's sake does
   * only where the whole name has room (#roomForName), so naming a rule's
   * facts never lays one name over another node. The rule hovered last keeps
   * its facts named while the pointer moves on to one of them. While a wire is
   * pulled only the fact it carries and the fact under it are named, so the
   * targets stay clear.
   */
  #namedFacts(state: State): { named: Set<string>; showing: Set<string> } {
    const named = new Set<string>(), showing = new Set<string>();
    const wired = new Set<string>();
    const show = (key: string | undefined, withWired: boolean) => {
      if (!key) return;
      if (key.startsWith('fact:')) { named.add(key); return; }
      if (!withWired) return;
      const rule = state.graph.rules.get(keyName(key));
      if (!rule) return;
      showing.add(key);
      for (const fact of [...rule.reads, ...rule.produces]) wired.add(factKey(fact.name));
    };
    const pulling = !!state.held || !!this.#pull?.moved;
    show(this.#hovered, !pulling);
    show(this.#hoverRule, !pulling);
    show(this.#focused, !pulling);
    const { rule, fact } = state.selection;
    show(rule ? ruleKey(rule) : fact ? factKey(fact) : undefined, !pulling);
    show(heldKey(state), false);
    show(this.#pullOver, false);
    show(this.#findCurrent, false);
    if (state.query) for (const info of state.graph.facts.values()) if (matchesQuery(state, info.name)) named.add(factKey(info.name));
    const taken: Rect[] = [];
    for (const key of wired) if (!named.has(key) && this.#roomForName(key, taken)) named.add(key);
    return { named, showing };
  }

  /**
   * Whether the fact `key` can show its whole name in the overview without its
   * grown pill touching another node as drawn at rest, or one of the pills in
   * `taken`, which it then joins. Outside the overview every name has room.
   */
  #roomForName(key: string, taken: Rect[]): boolean {
    const overview = this.#overview;
    const look = overview?.facts.get(key), rect = this.#rects().get(key);
    if (!overview || !look || !rect) return true;
    const size = factSize(rect, this.#texts.get(key)?.one ?? 0, overview.k);
    const box = factBox(rect, size, look.side, look.push, look.dock);
    const margin = overviewSizes.gap / overview.k;
    for (const [other, drawn] of overview.boxes) if (other !== key && overlaps(box, drawn, margin)) return false;
    if (taken.some(pill => overlaps(box, pill, margin))) return false;
    taken.push(box);
    return true;
  }

  /**
   * Puts `named` on the facts and `showing` on the rules #namedFacts returns,
   * touching only the nodes that change. In the overview tier a fact named or
   * unnamed changes its box, so the wires at its ports follow.
   */
  #drawNames(state: State) {
    const { named, showing } = this.#namedFacts(state);
    const changed = new Set<string>();
    const toggle = (before: Set<string>, after: Set<string>, name: string) => {
      for (const key of before) if (!after.has(key)) { this.#nodes.get(key)?.classList.remove(name); changed.add(key); }
      for (const key of after) if (!before.has(key)) { this.#nodes.get(key)?.classList.add(name); changed.add(key); }
    };
    toggle(this.#named, named, 'named');
    toggle(this.#showing, showing, 'showing');
    this.#named = named;
    this.#showing = showing;
    // A fact named at rest keeps its box when named on demand, unless its name at rest is shortened.
    const grown = [...changed].filter(key => {
      const look = this.#overview?.facts.get(key);
      return key.startsWith('fact:') && (!look?.rest || look.text !== undefined);
    });
    if (this.#overview && grown.length) this.#drawWires(state, new Set(grown));
  }

  /**
   * The graph's bounds as drawn at zoom `k`: below the detail floor, rule
   * cards grow to hold their names, which Fit must keep in view too.
   */
  #grownBounds(k: number): Rect {
    const bounds = this.#bounds();
    if (tierOf(k) !== 'overview') return bounds;
    const rules: OverviewRule[] = [];
    for (const [key, rect] of this.#rects()) {
      if (key.startsWith('rule:')) rules.push({ key, rect, text: this.#texts.get(key) ?? { one: 0 }, docked: [] });
    }
    return boundsOf([bounds, ...declutter(rules, [], k).boxes.values()]) ?? bounds;
  }

  /**
   * Decides the overview's looks and cuts the wires' resting ends again once
   * the view and the nodes have stood still for a moment, never on every frame
   * of a zoom, a pan, or a move.
   */
  #scheduleSettle() {
    clearTimeout(this.#settleTimer);
    this.#settleTimer = setTimeout(() => this.#onSettled(), 150);
  }

  #onSettled() {
    if (!this.#ready) return;
    const k = this.#view.transform.k;
    const overview = this.#tier === 'overview' ? this.#decideOverview(k) : undefined;
    const changed = this.#setOverview(overview);
    // Facts named for a rule's sake were given room against the looks before these; choose them again.
    if (changed) this.#drawNames(this.#store.state);
    if (changed) this.#drawWires(this.#store.state);
    this.#yieldMinimap();
  }

  /**
   * The overview's looks at zoom `k` (see declutter in overview.ts): every rule
   * on one line or two, growing up or down; the facts named at rest where their
   * grown pill fits, by priority: inputs, then requested outputs, then facts
   * away from their producer, then docked results. They depend on the zoom and
   * the nodes only, never on the pan.
   */
  #decideOverview(k: number): Overview {
    const graph = this.#store.state.graph;
    const rects = this.#rects();
    const docked = new Map<string, 'under' | 'over'>();
    const rules: OverviewRule[] = [];
    for (const id of graph.rules.keys()) {
      const key = ruleKey(id), rect = rects.get(key);
      if (!rect) continue;
      const results = dockedResults(graph, id, rects);
      for (const result of results) docked.set(result, rects.get(result)!.y >= rect.y + rect.height ? 'under' : 'over');
      rules.push({ key, rect, text: this.#texts.get(key) ?? { one: 0 }, docked: results, ...this.#wiring(key, rects, results) });
    }
    const facts: OverviewFact[] = [];
    for (const info of graph.facts.values()) {
      const key = factKey(info.name), rect = rects.get(key);
      if (!rect) continue;
      const dock = docked.get(key);
      facts.push({
        key, rect, text: this.#texts.get(key)?.one ?? 0, chars: info.name.length, side: dock ? 'right' : 'left',
        priority: info.input ? 0 : info.requested ? 1 : dock ? 3 : 2, ...(dock ? { dock } : {}), ...this.#wiring(key, rects, []),
      });
    }
    return declutter(rules, facts, k);
  }

  /**
   * The nodes wired to `key` by forward wires, before and after it in the
   * flow: growing past them would turn a wire backwards. A rule's `docked`
   * results hang off its trunk and do not count.
   */
  #wiring(key: string, rects: ReadonlyMap<string, Rect>, docked: readonly string[]): { before: string[]; after: string[] } {
    const graph = this.#store.state.graph;
    const rect = rects.get(key)!;
    const before: string[] = [], after: string[] = [];
    for (const edge of graph.edges) {
      const rule = ruleKey(edge.rule), fact = factKey(edge.fact);
      const [from, to] = edge.kind === 'produce' ? [rule, fact] : [fact, rule];
      if (docked.includes(to) || (edge.kind === 'produce' && dockedResults(graph, edge.rule, rects).includes(fact))) continue;
      const other = key === from ? to : key === to ? from : undefined;
      const otherRect = other ? rects.get(other) : undefined;
      if (!other || !otherRect) continue;
      if (key === from && otherRect.x >= rect.x + rect.width) after.push(other);
      if (key === to && otherRect.x + otherRect.width <= rect.x) before.push(other);
    }
    return { before, after };
  }

  /**
   * Draws the overview's looks: `.two-lines`, --lines, --lift and --pad on rules;
   * `.rest`, `.grow-right`, `.dock-*`, and, on a docked result, its rule's
   * --lines and --rule-pad and --push-f on facts. Touches only what changes. Returns whether any node's
   * box changed. Undefined clears them, outside the overview tier.
   */
  #setOverview(overview: Overview | undefined): boolean {
    const before = this.#overview;
    this.#overview = overview;
    let changed = !!before !== !!overview || (!!before && !!overview && before.k !== overview.k);
    const property = (element: HTMLElement, name: string, value: string | undefined) => {
      if (element.style.getPropertyValue(name) === (value ?? '')) return;
      if (value === undefined) element.style.removeProperty(name);
      else element.style.setProperty(name, value);
      changed = true;
    };
    const ruleOf = new Map<string, string>();
    for (const id of this.#store.state.graph.rules.keys()) {
      for (const result of dockedResults(this.#store.state.graph, id, this.#rects())) ruleOf.set(result, ruleKey(id));
    }
    for (const [key, item] of this.#nodes.entries()) {
      const element = item.element;
      if (key.startsWith('rule:')) {
        const look = overview?.rules.get(key);
        if (element.classList.contains('two-lines') !== (look?.lines === 2)) { element.classList.toggle('two-lines', look?.lines === 2); changed = true; }
        property(element, '--lines', look ? String(look.lines) : undefined);
        property(element, '--lift', look?.lift ? String(look.lift) : undefined);
        property(element, '--pad', look?.tight ? `${overviewSizes.tight}px` : undefined);
        property(element, '--t-short', look?.text === undefined ? undefined : `${round(look.text)}px`);
        if (element.classList.contains('shortened') !== (look?.text !== undefined)) {
          element.classList.toggle('shortened', look?.text !== undefined);
          // A shortened name is whole in the tooltip.
          const rule = this.#store.state.graph.rules.get(keyName(key));
          const tip = rule && ruleTip(rule, look?.text !== undefined || this.#tier === 'shapes');
          if (tip) element.dataset.tip = tip;
          else delete element.dataset.tip;
          changed = true;
        }
        continue;
      }
      const look = overview?.facts.get(key);
      if (element.classList.contains('rest') !== !!look?.rest) { element.classList.toggle('rest', !!look?.rest); changed = true; }
      property(element, '--t-short', look?.text === undefined ? undefined : `${round(look.text)}px`);
      if (element.classList.contains('shortened') !== (look?.text !== undefined)) { element.classList.toggle('shortened', look?.text !== undefined); changed = true; }
      if (element.classList.contains('grow-right') !== (look?.side === 'right')) { element.classList.toggle('grow-right', look?.side === 'right'); changed = true; }
      for (const dock of ['under', 'over'] as const) {
        if (element.classList.contains(`dock-${dock}`) !== (look?.dock === dock)) { element.classList.toggle(`dock-${dock}`, look?.dock === dock); changed = true; }
      }
      const rule = look?.push ? ruleOf.get(key) : undefined;
      const ruleLook = rule ? overview?.rules.get(rule) : undefined;
      const ruleRect = rule ? this.#rect(rule) : undefined, rect = this.#rect(key);
      const share = ruleLook && ruleRect && rect ? (rect.y >= ruleRect.y + ruleRect.height ? 1 - ruleLook.lift : -ruleLook.lift) : 0;
      property(element, '--lines', share && ruleLook ? String(ruleLook.lines) : undefined);
      property(element, '--rule-pad', share && ruleLook?.tight ? `${overviewSizes.tight}px` : undefined);
      property(element, '--push-f', share ? String(share) : undefined);
    }
    return changed;
  }

  /**
   * The box node `key` draws, in canvas units: its place and detail size, or
   * in the overview tier the box overview.ts computes for its look at the zoom
   * the looks were decided for, a fact named on demand grown on its side.
   * Wires run between these boxes.
   */
  #drawnRect(key: string, rect: Rect | undefined = this.#rect(key)): Rect | undefined {
    const overview = this.#overview;
    if (!rect || !overview) return rect;
    const { k } = overview;
    const text = this.#texts.get(key);
    if (key.startsWith('rule:')) {
      const look = overview.rules.get(key);
      if (!look || !text) return rect;
      const shown = look.text ?? (look.lines === 2 ? text.two ?? text.one : text.one);
      return ruleBox(rect, ruleSize(rect, shown, look.lines, k, undefined, look.tight ? overviewSizes.tight : overviewSizes.pad), look.lift);
    }
    const look = overview.facts.get(key);
    if (!look) return rect;
    // Named on demand, the name is whole; at rest it may be shortened.
    const shown = this.#named.has(key) ? text?.one : look.rest ? look.text ?? text?.one : undefined;
    return factBox(rect, shown !== undefined ? factSize(rect, shown, k) : rect, look.side, look.push, look.dock);
  }

  /** The pointer is over node `key`, or over no node. Leaving every node lingers a moment before it counts. */
  #hover(key: string | undefined) {
    clearTimeout(this.#hoverTimer);
    if (!key && this.#hovered) {
      this.#hoverTimer = setTimeout(() => this.#setHovered(undefined), hoverLinger);
      return;
    }
    this.#setHovered(key);
  }

  #setHovered(key: string | undefined) {
    if (key === this.#hovered) return;
    this.#hovered = key;
    // The rule's facts stay named while the pointer moves on to one of them, and only then.
    if (key?.startsWith('rule:')) this.#hoverRule = key;
    else if (!key || !this.#hoverRule || !wiredTo(this.#store.state.graph, this.#hoverRule).includes(key)) this.#hoverRule = undefined;
    const state = this.#store.state;
    this.#drawWireStates(state);
    this.#drawNames(state);
  }

  #drawNodes(state: State) {
    const { graph, held, selection } = state;
    const findings = this.#findings;
    const heldSource = held ? factKey(held.fact.name) : undefined;
    this.#nodes.begin();
    for (const rule of graph.rules.values()) {
      const key = ruleKey(rule.id);
      const element = this.#nodes.part(key, 'rule', node => this.#buildRule(node));
      const counts = findings.counts.get(key);
      const verdict = held?.verdicts.get(rule.id);
      const aimed = held?.over === rule.id ? held.verdict : undefined;
      const matches = matchesQuery(state, rule.id);
      element.className = ['node', 'node-rule',
        selection.rule === rule.id && 'selected',
        held && verdict?.ok && !aimed && 'valid',
        aimed && (aimed.ok ? 'aimed' : 'refused'),
        held && !verdict?.ok && !aimed && 'dim',
        !held && !matches && 'dim',
        counts?.errors ? 'has-error' : counts?.warnings ? 'has-warning' : '',
        findings.pruned.has(rule.id) && 'pruned',
        this.#isMoving(key) && 'moving',
        this.#fresh.has(key) && 'fresh',
        this.#showing.has(key) && 'showing',
        this.#overview?.rules.get(key)?.lines === 2 && 'two-lines',
        this.#overview?.rules.get(key)?.text !== undefined && 'shortened',
      ].filter(Boolean).join(' ');
      // While the name is hidden or shortened, the tooltip names the rule.
      const named = this.#tier === 'shapes' || this.#overview?.rules.get(key)?.text !== undefined;
      setAttributes(element, {
        'data-node': key, 'data-rule': rule.id, 'data-drop-rule': rule.id, role: 'group', 'aria-roledescription': 'rule',
        'aria-label': ruleLabel(graph, rule.id, counts),
        'data-tip': ruleTip(rule, named), 'data-tip-side': 'above',
        'aria-keyshortcuts': 'Enter W A F2 Delete', 'aria-current': selection.rule === rule.id ? 'true' : undefined,
      });
      this.#drawName(element.querySelector<HTMLElement>('.node-name')!, rule.id);
      this.#drawCount(element, counts);
      const edit = element.querySelector('[data-action="edit"]')!;
      setAttributes(edit, { 'aria-label': `Edit ${rule.id} in the code editor` });
      this.#place(element, key);
    }
    for (const info of graph.facts.values()) {
      const key = factKey(info.name);
      const kind = factKind(info);
      const missing = !info.input && !info.producers.length;
      const element = this.#nodes.part(key, `fact:${kind}:${missing}`, node => this.#buildFact(node, kind, missing));
      const counts = findings.counts.get(key);
      const matches = matchesQuery(state, info.name);
      const lit = state.highlight === info.name;
      element.className = ['node', 'node-fact', `kind-${kind}`,
        missing && 'no-producer',
        selection.fact === info.name && 'selected',
        heldSource === key && 'source',
        held && heldSource !== key && 'dim',
        !held && !matches && 'dim',
        lit && 'lit',
        counts?.errors ? 'has-error' : counts?.warnings ? 'has-warning' : '',
        this.#isMoving(key) && 'moving',
        this.#fresh.has(key) && 'fresh',
        this.#named.has(key) && 'named',
        this.#overview?.facts.get(key)?.rest && 'rest',
        this.#overview?.facts.get(key)?.text !== undefined && 'shortened',
        this.#overview?.facts.get(key)?.side === 'right' && 'grow-right',
        this.#overview?.facts.get(key)?.dock && `dock-${this.#overview.facts.get(key)!.dock}`,
      ].filter(Boolean).join(' ');
      setAttributes(element, {
        'data-node': key, 'data-fact': info.name, 'data-kind': kind, role: 'group', 'aria-roledescription': 'fact',
        'aria-label': factLabel(info, counts), 'data-tip': factTip(info, missing, this.#tier === 'shapes'), 'aria-keyshortcuts': 'W F2 Delete',
        'aria-current': selection.fact === info.name ? 'true' : undefined,
      });
      setText(element.querySelector('.node-name')!, info.name);
      this.#drawBadge(element, counts);
      this.#place(element, key);
    }
    this.#nodes.end();
    this.#drawNames(state);
  }

  // A rule card: the icon tile, the name, the overview label, the problem
  // count as a badge on the top-left corner, the Edit button on the top edge
  // near the right end, and the ports.
  #buildRule(node: HTMLDivElement) {
    const edit = h('button', { type: 'button', class: 'btn btn-outline btn-icon btn-sm node-edit', 'data-action': 'edit', 'data-tip': 'Edit', 'data-tip-side': 'above', tabindex: -1 }, icon('square-pen'));
    node.replaceChildren(
      h('span', { class: 'node-tile', 'aria-hidden': 'true' }, icon('square-function', 14)),
      h('span', { class: 'node-name' }),
      h('span', { class: 'badge node-count', hidden: true, 'aria-hidden': 'true' }),
      edit,
      h('span', { class: 'port port-in', 'data-port': 'in', 'aria-hidden': 'true' }),
      h('span', { class: 'port port-out', 'data-port': 'out', 'aria-hidden': 'true' }),
    );
  }

  #buildFact(node: HTMLDivElement, kind: 'input' | 'derived' | 'output', missing: boolean) {
    const glyph = missing ? 'circle-alert' : kind === 'input' ? 'log-in' : kind === 'output' ? 'flag' : 'circle-dot';
    const ports = [h('span', { class: 'port port-out', 'data-port': 'out', 'aria-hidden': 'true' })];
    if (kind !== 'input') ports.unshift(h('span', { class: 'port port-in', 'data-port': 'in', 'aria-hidden': 'true' }));
    node.replaceChildren(
      h('span', { class: 'node-icon', 'aria-hidden': 'true' }, icon(glyph, 14)),
      h('span', { class: 'node-name' }),
      h('span', { class: 'badge node-badge', hidden: true, 'aria-hidden': 'true' }),
      ...ports,
    );
  }

  /** A rule's problem count, a badge on the card's top-left corner that takes no width. */
  #drawCount(element: HTMLElement, counts: { errors: number; warnings: number } | undefined) {
    const badge = element.querySelector<HTMLElement>('.node-count')!;
    const total = counts ? counts.errors + counts.warnings : 0;
    badge.hidden = !total;
    const className = `badge node-count ${counts?.errors ? 'badge-error' : 'badge-warning'}`;
    if (badge.className !== className) badge.className = className;
    setText(badge, total ? String(total) : '');
  }

  /** A rule's name as its camel-case parts (nameLines), which graph.css stacks in two lines with `.two-lines`. */
  #drawName(name: HTMLElement, id: string) {
    if (name.dataset.name === id) return;
    name.dataset.name = id;
    name.replaceChildren(...nameLines(id).map(part => h('span', { class: 'name-part' }, part)));
  }

  #drawBadge(element: HTMLElement, counts: { errors: number; warnings: number } | undefined) {
    const badge = element.querySelector<HTMLElement>('.node-badge')!;
    const total = counts ? counts.errors + counts.warnings : 0;
    badge.hidden = !total;
    badge.className = `badge node-badge ${counts?.errors ? 'badge-error' : 'badge-warning'}`;
    setText(badge, total ? String(total) : '');
  }

  /** Puts a node's element where the node is drawn now, at its size. Returns whether that moved it. */
  #place(element: HTMLElement, key: string): boolean {
    const at = this.#shown(key);
    const size = this.#sizes.get(key);
    if (!at || !size) return false;
    const transform = `translate(${round(at.x)}px, ${round(at.y)}px)`;
    const moved = element.style.transform !== transform;
    if (moved) element.style.transform = transform;
    // The detail width, and the name's width at 12 px, from which graph.css grows the node below the detail floor.
    const text = this.#texts.get(key);
    const one = text?.one ?? 0;
    const properties: [string, number][] = key.startsWith('rule:')
      ? [['--w', size.width], ['--t1', one], ['--t2', text?.two ?? one]]
      : [['--w', size.width], ['--t', one]];
    for (const [name, value] of properties) {
      const css = `${round(value)}px`;
      if (element.style.getPropertyValue(name) !== css) element.style.setProperty(name, css);
    }
    return moved;
  }

  /** Redraws everything that depends on where nodes are, after an anchor moved. */
  #drawPositions() {
    this.#anchorsMoved = false;
    this.#adrift = new Set(this.#sim.displaced());
    for (const [key, item] of this.#nodes.entries()) this.#place(item.element, key);
    const state = this.#store.state;
    const press = this.#press?.moved ? this.#press : undefined;
    if (press) {
      // While a node is dragged only its own wires are routed again. The rest keep their routes, bent to their
      // ends, until it is let go: no wire changes route in the middle of a drag, and a frame of it routes almost nothing.
      for (const key of this.#routes.keys()) this.#bend(key);
      this.#drawWires(state, new Set([press.key, ...press.carried.map(result => result.key)]));
    } else {
      this.#drawWires(state);
    }
    this.#drawPending(state);
    this.#drawNote(state);
    this.#drawMinimap(state);
    this.#scheduleSettle();
  }

  /**
   * Every wire's path, then its state, between the boxes the nodes draw
   * (#drawnRect). Every wire is drawn whole, from its source's out port to its
   * target's in port. A forward wire bends around the nodes and the elbow
   * trunks it does not connect when it can do so cleanly, and a backward wire
   * goes around the nodes in its way when it can; one that still runs under a
   * node it does not connect is marked `.crosses` (#drawWireStates). With
   * `only`, just the wires touching those nodes are routed again, against the
   * boxes the others drew before. A wire is routed between its nodes' anchors
   * and then bent to where they are drawn now (#bend), so its shape holds
   * while the simulation moves them: only a move of an anchor routes it anew.
   * The wires of a node under the pointer go around nothing but their own two
   * nodes until it is let go (`heldRoute`), so none of them changes route for
   * what the pointer passes, and every wire during a glide is one plain curve
   * (`looseRoute`), where a route bent across the distance the nodes travel
   * would not be one.
   */
  #drawWires(state: State, only?: ReadonlySet<string>) {
    const { graph } = state;
    const places = this.#rects();
    const rects = new Map<string, Rect>();
    for (const [key, rect] of places) rects.set(key, this.#drawnRect(key, rect)!);
    const trunkOf = trunks(graph, rects);
    // The unit a node belongs to: a docked result belongs to its rule, whose trunk is the wire's own.
    const unitOf = new Map<string, string>();
    for (const rule of graph.rules.keys()) for (const result of dockedResults(graph, rule, places)) unitOf.set(result, ruleKey(rule));
    if (!only) this.#docked = new Set(unitOf.keys());
    if (!only) this.#wires.begin();
    if (!only) this.#routes.clear();
    const press = this.#press?.moved ? this.#press : undefined;
    const held = new Set(press ? [press.key, ...press.carried.map(result => result.key)] : []);
    const gliding = this.#sim.gliding;
    for (const edge of graph.edges) {
      const key = edgeKey(edge);
      const rule = ruleKey(edge.rule), fact = factKey(edge.fact);
      if (only && !only.has(rule) && !only.has(fact)) continue;
      const [from, to] = edge.kind === 'produce' ? [rule, fact] : [fact, rule];
      const source = rects.get(from), target = rects.get(to);
      if (!source || !target) continue;
      const group = only ? this.#wires.get(key) : this.#wires.part(key, '', g => {
        g.replaceChildren(svg('path', { class: 'wire-hit' }), svg('path', { class: 'wire-line' }), svg('path', { class: 'wire-arrow' }));
      });
      if (!group) continue;
      const own = new Set([from, to, unitOf.get(from), unitOf.get(to)]);
      const nodes = [...rects].flatMap(([node, rect]) => own.has(node) ? [] : [rect]);
      const others = [...trunkOf].flatMap(([unit, trunk]) => own.has(unit) ? [] : [trunk]);
      const produce = edge.kind === 'produce';
      const ofHeld = !gliding && (held.has(from) || held.has(to));
      const route = gliding ? looseRoute(source, target, produce) : ofHeld ? heldRoute(source, target, produce) : wireRoute(source, target, produce, nodes, others);
      this.#routes.set(key, { route, source, target, from, to, held: ofHeld ? { produce } : undefined });
      this.#bend(key, group);
      group.classList.toggle('crosses', route.crosses);
      setAttributes(group, { 'data-edge': key });
    }
    if (!only) this.#wires.end();
    this.#drawWireStates(state);
  }

  /**
   * Draws wire `key` along its route, bent so that each end is where its node
   * is drawn now (#shown). A held node's wire goes around nothing, so it is
   * simply drawn again between the two nodes as shown: its turns stay round
   * however its other end leans.
   */
  #bend(key: string, group = this.#wires.get(key)) {
    const wire = this.#routes.get(key);
    if (!group || !wire) return;
    const from = this.#drift(wire.from), to = this.#drift(wire.to);
    const still = from === onAnchor && to === onAnchor;
    const target = still ? wire.target : { ...wire.target, x: wire.target.x + to.x, y: wire.target.y + to.y };
    const d = still ? wire.route.d
      : wire.held ? heldRoute({ ...wire.source, x: wire.source.x + from.x, y: wire.source.y + from.y }, target, wire.held.produce).d
        : bentPath(wire.route.shape, from, to);
    const [hit, line, head] = group.children;
    setAttributes(hit!, { d });
    setAttributes(line!, { d });
    setAttributes(head!, { d: arrowPath(target) });
  }

  /**
   * Each wire's state classes only: lit, selected, dimmed, in error. Hover and
   * focus changes redraw just these. A wire in any of these states and not
   * dimmed, or one that runs under a node it does not connect, also gets a
   * copy in the layer above the nodes, so no node hides it.
   */
  #drawWireStates(state: State) {
    const { selection, held } = state;
    const lit = this.#litKey(state);
    const selectedKey = selection.rule ? ruleKey(selection.rule) : selection.fact ? factKey(selection.fact) : undefined;
    const selectedEdge = selection.edge ? edgeKey(selection.edge) : undefined;
    // A refused drop that would close a cycle shows the loop it would close.
    const cycle = new Set<string>();
    if (held?.verdict && !held.verdict.ok && held.verdict.reason === 'cycle') {
      for (const wire of held.verdict.wires) {
        cycle.add(edgeKey({ kind: 'produce', rule: wire.from, fact: wire.fact }));
        cycle.add(edgeKey({ kind: 'read', rule: wire.to, fact: wire.fact }));
      }
    }
    this.#topWires.begin();
    for (const edge of state.graph.edges) {
      const key = edgeKey(edge);
      const group = this.#wires.get(key);
      if (!group) continue;
      const rule = ruleKey(edge.rule), fact = factKey(edge.fact);
      const touches = (node?: string) => !!node && (node === rule || node === fact);
      const dim = held ? !cycle.has(key) && heldKey(state) !== (edge.kind === 'produce' ? rule : fact) : !!state.query && !matchesQuery(state, edge.rule) && !matchesQuery(state, edge.fact);
      const states = [
        this.#findings.errorEdges.has(key) && 'error',
        cycle.has(key) && 'cycle',
        selectedEdge === key && 'selected',
        this.#openWire === key && 'open',
        this.#fresh.has(key) && 'fresh',
        touches(selectedKey) && 'near',
        touches(lit) && 'lit',
      ].filter(Boolean);
      const crosses = group.classList.contains('crosses');
      const className = ['wire', crosses && 'crosses', ...states, dim && 'dim'].filter(Boolean).join(' ');
      if (group.getAttribute('class') !== className) group.setAttribute('class', className);
      if (dim || (!states.length && !crosses)) continue;
      const line = group.querySelector('.wire-line')!.getAttribute('d') ?? '';
      const head = group.querySelector('.wire-arrow')!.getAttribute('d') ?? '';
      const copy = this.#topWires.part(key, `${line}|${head}`, g => {
        // A copy that is already there only takes the new shape: a wire that bends every frame makes no new elements.
        if (g.childElementCount !== 2) g.replaceChildren(svg('path', { class: 'wire-line' }), svg('path', { class: 'wire-arrow' }));
        setAttributes(g.children[0]!, { d: line });
        setAttributes(g.children[1]!, { d: head });
      });
      const copyClass = ['wire', ...states].join(' ');
      if (copy.getAttribute('class') !== copyClass) copy.setAttribute('class', copyClass);
    }
    this.#topWires.end();
  }

  // The wire being pulled: from the held fact's out port to the aimed rule, or
  // to the pointer; from a rule's out port to the pointer.
  #drawPending(state: State) {
    let d: string | undefined;
    if (this.#pull?.moved) {
      const from = this.#shownRect(ruleKey(this.#pull.rule));
      if (from) d = pullPath({ x: from.x + from.width, y: from.y + from.height / 2 }, this.#pull.point, false);
    } else if (state.held) {
      const from = this.#shownRect(factKey(state.held.fact.name));
      const target = state.held.over && state.held.verdict?.ok ? this.#shownRect(ruleKey(state.held.over)) : undefined;
      const point = dragPoint();
      const end = target ? { x: target.x, y: target.y + target.height / 2 } : point ? this.#view.toGraph(point) : undefined;
      if (from && end) d = pullPath({ x: from.x + from.width, y: from.y + from.height / 2 }, end, !!target);
    }
    setAttributes(this.#pendingWire, { d: d ?? false, visibility: d ? undefined : 'hidden' });
  }

  // The short reason a refused target gives, above it, at screen size.
  #drawNote(state: State) {
    const held = state.held;
    const over = held?.over;
    const rect = over ? this.#shownRect(ruleKey(over)) : undefined;
    if (!held || !over || !rect || !held.verdict || held.verdict.ok) { this.#note.hidden = true; return; }
    setText(this.#note, refusalNote(held.verdict, held.fact.name, over, state.graph));
    const at = this.#toScreen({ x: rect.x, y: rect.y });
    this.#note.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y - 6)}px) translateY(-100%)`;
    this.#note.hidden = false;
  }

  /** One tab stop: the current node. With no nodes, the canvas itself. */
  #syncTabStops() {
    for (const [key, item] of this.#nodes.entries()) {
      const index = key === this.#current ? '0' : '-1';
      if (item.element.getAttribute('tabindex') !== index) item.element.setAttribute('tabindex', index);
    }
    this.#viewport.tabIndex = this.#current ? -1 : 0;
  }

  /** Focuses the current node and reveals it. `quiet` is focus the page moves by itself, which shows no tooltip. */
  #focusCurrent(quiet = false) {
    const element = this.#current ? this.#nodes.get(this.#current) : undefined;
    if (!element) { this.#viewport.focus({ preventScroll: true }); return; }
    if (quiet) focusQuietly(element);
    else element.focus({ preventScroll: true });
    this.#revealCurrent();
  }

  #revealCurrent() {
    const rect = this.#current ? this.#drawnRect(this.#current) : undefined;
    if (rect) this.#reveal(rect, 48);
  }

  // ---- Find, and the area the inspector leaves free -------------------------

  /** The canvas size minus what the inspector covers of it, in screen pixels. main.ts sets --canvas-cover-right and --canvas-cover-bottom. */
  #uncovered(): { width: number; height: number } {
    const style = getComputedStyle(this.#viewport);
    const right = parseFloat(style.getPropertyValue('--canvas-cover-right')) || 0;
    const bottom = parseFloat(style.getPropertyValue('--canvas-cover-bottom')) || 0;
    const { width, height } = this.#view.size;
    return { width: Math.max(0, width - right), height: Math.max(0, height - bottom) };
  }

  /** Pans so `rect` (its drawn box) shows in the area the inspector does not cover, and off the minimap. */
  #reveal(rect: Rect, margin = 24) {
    const size = this.#uncovered();
    const { x, y, k } = this.#view.transform;
    let { dx, dy } = revealShift(rect, this.#view.transform, size, margin);
    const minimap = this.#minimapBox();
    if (minimap) {
      const clear = clearOf({ x: rect.x * k + x + dx, y: rect.y * k + y + dy, width: rect.width * k, height: rect.height * k }, minimap, size);
      dx += clear.dx;
      dy += clear.dy;
    }
    if (!dx && !dy) return;
    this.#view.glideTo({ x: x + dx, y: y + dy, k });
  }

  /** Where the minimap sits, in screen pixels from the canvas's top-left, while it is shown or only yielding; else undefined. */
  #minimapBox(): Rect | undefined {
    const map = this.#minimap.element;
    if (map.hidden) return undefined;
    return { x: map.offsetLeft, y: map.offsetTop, width: map.offsetWidth, height: map.offsetHeight };
  }

  /**
   * The minimap yields while the selected node (a rule with the results docked
   * under it), or a node just created, would
   * lie under it: it hides (`.yield`) and returns once that is no longer so.
   * Checked when the view, the nodes, or the selection change; nothing runs in
   * between.
   */
  #yieldMinimap() {
    const minimap = this.#minimapBox();
    const { rule, fact } = this.#store.state.selection;
    const key = rule ? ruleKey(rule) : fact ? factKey(fact) : this.#focusWhenDrawn;
    // A rule comes with the results docked under it.
    const id = key?.startsWith('rule:') ? keyName(key) : undefined;
    const keys = key ? [key, ...(id ? dockedResults(this.#store.state.graph, id, this.#rects()) : [])] : [];
    const { x, y, k } = this.#view.transform;
    const under = !!minimap && keys.some(each => {
      const rect = this.#drawnRect(each);
      return !!rect && overlaps({ x: rect.x * k + x, y: rect.y * k + y, width: rect.width * k, height: rect.height * k }, minimap, 4);
    });
    this.#minimap.element.classList.toggle('yield', under);
  }

  /** Moves a form of `size` whose top-left would be at `at` off the minimap, as revealing a node does. */
  #offMinimap(at: Point, size: Size): Point {
    const minimap = this.#minimapBox();
    if (!minimap) return at;
    const { dx, dy } = clearOf({ ...at, ...size }, minimap, this.#uncovered());
    return { x: at.x + dx, y: at.y + dy };
  }

  /** A newly selected node is revealed once the inspector has shown and its cover is measured. */
  #revealSelected() {
    const { rule, fact } = this.#store.state.selection;
    const key = rule ? ruleKey(rule) : fact ? factKey(fact) : undefined;
    if (key) requestAnimationFrame(() => { const rect = this.#drawnRect(key); if (rect) this.#reveal(rect); });
  }

  /**
   * Keeps the current Find match and its mark in step with the query, and
   * reports the count to the Find field. `delta` steps to the next or previous
   * match and reveals it. Otherwise the current match stays while it still
   * matches, else becomes the first match in view, else the first match, revealed.
   */
  #syncFind(delta?: 1 | -1) {
    const state = this.#store.state;
    const rects = this.#rects();
    const matches = state.query ? orderMatches(rects, nodeKeys(state.graph).filter(key => matchesQuery(state, keyName(key)))) : [];
    let current = this.#findCurrent && matches.includes(this.#findCurrent) ? this.#findCurrent : undefined;
    let reveal = false;
    if (delta) {
      current = stepMatch(matches, current, delta);
      reveal = true;
    } else if (!current && matches.length) {
      current = matches.find(key => this.#inView(rects.get(key)));
      if (!current) { current = matches[0]; reveal = true; }
    }
    this.#findCurrent = current;
    for (const [key, item] of this.#nodes.entries()) item.element.toggleAttribute('data-find-current', key === current);
    const rect = current ? rects.get(current) : undefined;
    if (reveal && rect) this.#reveal(rect, 48);
    if (delta && current) this.#shell.announce(`${keyName(current)}, ${matches.indexOf(current) + 1} of ${matches.length}`);
    document.dispatchEvent(new CustomEvent('infergo:find-count', { detail: { count: matchCount(state.query, matches, current) } }));
  }

  /** Whether a node is wholly inside the area the inspector does not cover. */
  #inView(rect: Rect | undefined): boolean {
    if (!rect) return false;
    const { x, y, k } = this.#view.transform;
    const { width, height } = this.#uncovered();
    const left = rect.x * k + x, top = rect.y * k + y;
    return left >= 0 && top >= 0 && left + rect.width * k <= width && top + rect.height * k <= height;
  }

  #moveTo(key: string, quiet = false) {
    this.#current = key;
    this.#syncTabStops();
    this.#focusCurrent(quiet);
  }

  // ---- Input --------------------------------------------------------------

  #listen() {
    const store = this.#store;
    const nodes = this.#nodeLayer;

    nodes.addEventListener('pointerdown', event => this.#onNodePress(event));
    window.addEventListener('pointermove', event => this.#onPointerMove(event), { passive: false });
    window.addEventListener('pointerup', event => this.#onPointerUp(event));
    window.addEventListener('pointercancel', event => this.#onPointerCancel(event));
    window.addEventListener('blur', () => this.#cancelGestures());

    nodes.addEventListener('dblclick', event => {
      const rule = (event.target as Element).closest<HTMLElement>('.node-rule')?.dataset.rule;
      if (rule && !(event.target as Element).closest('button')) void store.openInEditor({ rule });
    });
    nodes.addEventListener('click', event => {
      const edit = (event.target as Element).closest<HTMLElement>('[data-action="edit"]');
      const rule = edit?.closest<HTMLElement>('.node-rule')?.dataset.rule;
      if (!rule) return;
      event.stopPropagation();
      store.select({ rule });
      void store.openInEditor({ rule });
    });

    // Clicks on the canvas: a wire selects its edge, empty canvas clears the selection.
    this.#viewport.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : undefined;
      if (!target || target.closest('[data-node], .graph-overlay > *, .graph-toolbar, .graph-zoom, .graph-minimap')) return;
      const wire = target.closest<SVGGElement>('[data-edge]');
      const edge = wire && store.state.graph.edges.find(candidate => edgeKey(candidate) === wire.dataset.edge);
      store.select(edge ? { edge } : {});
    });

    // The pointer on a wire lights it while it stays there.
    this.#wireLayer.addEventListener('pointerover', event => {
      const key = (event.target as Element).closest<SVGGElement>('[data-edge]')?.dataset.edge;
      if (key === this.#openWire) return;
      this.#openWire = key;
      this.#drawWireStates(store.state);
    });
    this.#wireLayer.addEventListener('pointerout', event => {
      const next = event.relatedTarget instanceof Element ? event.relatedTarget.closest<SVGGElement>('[data-edge]')?.dataset.edge : undefined;
      if (next === this.#openWire) return;
      this.#openWire = next;
      this.#drawWireStates(store.state);
    });

    // Wires of the hovered or focused node light up, and in the overview tier the facts it is wired to show their names.
    nodes.addEventListener('pointerover', event => this.#hover((event.target as Element).closest<HTMLElement>('[data-node]')?.dataset.node));
    nodes.addEventListener('pointerleave', () => this.#hover(undefined));
    nodes.addEventListener('focusin', event => {
      const key = (event.target as HTMLElement).dataset?.node;
      if (!key) return;
      this.#current = key;
      this.#focused = key;
      this.#syncTabStops();
      this.#drawWireStates(store.state);
      this.#drawNames(store.state);
    });
    nodes.addEventListener('focusout', () => {
      this.#focused = undefined;
      queueMicrotask(() => { this.#drawWireStates(store.state); this.#drawNames(store.state); });
    });

    // A fact pulled out of its port and released on empty canvas starts a rule that reads it.
    this.#viewport.addEventListener('infergo:drop', event => {
      const detail = (event as CustomEvent<ZoneDrop>).detail;
      if (detail.zone !== 'canvas' || this.#overChrome(detail.clientX, detail.clientY)) return;
      const info = store.state.graph.facts.get(detail.fact);
      const at = this.#view.toGraph({ x: detail.clientX, y: detail.clientY });
      this.#openPlaceholder('rule', { x: at.x, y: at.y - grab.rule.y }, info ? { read: { name: info.name, type: info.type } } : {},
        { at, offset: { x: 0, y: grab.rule.y } });
    });

    // While a fact is pulled: the pending wire follows the pointer, and a drag
    // resting near an edge pans the canvas and aims at what passes under it.
    window.addEventListener('pointermove', event => {
      if (!dragging() || !store.state.held) return;
      this.#drawPending(store.state);
      if (dragPoint()) {
        this.#view.edgePan(dragPoint, () => { reaim(); this.#drawPending(store.state); }, { x: event.clientX, y: event.clientY }, () => !!store.state.held?.verdict?.ok);
      }
    });

    // Toolbar and zoom.
    this.#toolbar.addEventListener('pointerdown', event => this.#onTilePress(event));
    this.#toolbar.querySelector('[data-action="organize"]')!.addEventListener('click', () => this.#organize());
    this.#zoom.addEventListener('click', event => {
      const action = (event.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action;
      if (action === 'zoom-in') this.#view.zoomBy(1.25);
      else if (action === 'zoom-out') this.#view.zoomBy(1 / 1.25);
      else if (action === 'fit') this.#view.fit(true);
    });

    this.#root.addEventListener('keydown', event => this.#onKey(event));
  }

  /** Whether a client point is over a node or a floating control, where a drop does not mean empty canvas. */
  #overChrome(x: number, y: number): boolean {
    const element = document.elementFromPoint(x, y);
    return !element || !this.#viewport.contains(element) || !!element.closest('[data-node], .graph-toolbar, .graph-zoom, .graph-minimap, .graph-overlay > *');
  }

  #onNodePress(event: PointerEvent) {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const target = event.target as Element;
    const element = target.closest<HTMLElement>('[data-node]');
    const key = element?.dataset.node;
    if (!element || !key || target.closest('button')) return;
    const at = this.#positions.get(key);
    if (!at) return;
    const port = target.closest('[data-port="out"]');
    if (port) {
      // The out port pulls a wire. It never moves the node.
      event.preventDefault();
      if (key.startsWith('fact:')) {
        beginDragOnly(event, keyName(key), this.#store, { label: false });
        return;
      }
      const client = { x: event.clientX, y: event.clientY };
      port.setPointerCapture(event.pointerId);
      this.#pull = { rule: keyName(key), pointerId: event.pointerId, start: client, last: client, point: this.#view.toGraph(client), moved: false };
      return;
    }
    const client = { x: event.clientX, y: event.clientY };
    const pointer = this.#view.toGraph(client);
    // Held where it is drawn, which while it wobbles is not quite its anchor.
    const shown = this.#shown(key) ?? at;
    this.#press = {
      key, pointerId: event.pointerId, start: client, last: client, grab: { x: pointer.x - shown.x, y: pointer.y - shown.y }, origin: at, moved: false, element,
      carried: this.#carriedBy(key),
    };
  }

  /** The results that move with node `key`: those docked under it when it is a rule, with their offsets from it. */
  #carriedBy(key: string): { key: string; offset: Point; origin: Point }[] {
    const at = this.#positions.get(key);
    if (!at || !key.startsWith('rule:')) return [];
    return dockedResults(this.#store.state.graph, keyName(key), this.#rects()).map(result => {
      const origin = this.#positions.get(result)!;
      return { key: result, offset: { x: origin.x - at.x, y: origin.y - at.y }, origin };
    });
  }

  /** Whether node `key` is being moved: the pressed node or a result it carries. */
  #isMoving(key: string): boolean {
    const press = this.#press;
    return !!press?.moved && (press.key === key || press.carried.some(result => result.key === key));
  }

  /** Puts node `key` at `at`, and the results it carries at their offsets from it. */
  #moveNode(key: string, at: Point, carried: readonly { key: string; offset: Point }[]) {
    this.#positions.set(key, at);
    for (const result of carried) this.#positions.set(result.key, { x: at.x + result.offset.x, y: at.y + result.offset.y });
  }

  #onPointerMove(event: PointerEvent) {
    const client = { x: event.clientX, y: event.clientY };
    const press = this.#press;
    if (press && event.pointerId === press.pointerId) {
      press.last = client;
      if (!press.moved) {
        if (Math.hypot(client.x - press.start.x, client.y - press.start.y) < moveThreshold) return;
        press.moved = true;
        if (!press.element.hasPointerCapture(event.pointerId)) press.element.setPointerCapture(event.pointerId);
        press.element.classList.add('moving');
        for (const result of press.carried) this.#nodes.get(result.key)?.classList.add('moving');
        this.#viewport.classList.add('moving-node');
        // A glide under way ends where it is going: the author takes over.
        if (this.#sim.gliding) { this.#sim.rest(); this.#onFrame = undefined; this.#drawPositions(); }
        this.#syncWorld();
      }
      event.preventDefault();
      this.#followPress();
      this.#view.edgePan(() => this.#press?.moved ? this.#press.last : undefined, () => this.#followPress(), client, () => false, false);
      return;
    }
    const pull = this.#pull;
    if (pull && event.pointerId === pull.pointerId) {
      if (!pull.moved && Math.hypot(client.x - pull.start.x, client.y - pull.start.y) < moveThreshold) return;
      if (!pull.moved) { pull.moved = true; this.#drawNames(this.#store.state); }
      event.preventDefault();
      pull.last = client;
      pull.point = this.#view.toGraph(client);
      this.#viewport.classList.add('pulling');
      this.#drawPending(this.#store.state);
      this.#aimPull(client);
      this.#view.edgePan(() => this.#pull?.last, () => {
        if (this.#pull) this.#pull.point = this.#view.toGraph(this.#pull.last);
        this.#drawPending(this.#store.state);
      }, client, () => false, false);
      return;
    }
    const tile = this.#tile;
    if (tile && event.pointerId === tile.pointerId) {
      tile.last = client;
      if (!tile.moved) {
        if (Math.hypot(client.x - tile.start.x, client.y - tile.start.y) < moveThreshold) return;
        tile.moved = true;
        tile.ghost = this.#ghost(tile.kind);
        this.#overlay.append(tile.ghost);
        document.documentElement.classList.add('graph-dragging');
      }
      event.preventDefault();
      this.#moveGhost(tile);
    }
  }

  /**
   * Moves the pressed node under the pointer, which may have moved or had the
   * canvas pan beneath it. The next frame draws it, with the neighbours it
   * tugs; under reduced motion it is drawn at once and nothing else moves.
   */
  #followPress() {
    const press = this.#press;
    if (!press?.moved) return;
    const pointer = this.#view.toGraph(press.last);
    const at = { x: Math.round(pointer.x - press.grab.x), y: Math.round(pointer.y - press.grab.y) };
    this.#moveNode(press.key, at, press.carried);
    if (!this.#lively()) { this.#drawPositions(); return; }
    this.#anchorsMoved = true;
    this.#sim.drag({ x: at.x - press.origin.x, y: at.y - press.origin.y });
    this.#wake();
  }

  /**
   * Ends the move of the pressed node: where it is now is its anchor, or with
   * `back` it springs to where it was picked up. Whatever it disturbed
   * springs back to its own anchor. `slid` is a node whose anchor #clearDrop
   * has just moved `by`: it slides there from where it was set down.
   */
  #letGo(back: boolean, slid?: { key: string; by: Point }) {
    this.#sim.release(back && this.#lively());
    this.#syncWorld();
    if (slid && this.#lively()) this.#sim.displace(slid.key, { x: -slid.by.x, y: -slid.by.y });
    this.#drawPositions();
    this.#wake();
  }

  /**
   * A node set down on top of another takes the nearest free spot, with the
   * results it carries, when one lies within `slideMost` of where it was let
   * go, whichever way that is. The same in both modes, so the mode never
   * decides what is saved. Returns the node and how far its anchor moved, or
   * undefined when it stays where it was let go.
   */
  #clearDrop(press: { key: string; carried: readonly { key: string }[] }): { key: string; by: Point } | undefined {
    const keys = new Set([press.key, ...press.carried.map(result => result.key)]);
    const rects = this.#rects();
    const own = boundsOf([...keys].flatMap(key => rects.get(key) ?? []));
    const others = [...rects].flatMap(([key, rect]) => keys.has(key) ? [] : [rect]);
    if (!own || !others.some(rect => overlaps(own, rect))) return undefined;
    const free = nearestFree(own, others);
    const by = { x: free.x - own.x, y: free.y - own.y };
    // A nudge, not a move: with no room nearby the node stays where its author put it, on the other one.
    if (Math.hypot(by.x, by.y) > slideMost) return undefined;
    for (const key of keys) {
      const at = this.#positions.get(key);
      if (at) this.#positions.set(key, { x: at.x + by.x, y: at.y + by.y });
    }
    return { key: press.key, by };
  }

  #onPointerUp(event: PointerEvent) {
    const press = this.#press;
    if (press && event.pointerId === press.pointerId) {
      this.#press = undefined;
      if (press.moved) {
        this.#endMove(press);
        const slid = this.#clearDrop(press);
        this.#letGo(false, slid);
        this.#view.setBounds(this.#bounds());
        this.#save();
        // The free spot may lie outside the window: the view follows the node there.
        const rect = slid && this.#drawnRect(press.key);
        if (rect) this.#reveal(rect);
      } else {
        const key = press.key;
        this.#store.select(key.startsWith('rule:') ? { rule: keyName(key) } : { fact: keyName(key) });
      }
      return;
    }
    const pull = this.#pull;
    if (pull && event.pointerId === pull.pointerId) {
      this.#pull = undefined;
      this.#viewport.classList.remove('pulling');
      this.#drawPending(this.#store.state);
      this.#aimPull(undefined);
      if (pull.moved) this.#releasePull(pull.rule, { x: event.clientX, y: event.clientY });
      return;
    }
    const tile = this.#tile;
    if (tile && event.pointerId === tile.pointerId) {
      this.#tile = undefined;
      tile.ghost?.remove();
      document.documentElement.classList.remove('graph-dragging', 'graph-no-drop');
      if (!tile.moved) { this.#createAtCentre(tile.kind); return; }
      const client = { x: event.clientX, y: event.clientY };
      if (!this.#canDropTile(client)) return;
      const at = this.#view.toGraph(client);
      const offset = tile.kind === 'rule' ? grab.rule : grab.fact;
      // The node goes where the ghost was, its grab point under the pointer; the form opens over the ghost's spot.
      this.#openPlaceholder(tile.kind, { x: at.x - offset.x, y: at.y - offset.y }, {}, { at, offset });
    }
  }

  /** Whether a toolbar tile released at `client` lands on the canvas: not over a floating control or outside it. */
  #canDropTile(client: Point): boolean {
    return !this.#overChrome(client.x, client.y) || !!document.elementFromPoint(client.x, client.y)?.closest('[data-node]');
  }

  /** Names the fact under a wire pulled from a rule's port; with no point, the pull is over and the usual names return. */
  #aimPull(client: Point | undefined) {
    const over = client ? document.elementFromPoint(client.x, client.y)?.closest<HTMLElement>('.node-fact')?.dataset.node : undefined;
    if (client && over === this.#pullOver) return;
    this.#pullOver = over;
    this.#drawNames(this.#store.state);
  }

  // A rule's wire released: on empty canvas it becomes a new result there; on
  // a fact nobody produces, the rule produces it.
  #releasePull(rule: string, client: Point) {
    const element = document.elementFromPoint(client.x, client.y);
    const factElement = element?.closest<HTMLElement>('.node-fact');
    if (factElement?.dataset.fact) {
      const info = this.#store.state.graph.facts.get(factElement.dataset.fact);
      if (info && !info.input && !info.producers.length) void this.#store.apply({ op: 'add_produce', rule, fact: info.name, type: info.type });
      else if (info) this.#shell.announce(info.input ? `${info.name} is an input.` : `${info.producers[0]} already produces ${info.name}.`);
      return;
    }
    if (this.#overChrome(client.x, client.y)) return;
    const at = this.#view.toGraph(client);
    // The new result goes where it was dropped, or the nearest free spot when that is on a node.
    const spot = freeSpot({ x: at.x, y: at.y - metrics.fact.height / 2 }, placeholderSize.fact, [...this.#rects().values()]);
    this.#openPlaceholder('result', spot, { rule });
  }

  #onPointerCancel(event: PointerEvent) {
    if (this.#press?.pointerId === event.pointerId || this.#pull?.pointerId === event.pointerId || this.#tile?.pointerId === event.pointerId) this.#cancelGestures();
  }

  /** Puts a moved node back, drops a pulled wire, and removes a tile's ghost. */
  #cancelGestures() {
    const press = this.#press;
    if (press) {
      this.#press = undefined;
      if (press.moved) {
        this.#positions.set(press.key, press.origin);
        for (const result of press.carried) this.#positions.set(result.key, result.origin);
        this.#endMove(press);
        this.#letGo(true);
      }
    }
    if (this.#pull) {
      this.#pull = undefined;
      this.#viewport.classList.remove('pulling');
      this.#drawPending(this.#store.state);
      this.#aimPull(undefined);
    }
    if (this.#tile) {
      this.#tile.ghost?.remove();
      this.#tile = undefined;
      document.documentElement.classList.remove('graph-dragging', 'graph-no-drop');
    }
  }

  #endMove(press: { element: HTMLElement; carried: readonly { key: string }[] }) {
    press.element.classList.remove('moving');
    for (const result of press.carried) this.#nodes.get(result.key)?.classList.remove('moving');
    this.#viewport.classList.remove('moving-node');
  }

  #onTilePress(event: PointerEvent) {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const button = (event.target as Element).closest<HTMLElement>('[data-palette]');
    const kind = button?.dataset.palette;
    if (!button || (kind !== 'rule' && kind !== 'input')) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    const client = { x: event.clientX, y: event.clientY };
    this.#tile = { kind, pointerId: event.pointerId, start: client, last: client, moved: false, button };
  }

  /**
   * The ghost under the pointer while a tile is dragged: the naming form it
   * opens on release, the same size on screen at any zoom, with the kind's
   * icon in the card or pill shape and the name field's placeholder.
   */
  #ghost(kind: 'rule' | 'input'): HTMLElement {
    const [shape, lead, name] = kind === 'rule'
      ? ['rule', h('span', { class: 'node-tile' }, icon('square-function', 14)), 'RuleName']
      : ['fact', h('span', { class: 'node-icon' }, icon('log-in', 14)), 'factName'];
    return h('div', { class: `placeholder placeholder-${shape} graph-ghost`, 'aria-hidden': 'true' }, lead, h('span', { class: 'graph-ghost-name' }, name));
  }

  /** Puts the ghost under the pointer, held at the grab point, and shows whether a release there would drop. */
  #moveGhost(tile: TileDrag) {
    if (!tile.ghost) return;
    const local = this.#view.local(tile.last);
    const offset = tile.kind === 'rule' ? grab.rule : grab.fact;
    tile.ghost.style.transform = `translate(${Math.round(local.x - offset.x)}px, ${Math.round(local.y - offset.y)}px)`;
    const refused = !this.#canDropTile(tile.last);
    tile.ghost.classList.toggle('refused', refused);
    document.documentElement.classList.toggle('graph-no-drop', refused);
  }

  /** N, I, or a click on a tile: a placeholder at the centre of the part of the view the inspector leaves free, clear of other nodes. */
  #createAtCentre(kind: 'rule' | 'input') {
    const { width, height } = this.#uncovered();
    const local = this.#viewport.getBoundingClientRect();
    const centre = this.#view.toGraph({ x: local.left + width / 2, y: local.top + height / 2 });
    const size = kind === 'rule' ? placeholderSize.rule : placeholderSize.fact;
    const at = freeSpot({ x: centre.x - size.width / 2, y: centre.y - size.height / 2 }, size, [...this.#rects().values()]);
    this.#openPlaceholder(kind, at, {});
  }

  /**
   * Opens the naming form of a node that will appear with its top-left at
   * `at` (canvas units). The form is drawn at screen size with its top-left
   * at `anchor` (by default the node's top-left), kept inside the visible
   * canvas. The view never moves.
   */
  #openPlaceholder(kind: PlaceholderKind, at: Point, context: { read?: Fact; rule?: string }, anchor: Anchor = { at, offset: { x: 0, y: 0 } }) {
    const point = { x: Math.round(at.x), y: Math.round(at.y) };
    this.#forms.placeholder(kind, this.#placeAt(anchor), context, (op, key) => this.#create(op, key, point));
  }

  /** A form's place: its top-left at `anchor` on screen, inside the part of the canvas the inspector leaves free. */
  #placeAt(anchor: Anchor): Place {
    return size => {
      const at = this.#toScreen(anchor.at);
      return this.#offMinimap(clampBox({ x: at.x - anchor.offset.x, y: at.y - anchor.offset.y }, size, this.#uncovered(), 12, formProblemRoom), size);
    };
  }

  /** The screen rect of node `key` now, in overlay pixels. */
  #screenRect(key: string): Rect | undefined {
    const rect = this.#drawnRect(key);
    if (!rect) return undefined;
    const at = this.#toScreen(rect);
    const k = this.#view.transform.k;
    return { x: at.x, y: at.y, width: rect.width * k, height: rect.height * k };
  }

  /**
   * Sends an operation that creates node `key`, which appears at `at`,
   * selected and focused; or, when it would land on another node, at the
   * nearest free spot above or below (freeSpot). The form stays where it opened.
   */
  async #create(op: Op, key: string, wanted: Point): Promise<string | undefined> {
    const size = nodeSize({ kind: key.startsWith('rule:') ? 'rule' : 'fact', name: keyName(key), problems: 0 }, this.#measure);
    const others = [...this.#rects().values()];
    const at = others.some(rect => overlaps(rectAt(wanted, size), rect)) ? freeSpot(wanted, size, others) : wanted;
    this.#pending.set(key, at);
    this.#focusWhenDrawn = key;
    const outcome = await this.#store.apply(op);
    if (outcome.kind === 'ok') {
      // Placing a node is arranging: from now on the layout is saved.
      if (!this.#arranged) this.#save();
      return undefined;
    }
    this.#pending.delete(key);
    if (this.#focusWhenDrawn === key) this.#focusWhenDrawn = undefined;
    return outcome.kind === 'refused' ? outcome.refusal.message : outcome.error;
  }

  // ---- Keys ---------------------------------------------------------------

  #onKey(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing) return;
    const target = event.target instanceof Element ? event.target : undefined;
    if (!target || target.closest('form, input, textarea, .graph-overlay, .graph-toolbar, .graph-zoom')) return;
    if (event.ctrlKey || event.metaKey) return;
    const store = this.#store;
    const state = store.state;
    const handled = () => { event.preventDefault(); event.stopPropagation(); };
    const node = target.closest<HTMLElement>('[data-node]')?.dataset.node;
    const key = node ?? this.#current;
    const rule = key?.startsWith('rule:') ? keyName(key) : undefined;
    const fact = key?.startsWith('fact:') ? keyName(key) : undefined;
    const direction = directions[event.key];

    if (event.key === 'Escape' && this.#press?.moved) { handled(); this.#cancelGestures(); return; }

    if (event.altKey) {
      if (!direction || !node) return;
      handled();
      const at = this.#positions.get(node);
      if (!at) return;
      const dx = direction === 'left' ? -nudge : direction === 'right' ? nudge : 0;
      const dy = direction === 'up' ? -nudge : direction === 'down' ? nudge : 0;
      this.#moveNode(node, { x: at.x + dx, y: at.y + dy }, this.#carriedBy(node));
      this.#syncWorld();
      this.#drawPositions();
      this.#view.setBounds(this.#bounds());
      this.#revealCurrent();
      this.#save();
      return;
    }

    if (['+', '=', '-', '_', '0'].includes(event.key)) {
      handled();
      if (event.key === '0') this.#view.fit(true);
      else this.#view.zoomBy(event.key === '+' || event.key === '=' ? 1.25 : 1 / 1.25);
      return;
    }

    if (state.held) {
      if (direction) {
        handled();
        const from = state.held.over ?? rule;
        const next = stepTarget(this.#rects(), validTargets(state), from, direction);
        if (!next) { this.#shell.announce(`No rule can take ${state.held.fact.name}.`); return; }
        store.aim(next);
        this.#moveTo(ruleKey(next));
        this.#shell.announce(`${next}. Enter adds ${state.held.fact.name}.`);
        return;
      }
      if (event.key === 'Enter') {
        handled();
        if (!state.held.over && rule) store.aim(rule);
        void store.drop();
        return;
      }
      if (event.key === 'Escape') {
        handled();
        const held = factKey(state.held.fact.name);
        store.cancel();
        if (this.#positions.has(held)) this.#moveTo(held);
        return;
      }
    }

    // With no node focused, the first arrow goes where the flow starts: the top-left input in view.
    if (direction && !node && !target.closest('[data-node]')) {
      handled();
      const start = this.#startNode(state);
      if (start) this.#moveTo(start);
      return;
    }

    if (direction && key) {
      handled();
      const next = neighbour(state.graph, this.#rects(), key, direction);
      if (next) this.#moveTo(next);
      return;
    }

    switch (event.key) {
      case 'Enter':
        if (!key) return;
        handled();
        if (rule) { store.select({ rule }); void store.openInEditor({ rule }); }
        else if (fact) store.select({ fact });
        return;
      case ' ':
        if (!key) return;
        handled();
        store.select(rule ? { rule } : { fact });
        return;
      case 'w':
      case 'W': {
        if (!key) return;
        handled();
        if (fact) { store.hold(fact); return; }
        const produces = rule ? state.graph.rules.get(rule)?.produces ?? [] : [];
        if (!produces.length) { this.#shell.announce(`${rule} produces no fact.`); return; }
        store.hold(produces[0]!.name);
        this.#moveTo(factKey(produces[0]!.name));
        return;
      }
      case 'a':
      case 'A':
        if (!rule) return;
        handled();
        store.select({ rule });
        this.#root.dispatchEvent(new CustomEvent('infergo:add-read', { bubbles: true, detail: { rule } }));
        return;
      case 'n':
      case 'N':
        handled();
        this.#createAtCentre('rule');
        return;
      case 'i':
      case 'I':
        handled();
        this.#createAtCentre('input');
        return;
      case 'F2': {
        if (!key) return;
        handled();
        this.#rename(key);
        return;
      }
      case 'Delete':
      case 'Backspace':
        // A selected wire goes first: selecting it left no node selected.
        if (state.selection.edge) {
          handled();
          this.#removeEdge(state.selection.edge);
          return;
        }
        if (!key) return;
        handled();
        this.#remove(key, state);
        return;
      case 'Escape':
        if (state.selection.rule || state.selection.fact || state.selection.edge) { handled(); store.select({}); }
        return;
    }
  }

  /**
   * Where the keyboard starts on a canvas with no node focused: the first input
   * in view at the top left, where the flow starts (the topmost in the leftmost
   * column of inputs), else the top-left node in view, else the current node.
   */
  #startNode(state: State): string | undefined {
    const rects = this.#rects();
    const { x, y, k } = this.#view.transform;
    const area = this.#uncovered();
    const seen = [...rects].filter(([, rect]) => showsAny({ x, y, k }, area, [rect]));
    const topLeft = (entries: [string, Rect][]) => {
      if (!entries.length) return undefined;
      const left = Math.min(...entries.map(([, rect]) => rect.x));
      // One column: within a step's gap of the leftmost.
      return entries.filter(([, rect]) => rect.x <= left + 2 * spacing.read).sort((a, b) => a[1].y - b[1].y)[0]![0];
    };
    const inputs = seen.filter(([key]) => key.startsWith('fact:') && state.graph.facts.get(keyName(key))?.input);
    return topLeft(inputs) ?? topLeft(seen) ?? this.#current;
  }

  #removeEdge(edge: Edge) {
    const op: Op = edge.kind === 'read' ? { op: 'remove_read', rule: edge.rule, fact: edge.fact } : { op: 'remove_produce', rule: edge.rule, fact: edge.fact };
    void this.#store.apply(op).then(outcome => { if (outcome.kind === 'ok') this.#store.select({}); });
  }

  // Delete on a node removes a rule, an input, or a derived fact's one
  // result. It asks first only when more goes with it (deleteNote), as the
  // inspector does. Anything else says why not.
  #remove(key: string, state: State) {
    const name = keyName(key);
    const info = state.graph.facts.get(name);
    let removal: Removal, op: Op, question: string;
    if (key.startsWith('rule:')) {
      [removal, op, question] = [{ rule: name }, { op: 'delete_rule', rule: name }, `Delete ${name}?`];
    } else if (!info) {
      return;
    } else if (info.input) {
      [removal, op, question] = [{ input: name }, { op: 'remove_input', fact: name }, `Remove input ${name}?`];
    } else if (info.producers.length === 1) {
      const rule = info.producers[0]!;
      [removal, op, question] = [{ result: { rule, fact: name } }, { op: 'remove_produce', rule, fact: name }, `Remove ${name} from ${rule}?`];
    } else {
      this.#shell.announce(info.producers.length ? `${name} has ${info.producers.length} producers. Remove one wire instead.` : `${name} has no producer. Remove its reads instead.`);
      return;
    }
    const note = deleteNote(state.graph, removal);
    if (!note) { void applyAndSettle(this.#store, op); return; }
    if (!this.#rect(key)) return;
    const place: Place = size => {
      const node = this.#screenRect(key);
      return node ? this.#offMinimap(besideBox(node, size, this.#uncovered()), size) : { x: 12, y: 12 };
    };
    // Once deleted, focus goes to the node #settleCurrent chose: a neighbour along a wire, else the nearest node.
    this.#forms.confirmDelete(`${question} ${note}`, op, place, text => this.#shell.announce(text), () => {
      this.#shell.announce(`Deleted ${name}.`);
      this.#focusCurrent(true);
    });
  }

  /** The rename field over node `key`, at screen size, its left edge on the node's and centred on it. The view never moves. */
  #rename(key: string) {
    const rect = this.#rect(key);
    if (!rect) return;
    const kind = key.startsWith('rule:') ? 'rule' : 'fact';
    const place: Place = size => {
      const node = this.#screenRect(key) ?? rect;
      return this.#offMinimap(clampBox({ x: node.x, y: node.y + node.height / 2 - size.height / 2 }, size, this.#uncovered(), 12, formProblemRoom), size);
    };
    this.#forms.rename(kind, keyName(key), place, rect.width * this.#view.transform.k, renamed => {
      this.#focusWhenDrawn = kind === 'rule' ? ruleKey(renamed) : factKey(renamed);
      this.#render();
    });
  }
}

/** The node key of the held fact, if any. */
function heldKey(state: State): string | undefined {
  return state.held ? factKey(state.held.fact.name) : undefined;
}
