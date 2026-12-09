// The canvas: every rule and every fact is a node the user drags, wires, and
// arranges, left to right. Rules are cards, facts are pills, and wires are
// thin horizontal curves from a node's right edge to the next node's left
// edge. main.ts mounts it once into #graph-root.
//
// Structure, built once in mount and updated in place:
//   .graph-viewport      data-drop-zone="canvas"; pans and zooms through View; draws the dot grid
//     .graph-scene       one CSS transform for everything below
//       svg.graph-wires  the wires, the pending wire
//       .graph-nodes     the nodes, HTML, positioned by transform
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
import { deleteNote, edgeKey, factKey, factKind, nodeKeys, ruleKey, verdictMessage, type Edge, type FactInfo, type Graph, type Removal, type Verdict } from '../derive';
import { h, setText } from '../dom';
import { dragging, dragPoint, reaim, beginDragOnly, type ZoneDrop } from '../drag';
import { icon } from '../icons';
import type { Diagnostic, Fact, Layout, Op, Point } from '../protocol';
import type { Region, Shell } from '../region';
import { matchesQuery, validTargets, type State, type Store } from '../store';
import { applyAndSettle } from '../widgets/actions';
import { matchCount, orderMatches, stepMatch } from './find';
import { Forms, type Place, type PlaceholderKind } from './forms';
import { Minimap } from './minimap';
import { nearestRemaining, neighbour, stepTarget, wiredTo, type Direction } from './keys';
import {
  arrowPath, boundsOf, dockedResults, freeSpot, longWire, metrics, nameLines, nodeSize, organize, placeAll, pullPath, rectAt, reconcile, restsAsEnds, trunks, wireEnds, wireRoute,
  type Measure, type NodeContent, type Rect, type Size,
} from './layout';
import { Parts, round, setAttributes, svg } from './paint';
import { restPlates, type PlateFact, type PlateSide } from './plates';
import { besideBox, clampBox, keepPlace, placeKeeper, revealShift, showsAny, tierOf, View, type Insets, type Tier, type Transform } from './view';

declare global {
  interface Window {
    /**
     * Read-only snapshots for tests: node positions by key, the view transform,
     * the keys of nodes whose name is cut off although the node is below its
     * maximum width (always empty when sizing is right), and the zoom tier.
     */
    infergoCanvas?: { positions(): Record<string, Point>; transform(): Transform; truncated(): string[]; tier(): Tier };
  }
}

export const mount: Region = (root, store, shell) => {
  const canvas = new Canvas(root, store, shell);
  window.infergoCanvas = {
    positions: () => canvas.positions(), transform: () => ({ ...canvas.transform }), truncated: () => canvas.truncated(), tier: () => tierOf(canvas.transform.k),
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
  #pendingWire = svg('path', { class: 'wire-pending' });
  #nodeLayer = h('div', { class: 'graph-nodes' });
  #overlay = h('div', { class: 'graph-overlay' });
  #chrome = h('div', { class: 'graph-chrome' });
  #note = h('div', { class: 'graph-note', hidden: true, 'aria-hidden': 'true' });
  #toolbar = h('div', { class: 'graph-toolbar', role: 'toolbar', 'aria-label': 'Add to the canvas', 'data-no-pan': true });
  #zoom = h('div', { class: 'graph-zoom', role: 'toolbar', 'aria-label': 'Zoom', 'data-no-pan': true });

  #nodes = new Parts<HTMLDivElement>(this.#nodeLayer, () => h('div'));
  #wires = new Parts<SVGGElement>(this.#wireLayer);
  #minimap = new Minimap(centre => this.#centreOn(centre));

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
  /** The zoom tier drawn, and the zoom the label size was last set for. */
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
  /** Fact keys whose name plate shows in the overview tier, those whose plate sits after their out port, and the rules whose wiring shows: see #namedFacts. */
  #named = new Set<string>();
  #after = new Set<string>();
  #showing = new Set<string>();
  /** Facts named at rest in the overview tier, and the side of each plate: see #drawRestPlates. */
  #rest = new Map<string, PlateSide>();
  /** Waits for the view and the nodes to settle before placing the rest plates again. */
  #restTimer?: ReturnType<typeof setTimeout>;
  /** Results docked under or over their rule, from the last full wire drawing. */
  #docked = new Set<string>();
  /** The node focus was on and what it was wired to, kept while a model change may delete it. */
  #leaving?: { key: string; rect: Rect; wired: string[] };
  /** Unique ids for the clip paths of long wires. */
  #clipIds = 0;
  /** The radius of a resting wire's end discs, in canvas units: `longWire.end`, or more when that is under `longWire.screen` pixels on screen. */
  #endRadius = longWire.end;
  /** The resting wire whose end the pointer is on, shown whole. */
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
  #animation?: number;

  constructor(root: HTMLElement, store: Store, shell: Shell) {
    this.#root = root;
    this.#store = store;
    this.#shell = shell;
    this.#build();
    this.#view = new View(this.#viewport, transform => this.#applyTransform(transform), fitted => {
      this.#zoom.querySelector('[data-action="fit"]')?.setAttribute('aria-pressed', String(fitted));
    });
    this.#forms = new Forms(this.#overlay, store, () => this.#focusCurrent());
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
      if (this.#nodes.get(ruleKey(target))) this.#moveTo(ruleKey(target));
    }, { immediate: false });
    document.addEventListener('infergo:find-step', event => this.#syncFind((event as CustomEvent<{ delta: 1 | -1 }>).detail.delta));
    document.addEventListener('infergo:find-close', event => {
      if (!this.#findCurrent || !this.#nodes.get(this.#findCurrent)) return;
      event.preventDefault();
      this.#moveTo(this.#findCurrent);
    });
    new ResizeObserver(() => { this.#updateInsets(); this.#openView(); this.#minimap.view(this.#view.transform, this.#view.size); }).observe(this.#viewport);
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

  truncated(): string[] {
    const cut: string[] = [];
    for (const [key, item] of this.#nodes.entries()) {
      const name = item.element.querySelector<HTMLElement>('.node-name');
      const max = key.startsWith('rule:') ? metrics.rule.maxWidth : metrics.fact.maxWidth;
      if (name && name.scrollWidth > name.clientWidth && (this.#sizes.get(key)?.width ?? 0) < max) cut.push(key);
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
    this.#svg.append(this.#wireLayer, this.#pendingWire);
    this.#scene.append(this.#svg, this.#nodeLayer);
    this.#overlay.append(this.#note);
    this.#chrome.append(this.#toolbar, this.#zoom, this.#minimap.element);
    this.#viewport.append(this.#scene, this.#overlay, this.#chrome);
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
    this.#scene.style.transform = `translate(${round(x)}px, ${round(y)}px) scale(${round(k * 1000) / 1000})`;
    // The dot grid: a dot every 20 canvas units, every 40 or 80 when that would crowd under 10 px.
    let step = 20 * k;
    while (step < 10) step *= 2;
    this.#viewport.style.backgroundSize = `${round(step)}px ${round(step)}px`;
    this.#viewport.style.backgroundPosition = `${round(x - step / 2)}px ${round(y - step / 2)}px`;
    this.#drawTier(k);
    this.#drawEndRadius(k);
    this.#scheduleRestPlates();
    this.#forms.reposition();
    this.#drawNote(this.#store.state);
    this.#minimap.view({ x, y, k }, this.#view?.size ?? { width: this.#viewport.clientWidth, height: this.#viewport.clientHeight });
    if (this.#viewOpened) this.#rememberView();
  }

  /**
   * The zoom tier: `.overview` or `.far` on the viewport, and in overview the
   * one custom property, --zoom, that keeps labels, plates, and ports at
   * screen size. Tips name the node in the shapes tier, where no name shows,
   * so a tier change redraws nodes.
   */
  #drawTier(k: number) {
    const tier = tierOf(k);
    if (tier === 'overview' && this.#labelZoom !== k) {
      this.#labelZoom = k;
      this.#viewport.style.setProperty('--zoom', String(round(k * 1000) / 1000));
    }
    if (tier === this.#tier) return;
    this.#tier = tier;
    this.#viewport.classList.toggle('overview', tier === 'overview');
    this.#viewport.classList.toggle('far', tier === 'shapes');
    if (this.#ready) this.#drawNodes(this.#store.state);
  }

  /** Keeps a resting wire's two ends at least `longWire.screen` pixels long on screen when zoomed out. */
  #drawEndRadius(k: number) {
    const radius = round(Math.max(longWire.end, longWire.screen / k));
    if (radius === this.#endRadius) return;
    this.#endRadius = radius;
    for (const circle of this.#wireLayer.querySelectorAll('clipPath > circle')) circle.setAttribute('r', String(radius));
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
  }

  /** Dagre's layout of everything, or, if dagre fails, every node placed beside its neighbours. */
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
    for (const key of positions.keys()) this.#pending.delete(key);
    this.#positions = positions;
    this.#memory = memory;
    this.#graph = graph;
    if (changed && this.#arranged) this.#save();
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

  /**
   * Moves nodes to `target` positions in one 200 ms transition (none under
   * reduced motion), then calls `done`. `frame` runs after each step with the
   * eased progress, from 0 to 1, so the view can move in step. A newer call
   * cancels this one before `done`.
   */
  #animateTo(target: ReadonlyMap<string, Point>, done?: () => void, frame?: (ease: number) => void) {
    if (this.#animation !== undefined) cancelAnimationFrame(this.#animation);
    const from = new Map(this.#positions);
    const finish = () => {
      this.#animation = undefined;
      for (const [key, at] of target) if (this.#positions.has(key)) this.#positions.set(key, at);
      this.#drawPositions();
      this.#view.setBounds(this.#bounds());
      frame?.(1);
      done?.();
    };
    if (reducedMotion()) { finish(); return; }
    let start: number | undefined;
    const step = (now: number) => {
      start ??= now;
      const t = Math.min(1, (now - start) / 200);
      const ease = 1 - (1 - t) ** 3;
      for (const [key, to] of target) {
        const was = from.get(key);
        if (!was || !this.#positions.has(key)) continue;
        this.#positions.set(key, { x: was.x + (to.x - was.x) * ease, y: was.y + (to.y - was.y) * ease });
      }
      this.#drawPositions();
      frame?.(ease);
      if (t < 1) this.#animation = requestAnimationFrame(step);
      else finish();
    };
    this.#animation = requestAnimationFrame(step);
  }

  /**
   * Lays everything out again at the same zoom. The selected node, else the
   * node nearest the middle of the view, stays where it is on screen while
   * the others move around it; with no node in view, the first view follows.
   * Its Undo puts back the positions and the view from before.
   */
  #organize() {
    const state = this.#store.state;
    const before = new Map(this.#positions);
    const viewBefore = this.#view.transform;
    const after = this.#organized(state.graph);
    const { rule, fact } = state.selection;
    const keeper = placeKeeper(this.#rects(), viewBefore, this.#uncovered(), rule ? ruleKey(rule) : fact ? factKey(fact) : undefined);
    const from = keeper && before.get(keeper);
    // Saved once, when the final positions are on screen.
    this.#animateTo(after, () => {
      this.#save();
      if (!from) this.#view.open([...this.#rects().values()], true);
    }, from ? () => this.#view.set(keepPlace(viewBefore, from, this.#positions.get(keeper!) ?? from)) : undefined);
    this.#store.notify({
      kind: 'info', message: 'Organized',
      action: {
        label: 'Undo',
        run: () => {
          const viewNow = this.#view.transform;
          const mix = (a: number, b: number, t: number) => a + (b - a) * t;
          this.#animateTo(before, () => this.#save(), ease =>
            this.#view.set({ x: mix(viewNow.x, viewBefore.x, ease), y: mix(viewNow.y, viewBefore.y, ease), k: mix(viewNow.k, viewBefore.k, ease) }));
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
    for (const id of state.graph.rules.keys()) {
      const content: NodeContent = { kind: 'rule', name: id, problems: problems(ruleKey(id)) };
      sizes.set(ruleKey(id), nodeSize(content, this.#measure));
    }
    for (const info of state.graph.facts.values()) {
      const content: NodeContent = { kind: 'fact', name: info.name, problems: problems(factKey(info.name)) };
      sizes.set(factKey(info.name), nodeSize(content, this.#measure));
    }
    this.#sizes = sizes;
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
    this.#scheduleRestPlates();
    const waiting = this.#focusWhenDrawn;
    if (waiting && this.#nodes.get(waiting)) {
      this.#focusWhenDrawn = undefined;
      this.#store.select(waiting.startsWith('rule:') ? { rule: keyName(waiting) } : { fact: keyName(waiting) });
      this.#moveTo(waiting);
    } else if (focusedInside && !this.#nodeLayer.contains(document.activeElement) && !this.#forms.isOpen) {
      // The focused node went away (deleted): focus moves to the node that replaced it.
      this.#focusCurrent();
    }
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
   * What the overview tier names: the facts whose plate shows (a fact
   * hovered, focused, selected, held, under a pulled wire, or matching Find,
   * and the facts a hovered, focused, or selected rule reads and produces),
   * and those rules, which paint above the plates. A plate ends at the fact's
   * out port, over the pill, except for a result of such a rule, or a docked
   * result, which starts just after it: each extends away from the rule. The
   * rule hovered last keeps its facts named, on the same sides, while the
   * pointer moves on to one of them. While a wire is pulled only the fact it
   * carries and the fact under it are named, so the targets stay clear.
   */
  #namedFacts(state: State): { named: Set<string>; after: Set<string>; showing: Set<string> } {
    const named = new Set<string>(), showing = new Set<string>(), reads = new Set<string>(), results = new Set<string>();
    const show = (key: string | undefined, withWired: boolean) => {
      if (!key) return;
      if (key.startsWith('fact:')) { named.add(key); return; }
      if (!withWired) return;
      const rule = state.graph.rules.get(keyName(key));
      if (!rule) return;
      showing.add(key);
      for (const fact of rule.reads) { named.add(factKey(fact.name)); reads.add(factKey(fact.name)); }
      for (const fact of rule.produces) { named.add(factKey(fact.name)); results.add(factKey(fact.name)); }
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
    const after = new Set([...named].filter(key => !reads.has(key) && (results.has(key) || this.#docked.has(key))));
    return { named, after, showing };
  }

  /** Puts `named` on the facts and `showing` on the rules #namedFacts returns, touching only the nodes that change. */
  #drawNames(state: State) {
    const { named, after, showing } = this.#namedFacts(state);
    const toggle = (before: Set<string>, after: Set<string>, name: string) => {
      for (const key of before) if (!after.has(key)) this.#nodes.get(key)?.classList.remove(name);
      for (const key of after) if (!before.has(key)) this.#nodes.get(key)?.classList.add(name);
    };
    toggle(this.#named, named, 'named');
    toggle(this.#after, after, 'plate-after');
    toggle(this.#showing, showing, 'showing');
    this.#named = named;
    this.#after = after;
    this.#showing = showing;
  }

  /**
   * Places the rest plates once the view and the nodes have stood still for a
   * moment, never on every frame of a zoom, a pan, or a move. Outside the
   * overview tier they go at once.
   */
  #scheduleRestPlates() {
    clearTimeout(this.#restTimer);
    if (this.#tier !== 'overview') { this.#setRest(new Map()); return; }
    this.#restTimer = setTimeout(() => this.#drawRestPlates(), 150);
  }

  /**
   * In the overview tier, names the facts whose plates fit at rest (see
   * restPlates): inputs first, then requested outputs, then facts away from
   * their producer, then docked results, each clear of the rules' grown
   * cards, the other pills and plates, and the floating controls. It also
   * gives each rule the width of its grown card, where its out port goes.
   */
  #drawRestPlates() {
    if (this.#tier !== 'overview' || !this.#ready) return;
    const graph = this.#store.state.graph;
    const { k } = this.#view.transform;
    const unit = 1 / k;
    const blocked: Rect[] = [];
    for (const id of graph.rules.keys()) {
      const key = ruleKey(id), at = this.#positions.get(key), element = this.#nodes.get(key);
      const label = element?.querySelector<HTMLElement>('.node-label');
      if (!at || !element || !label) continue;
      blocked.push({ x: at.x - unit, y: at.y - unit, width: label.offsetWidth, height: label.offsetHeight });
      // The out port sits on the grown card's right edge, clear of the name (graph.css reads --grown).
      const grown = `${label.offsetWidth}px`;
      if (element.style.getPropertyValue('--grown') !== grown) element.style.setProperty('--grown', grown);
    }
    for (const control of [this.#toolbar, this.#zoom, this.#minimap.element]) {
      if (!control.offsetParent || getComputedStyle(control).visibility === 'hidden') continue;
      const rect = control.getBoundingClientRect();
      const corner = this.#view.toGraph({ x: rect.left, y: rect.top });
      blocked.push({ x: corner.x, y: corner.y, width: rect.width * unit, height: rect.height * unit });
    }
    const box = this.#viewport.getBoundingClientRect();
    const facts: PlateFact[] = [];
    for (const info of graph.facts.values()) {
      const key = factKey(info.name), pill = this.#rect(key);
      if (!pill) continue;
      const docked = this.#docked.has(key);
      // The plate's size on screen, as graph.css draws it: 11 px mono (12 px scaled), 6 px padding and a 1 px border each side.
      const text = this.#measure(info.name, 'fact') * 11 / 12;
      facts.push({
        key, pill, side: docked ? 'after' : 'before',
        priority: info.input ? 0 : info.requested ? 1 : docked ? 3 : 2,
        plate: { width: (text + 14 + 1) * unit, height: 18 * unit },
      });
    }
    const corner = this.#view.toGraph({ x: box.left, y: box.top });
    const free = this.#uncovered();
    this.#setRest(restPlates(facts, blocked, unit, { x: corner.x, y: corner.y, width: free.width * unit, height: free.height * unit }));
  }

  /** Puts `rest` and `rest-after` on the facts named at rest, touching only the nodes that change. */
  #setRest(rest: Map<string, PlateSide>) {
    for (const [key, side] of this.#rest) if (rest.get(key) !== side) this.#nodes.get(key)?.classList.remove('rest', 'rest-after');
    for (const [key, side] of rest) {
      if (this.#rest.get(key) === side) continue;
      const element = this.#nodes.get(key);
      element?.classList.add('rest');
      element?.classList.toggle('rest-after', side === 'after');
    }
    this.#rest = rest;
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
        this.#showing.has(key) && 'showing',
      ].filter(Boolean).join(' ');
      // While names are hidden, the tooltip names the rule.
      const named = this.#tier === 'shapes';
      setAttributes(element, {
        'data-node': key, 'data-rule': rule.id, 'data-drop-rule': rule.id, role: 'group', 'aria-roledescription': 'rule',
        'aria-label': ruleLabel(graph, rule.id, counts),
        'data-tip': named ? [rule.id, rule.requirement].filter(Boolean).join(' · ') : rule.requirement || undefined,
        'aria-keyshortcuts': 'Enter W A F2 Delete', 'aria-current': selection.rule === rule.id ? 'true' : undefined,
      });
      setText(element.querySelector('.node-name')!, rule.id);
      this.#drawLabel(element.querySelector<HTMLElement>('.node-label')!, rule.id);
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
        this.#named.has(key) && 'named',
        this.#after.has(key) && 'plate-after',
        this.#rest.has(key) && 'rest',
        this.#rest.get(key) === 'after' && 'rest-after',
      ].filter(Boolean).join(' ');
      setAttributes(element, {
        'data-node': key, 'data-fact': info.name, 'data-kind': kind, role: 'group', 'aria-roledescription': 'fact',
        'aria-label': factLabel(info, counts), 'data-tip': factTip(info, missing, this.#tier === 'shapes'), 'aria-keyshortcuts': 'W F2 Delete',
        'aria-current': selection.fact === info.name ? 'true' : undefined,
      });
      setText(element.querySelector('.node-name')!, info.name);
      setText(element.querySelector('.node-label')!, info.name);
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
      h('span', { class: 'node-label', 'aria-hidden': 'true' }),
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
      h('span', { class: 'node-label', 'aria-hidden': 'true' }),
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

  /** The overview label: the name in at most two lines, broken at a camel-case hump, each line on its own plate. */
  #drawLabel(label: HTMLElement, name: string) {
    if (label.dataset.name === name) return;
    label.dataset.name = name;
    const lines = nameLines(name);
    label.replaceChildren(h('span', { class: 'node-label-text' }, lines[1] ? `${lines[0]}\u200b${lines[1]}` : lines[0]));
  }

  #drawBadge(element: HTMLElement, counts: { errors: number; warnings: number } | undefined) {
    const badge = element.querySelector<HTMLElement>('.node-badge')!;
    const total = counts ? counts.errors + counts.warnings : 0;
    badge.hidden = !total;
    badge.className = `badge node-badge ${counts?.errors ? 'badge-error' : 'badge-warning'}`;
    setText(badge, total ? String(total) : '');
  }

  #place(element: HTMLElement, key: string) {
    const at = this.#positions.get(key);
    const size = this.#sizes.get(key);
    if (!at || !size) return;
    const transform = `translate(${round(at.x)}px, ${round(at.y)}px)`;
    if (element.style.transform !== transform) element.style.transform = transform;
    const width = `${size.width}px`;
    if (element.style.width !== width) element.style.width = width;
  }

  /** Redraws what depends on positions only, during a move or an animation. */
  #drawPositions() {
    for (const [key, item] of this.#nodes.entries()) this.#place(item.element, key);
    const state = this.#store.state;
    this.#drawWires(state);
    this.#drawPending(state);
    this.#drawNote(state);
    this.#drawMinimap(state);
    this.#scheduleRestPlates();
  }

  /**
   * Every wire's path, then its state. A forward wire bends around the nodes
   * and the elbow trunks it does not connect when it can do so cleanly, and a
   * backward wire goes around the nodes in its way when it can. A wire that is
   * long, or that still runs under a node it does not connect, rests as its
   * two ends: a copy clipped to discs around them is all that shows, and all
   * that takes the pointer, until it is shown whole (#drawWireStates).
   */
  #drawWires(state: State) {
    const { graph } = state;
    const rects = this.#rects();
    const trunkOf = trunks(graph, rects);
    // The unit a node belongs to: a docked result belongs to its rule, whose trunk is the wire's own.
    const unitOf = new Map<string, string>();
    for (const rule of graph.rules.keys()) for (const result of dockedResults(graph, rule, rects)) unitOf.set(result, ruleKey(rule));
    this.#docked = new Set(unitOf.keys());
    this.#wires.begin();
    for (const edge of graph.edges) {
      const key = edgeKey(edge);
      const rule = ruleKey(edge.rule), fact = factKey(edge.fact);
      const [from, to] = edge.kind === 'produce' ? [rule, fact] : [fact, rule];
      const source = rects.get(from), target = rects.get(to);
      if (!source || !target) continue;
      const group = this.#wires.part(key, '', g => {
        const id = `wire-ends-${++this.#clipIds}`;
        g.replaceChildren(
          svg('path', { class: 'wire-hit' }), svg('path', { class: 'wire-line' }),
          svg('clipPath', { id, clipPathUnits: 'userSpaceOnUse' }, undefined),
          svg('path', { class: 'wire-ends', 'clip-path': `url(#${id})` }), svg('path', { class: 'wire-arrow' }));
        g.children[2]!.append(svg('circle'), svg('circle'));
        g.style.setProperty('--ends', `url(#${id})`);
      });
      const own = new Set([from, to, unitOf.get(from), unitOf.get(to)]);
      const nodes = [...rects].flatMap(([node, rect]) => own.has(node) ? [] : [rect]);
      const others = [...trunkOf].flatMap(([unit, trunk]) => own.has(unit) ? [] : [trunk]);
      const route = wireRoute(source, target, edge.kind === 'produce', nodes, others);
      const [hit, line, clip, ends, head] = group.children;
      setAttributes(hit!, { d: route.d });
      setAttributes(line!, { d: route.d });
      setAttributes(head!, { d: arrowPath(target) });
      const long = restsAsEnds(route);
      group.classList.toggle('long', long);
      setAttributes(ends!, { d: long ? route.d : false });
      if (long) {
        const { start, tip } = wireEnds(route.d, target);
        const [first, last] = clip!.children;
        setAttributes(first!, { cx: round(start.x), cy: round(start.y), r: this.#endRadius });
        setAttributes(last!, { cx: round(tip.x), cy: round(tip.y), r: this.#endRadius });
      }
      setAttributes(group, { 'data-edge': key });
    }
    this.#wires.end();
    this.#drawWireStates(state);
  }

  /** Each wire's state classes only: lit, selected, dimmed, in error. Hover and focus changes redraw just these. */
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
    for (const edge of state.graph.edges) {
      const key = edgeKey(edge);
      const group = this.#wires.get(key);
      if (!group) continue;
      const rule = ruleKey(edge.rule), fact = factKey(edge.fact);
      const touches = (node?: string) => !!node && (node === rule || node === fact);
      const dim = held ? !cycle.has(key) && heldKey(state) !== (edge.kind === 'produce' ? rule : fact) : !!state.query && !matchesQuery(state, edge.rule) && !matchesQuery(state, edge.fact);
      const className = ['wire',
        group.classList.contains('long') && 'long',
        this.#findings.errorEdges.has(key) && 'error',
        cycle.has(key) && 'cycle',
        selectedEdge === key && 'selected',
        this.#openWire === key && 'open',
        touches(selectedKey) && 'near',
        touches(lit) && 'lit',
        dim && 'dim',
      ].filter(Boolean).join(' ');
      if (group.getAttribute('class') !== className) group.setAttribute('class', className);
    }
  }

  // The wire being pulled: from the held fact's out port to the aimed rule, or
  // to the pointer; from a rule's out port to the pointer.
  #drawPending(state: State) {
    let d: string | undefined;
    if (this.#pull?.moved) {
      const from = this.#rect(ruleKey(this.#pull.rule));
      if (from) d = pullPath({ x: from.x + from.width, y: from.y + from.height / 2 }, this.#pull.point, false);
    } else if (state.held) {
      const from = this.#rect(factKey(state.held.fact.name));
      const target = state.held.over && state.held.verdict?.ok ? this.#rect(ruleKey(state.held.over)) : undefined;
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
    const rect = over ? this.#rect(ruleKey(over)) : undefined;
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

  #focusCurrent() {
    const element = this.#current ? this.#nodes.get(this.#current) : undefined;
    if (!element) { this.#viewport.focus({ preventScroll: true }); return; }
    element.focus({ preventScroll: true });
    this.#revealCurrent();
  }

  #revealCurrent() {
    const rect = this.#current ? this.#rect(this.#current) : undefined;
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

  /** Pans so `rect` shows in the area the inspector does not cover. */
  #reveal(rect: Rect, margin = 24) {
    const size = this.#uncovered();
    const full = this.#view.size;
    if (size.width === full.width && size.height === full.height) { this.#view.reveal(rect, margin); return; }
    const { dx, dy } = revealShift(rect, this.#view.transform, size, margin);
    if (!dx && !dy) return;
    const { x, y, k } = this.#view.transform;
    this.#view.glideTo({ x: x + dx, y: y + dy, k });
  }

  /** A newly selected node is revealed once the inspector has shown and its cover is measured. */
  #revealSelected() {
    const { rule, fact } = this.#store.state.selection;
    const key = rule ? ruleKey(rule) : fact ? factKey(fact) : undefined;
    if (key) requestAnimationFrame(() => { const rect = this.#rect(key); if (rect) this.#reveal(rect); });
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

  #moveTo(key: string) {
    this.#current = key;
    this.#syncTabStops();
    this.#focusCurrent();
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

    // The pointer on a resting wire's end shows it whole, and it stays whole while the pointer is on it.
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
    this.#press = {
      key, pointerId: event.pointerId, start: client, last: client, grab: { x: pointer.x - at.x, y: pointer.y - at.y }, origin: at, moved: false, element,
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

  /** Moves the pressed node under the pointer, which may have moved or had the canvas pan beneath it. */
  #followPress() {
    const press = this.#press;
    if (!press?.moved) return;
    const pointer = this.#view.toGraph(press.last);
    this.#moveNode(press.key, { x: Math.round(pointer.x - press.grab.x), y: Math.round(pointer.y - press.grab.y) }, press.carried);
    this.#drawPositions();
  }

  #onPointerUp(event: PointerEvent) {
    const press = this.#press;
    if (press && event.pointerId === press.pointerId) {
      this.#press = undefined;
      if (press.moved) {
        this.#endMove(press);
        this.#view.setBounds(this.#bounds());
        this.#save();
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
        this.#drawPositions();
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

  /** N, I, or a click on a tile: a placeholder at the centre of the view, clear of other nodes. */
  #createAtCentre(kind: 'rule' | 'input') {
    const { width, height } = this.#view.size;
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
      return clampBox({ x: at.x - anchor.offset.x, y: at.y - anchor.offset.y }, size, this.#uncovered(), 12, formProblemRoom);
    };
  }

  /** The screen rect of node `key` now, in overlay pixels. */
  #screenRect(key: string): Rect | undefined {
    const rect = this.#rect(key);
    if (!rect) return undefined;
    const at = this.#toScreen(rect);
    const k = this.#view.transform.k;
    return { x: at.x, y: at.y, width: rect.width * k, height: rect.height * k };
  }

  /** Sends an operation that creates node `key`, which appears at `at`, selected and focused. */
  async #create(op: Op, key: string, at: Point): Promise<string | undefined> {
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
      return node ? besideBox(node, size, this.#uncovered()) : { x: 12, y: 12 };
    };
    // Once deleted, focus goes to the node #settleCurrent chose: a neighbour along a wire, else the nearest node.
    this.#forms.confirmDelete(`${question} ${note}`, op, place, text => this.#shell.announce(text), () => {
      this.#shell.announce(`Deleted ${name}.`);
      this.#focusCurrent();
    });
  }

  /** The rename field over node `key`, at screen size, its left edge on the node's and centred on it. The view never moves. */
  #rename(key: string) {
    const rect = this.#rect(key);
    if (!rect) return;
    const kind = key.startsWith('rule:') ? 'rule' : 'fact';
    const place: Place = size => {
      const node = this.#screenRect(key) ?? rect;
      return clampBox({ x: node.x, y: node.y + node.height / 2 - size.height / 2 }, size, this.#uncovered(), 12, formProblemRoom);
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
