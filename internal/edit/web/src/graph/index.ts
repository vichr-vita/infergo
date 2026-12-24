// The canvas: every rule and every fact is a node the user drags, wires, and
// arranges, left to right. Rules are cards, facts are pills, and wires are
// thin horizontal curves from a node's right edge to the next node's left
// edge. main.ts mounts it once into #graph-root.
//
// Structure, built once in mount and updated in place:
//   .graph-viewport      data-drop-zone="canvas"; pans and zooms through View; draws the dot grid
//     canvas.graph-sky, .graph-dust, .graph-veil   Space mode only: the sky, the dust under the nodes, the veil
//     .graph-scene       one CSS transform for everything below
//       svg.graph-wires  the wires, and the light the pointer casts on the nearest one (Space mode)
//       canvas.wire-wave the wave of light through the wires (Space mode), over the view: see wave.ts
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
// Motion. `#positions` are the anchors, and a node is drawn at its anchor plus
// the offset Motion gives it (#shown): motion.ts has the springs, the frame
// loop, the glide, and the one-shot effects. In Space mode every node also
// floats a little around that (float.ts), on the compositor, and its wires
// follow on the sky's beat (#bent).
import {
  clusterForNode, clusterKey, compactableFacts, compactOwnerOf, deleteNote, edgeKey, factKey, factKind, fileClusterMembers, fileScope, hubDegree, isFoldableHub, lineageOf, nodeKeys, ruleFiles, ruleKey, verdictMessage,
  type CompactMap, type Edge, type FactInfo, type Graph, type Removal, type Verdict,
} from '../derive';
import { h, setText } from '../dom';
import { dragging, dragPoint, reaim, beginDragOnly, type ZoneDrop } from '../drag';
import { roleMark, typeGlyph } from '../glyphs';
import { icon, type IconName } from '../icons';
import type { Diagnostic, Fact, Layout, Op, OpenRequest, Point } from '../protocol';
import type { Region, Shell } from '../region';
import { hasSelection, matchesFact, matchesNode, matchesQuery, matchesRule, validTargets, type Selection, type State, type Store } from '../store';
import { factTypeKind, typeText } from '../typekind';
import { applyAndSettle, copyText } from '../widgets/actions';
import { provideMenu, type Menu, type MenuRequest } from '../widgets/menu';
import { matchCount, orderMatches, stepMatch } from './find';
import { Forms, type Place, type PlaceholderKind } from './forms';
import { canvasItems, edgeItems, factItems, ruleItems, type CanvasCommands } from './menu';
import { Minimap } from './minimap';
import { nearestRemaining, neighbour, stepTarget, wiredTo, type Direction } from './keys';
import {
  arrowPath, bentPath, boundsOf, dockedResults, fileFrames, freeSpot, heldRoute, looseRoute, nearestFree, metrics, nameLines, nodeSize, organize, overlaps, placeAll, pullPath, rectAt, reconcile, routeMidpoint, spacing, trunks, tuning, wireRoute,
  type Measure, type NodeContent, type Rect, type Route, type Size,
} from './layout';
import { Dust, type Glow } from './dust';
import { Float } from './float';
import { Flashlight, flashlight, nearestWire, polylineOf, type Polyline } from './flashlight';
import { declutter, factBox, factSize, overviewSizes, partsAt, ruleBox, ruleSize, type Overview, type OverviewFact, type OverviewRule } from './overview';
import { Parts, round, setAttributes, svg } from './paint';
import { Motion, type Held } from './motion';
import { Starfield } from './starfield';
import { Wave } from './wave';
import { besideBox, clampBox, clearOf, fitTransform, keepPlace, placeKeeper, revealShift, showsAny, tierOf, View, type Insets, type Tier, type Transform } from './view';
import { focusQuietly } from '../widgets/tooltip';
import { currentTheme, leavingSpace } from '../theme';
import { effects } from '../effects';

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
      /** Whether nodes float (Space mode) and whether stepped, whether the float stands still with the sky, and how far each node floats for its wires now. */
      float(): { on: boolean; stepped: boolean; still: boolean; offsets: Record<string, Point> };
      /** The keys of the wires the wave through the wires (wave.ts) lights now. */
      wave(): string[];
    };
  }
}

export const mount: Region = (root, store, shell) => {
  const canvas = new Canvas(root, store, shell);
  window.infergoCanvas = {
    positions: () => canvas.positions(), transform: () => ({ ...canvas.transform }), truncated: () => canvas.truncated(), tier: () => tierOf(canvas.transform.k),
    motion: () => canvas.motion(),
    float: () => canvas.float(),
    wave: () => canvas.wave(),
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
  const fonts = { rule: `600 12px ${sans}`, fact: `400 12px ${mono}`, badge: `500 11px ${sans}`, chip: `400 10px ${mono}` };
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

/** Whether the primary pointer can point precisely: only then does the pointer light the wires (#lightNearestWire). */
const finePointer = matchMedia('(pointer: fine)');

/** Room kept under a naming form, inside the visible canvas, for the problem line it may show. */
const formProblemRoom = 32;

/** Where the last pan and zoom of a ruleset are remembered in localStorage. */
const viewStorageKey = (state: State) => `infergo.view:${state.model.package}:${state.model.files.map(file => file.path).join(',')}`;

/** Where view-only preferences (such as folded hub nodes) are remembered in localStorage. */
const prefsStorageKey = (state: State) => `infergo.prefs:${state.model.package}:${state.model.files.map(file => file.path).join(',')}`;

/** Offsets are drawn to this many screen pixels: see #shown. */
const drawnStep = 1;

const onAnchor: Point = { x: 0, y: 0 };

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

function factLabel(info: FactInfo, type: string, counts?: { errors: number; warnings: number }): string {
  const origin = info.input ? 'input' : info.producers.length ? `from ${info.producers.join(' and ')}` : 'no producer';
  const problems = problemsText(counts);
  return `${info.name}, ${type}, ${info.requested ? 'requested output, ' : ''}${origin}. Read by ${plural(info.readers.length, 'rule')}.${problems ? ` ${problems}.` : ''}`;
}

/** A rule's tooltip: its requirement, and its name too when `named`, where the card hides or shortens it. */
function ruleTip(rule: { id: string; requirement?: string }, named: boolean): string | undefined {
  return named ? [rule.id, rule.requirement].filter(Boolean).join(' · ') : rule.requirement || undefined;
}

/**
 * A fact's tooltip: its type (with its kind where the spelling does not say
 * it, see typeText) and its role, which the pill shows only as icons; also its
 * name when `named`, in the shapes tier where no name shows.
 */
function factTip(info: FactInfo, type: string, missing: boolean, named: boolean): string {
  const kind = missing ? 'no producer' : info.input ? 'input' : info.requested ? 'requested output' : 'derived';
  return `${named ? `${info.name} · ` : ''}${type} · ${kind}`;
}

const keyName = (key: string) => key.slice(key.indexOf(':') + 1);

/** A toolbar tile being dragged: a click past no threshold, else a ghost that follows the pointer. */
type TileDrag = { kind: 'rule' | 'input'; pointerId: number; start: Point; last: Point; moved: boolean; ghost?: HTMLElement; button: HTMLElement };

/** Where a naming form sits: its top-left at canvas point `at` on screen, moved back by `offset` screen pixels. */
type Anchor = { at: Point; offset: Point };

class Canvas implements CanvasCommands {
  #root: HTMLElement;
  #store: Store;
  #shell: Shell;
  #measure = canvasMeasure();

  #viewport = h('div', { class: 'graph-viewport', 'data-drop-zone': 'canvas', tabindex: -1, role: 'group', 'aria-label': 'Rules and facts', 'aria-describedby': 'graph-help' });
  #scene = h('div', { class: 'graph-scene' });
  #groupLayer = h('div', { class: 'graph-groups' });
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

  #groups = new Parts<HTMLDivElement>(this.#groupLayer, () => h('div'));
  #nodes = new Parts<HTMLDivElement>(this.#nodeLayer, () => h('div'));
  #wires = new Parts<SVGGElement>(this.#wireLayer);
  #topWires = new Parts<SVGGElement>(this.#topLayer);
  /**
   * For each wire, its path and its arrowhead between its two nodes' anchors, and those nodes: what #bend draws. `trunk`
   * names the trunk a wire into a docked result runs down with the others on it, which the wave (wave.ts) runs down as one.
   */
  #routes = new Map<string, { route: Route; source: Rect; target: Rect; from: string; to: string; count?: number; held?: { produce: boolean }; trunk?: string }>();
  /** Top-left corner of each currently collapsed file cluster card (`cluster:<file>`), derived from its member anchors. */
  #clusterPositions = new Map<string, Point>();
  /** Aggregated external wires touching collapsed file clusters, keyed by `cluster-wire:<from>><to>`. */
  #clusterWires = new Map<string, { id: string; from: string; to: string; edges: Edge[] }>();
  /** Fact name currently hovered on an inline compact result chip, so leaving clears only our highlight. */
  #compactHover?: string;
  #minimap = new Minimap(centre => this.#centreOn(centre));
  #float = new Float({ floated: keys => this.#drawFloated(keys), busy: () => this.#busy() });
  #dust = new Dust({ nodes: () => this.#dustNodes() });
  #wave = new Wave({ wires: () => this.#waveWires(), wire: key => this.#waveWire(key), busy: () => this.#busy() });
  #sky = new Starfield(() => this.#busy(), () => this.#dust.beat(), alive => { this.#float.pulse(alive); this.#wave.beat(alive); });
  #flashlight = new Flashlight();
  /** Where a fine pointer is over the canvas, in client pixels, for the flashlight; undefined while it is elsewhere. */
  #pointer?: Point;
  /** The pending frame that aims the flashlight. */
  #aimFrame?: number;
  /** Each wire's drawn path flattened, kept while the path stays the same. */
  #polylines = new Map<string, { d: string; polyline: Polyline }>();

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
  /** The node whose rename field is open: it holds still (float.ts). */
  #renaming?: string;
  /** The transform each node element was last placed with (#place). */
  #placed = new WeakMap<HTMLElement, string>();
  /** Fact keys named on demand in the overview tier, and the rules whose wiring shows: see #namedFacts. */
  #named = new Set<string>();
  #showing = new Set<string>();
  /** The looks of the overview tier, decided when the view last settled (see #drawOverview); undefined outside it. */
  #overview?: Overview;
  /** Each node's name width at 12 px in canvas units: a rule's on one line and, with a hump, on two; a fact's. */
  #texts = new Map<string, { one: number; two?: number }>();
  #compactRules = new Set<string>();
  /** The facts whose pills end in a role mark (roleMark), which widens them. */
  #roles = new Set<string>();
  /** Waits for the view and the nodes to settle before deciding the overview's looks and the wires' ends again. */
  #settleTimer?: ReturnType<typeof setTimeout>;
  /** Results docked under or over their rule, from the last full wire drawing. */
  #docked = new Set<string>();
  /** The node focus was on and what it was wired to, kept while a model change may delete it. */
  #leaving?: { key: string; rect: Rect; wired: string[] };
  /** The wire the pointer is on, lit while it stays there. */
  #openWire?: string;
  /** The wire whose menu a long press opened, drawn as selected until the menu closes. */
  #menuWire?: string;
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

  #motion = new Motion({
    graph: () => this.#store.state.graph,
    anchors: () => this.#positions,
    rects: () => this.#rects(),
    held: () => this.#held(),
    drawPositions: () => this.#drawPositions(),
    drawDrifted: keys => this.#drawDrifted(keys),
    drawWires: () => this.#drawWires(this.#store.state),
    viewGliding: () => this.#view.gliding,
    freshEnded: key => {
      this.#nodes.get(key)?.classList.remove('fresh');
      this.#drawWireStates(this.#store.state);
    },
    scene: this.#scene,
    nodeLayer: this.#nodeLayer,
    topWires: this.#topSvg,
    node: key => this.#nodes.get(key),
    wirePath: key => this.#wires.get(key)?.querySelector('.wire-line')?.getAttribute('d') ?? undefined,
  });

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
    this.#hydratePrefs();
    store.watch(s => [s.foldedHubs, s.compactResults, s.collapsedFiles], () => this.#persistPrefs(), { immediate: false });
    store.watch(s => [s.graph, s.check, s.selection, s.held, s.query, s.highlight, s.isolated, s.fileFilter, s.foldedHubs, s.compactResults, s.collapsedFiles], () => this.#render());
    store.watch(s => [s.query, s.graph, s.collapsedFiles, s.compactResults], () => this.#syncFind(), { immediate: false });
    store.watch(s => s.selection, () => this.#revealSelected(), { immediate: false });
    store.watch(s => s.isolated, isolated => {
      if (isolated) requestAnimationFrame(() => this.#fitLineage());
    }, { immediate: false });
    document.addEventListener('infergo:fit-file', event => this.#fitFile((event as CustomEvent<{ file: string }>).detail.file));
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
    document.addEventListener('infergo:find-step', event => this.#syncFind((event as CustomEvent<{ delta: 1 | -1 }>).detail.delta));
    document.addEventListener('infergo:find-close', event => {
      if (!this.#findCurrent) return;
      const collapsed = clusterForNode(store.state.graph, this.#findCurrent, this.#activeCollapsed(store.state));
      if (collapsed) store.expandFile(collapsed);
      let target = this.#findCurrent;
      if (!this.#nodes.get(target) && store.state.compactResults && target.startsWith('fact:')) {
        const owner = compactOwnerOf(store.state.graph, keyName(target));
        if (owner) {
          store.select({ fact: keyName(target) });
          target = ruleKey(owner);
        }
      }
      if (!this.#nodes.get(target)) return;
      event.preventDefault();
      this.#moveTo(target);
    });
    new ResizeObserver(() => {
      this.#updateInsets(); this.#openView(); this.#minimap.view(this.#view.transform, this.#view.size);
      this.#sky.view(this.#view.transform, this.#view.size); this.#dust.view(this.#view.transform, this.#view.size);
      this.#wave.view(this.#view.transform, this.#view.size);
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
    return this.#motion.snapshot();
  }

  float(): { on: boolean; stepped: boolean; still: boolean; offsets: Record<string, Point> } {
    return this.#float.snapshot();
  }

  wave(): string[] {
    return this.#wave.lit();
  }

  truncated(): string[] {
    const cut: string[] = [];
    for (const [key, item] of this.#nodes.entries()) {
      const name = item.element.querySelector<HTMLElement>('.node-name');
      const max = key.startsWith('cluster:') ? metrics.cluster.maxWidth
        : key.startsWith('rule:') ? metrics.rule.maxWidth : metrics.fact.maxWidth;
      // A name shortened on purpose below the detail floor (`.shortened`) is not cut off.
      if (name && !item.element.classList.contains('shortened') && name.scrollWidth > name.clientWidth && (this.#sizes.get(key)?.width ?? 0) < max) {
        cut.push(key);
        continue;
      }
      if (key.startsWith('rule:') && (this.#sizes.get(key)?.width ?? 0) < max) {
        for (const chip of item.element.querySelectorAll<HTMLElement>('.node-compact-result-name')) {
          if (chip.scrollWidth > chip.clientWidth) { cut.push(key); break; }
        }
      }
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
    const compact = h('button', {
      type: 'button', class: 'btn btn-ghost btn-icon', 'data-action': 'compact',
      'aria-label': 'Compact results', 'aria-pressed': 'false', 'data-tip': 'Compact results', 'data-tip-kbd': 'C', 'aria-keyshortcuts': 'C',
    }, icon('fold-vertical'));
    this.#toolbar.append(tile('rule', 'Rule', 'New rule', 'N'), tile('input', 'Input', 'New input', 'I'), h('span', { class: 'graph-divider', role: 'separator' }), organize, compact);
    const zoomButton = (action: string, name: 'minus' | 'plus' | 'maximize', label: string, kbd: string) =>
      h('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'data-action': action, 'aria-label': label, 'data-tip': label, 'data-tip-kbd': kbd }, icon(name));
    this.#zoom.append(zoomButton('zoom-out', 'minus', 'Zoom out', '-'), zoomButton('zoom-in', 'plus', 'Zoom in', '+'), zoomButton('fit', 'maximize', 'Fit', '0'));
    this.#svg.append(this.#wireLayer, this.#flashlight.element);
    this.#topSvg.append(this.#topLayer, this.#pendingWire);
    this.#scene.append(this.#groupLayer, this.#svg, this.#wave.element, this.#nodeLayer, this.#topSvg);
    this.#overlay.append(this.#note);
    this.#chrome.append(this.#toolbar, this.#zoom, this.#minimap.element);
    this.#viewport.append(this.#sky.element, this.#dust.element, this.#sky.veil, this.#scene, this.#overlay, this.#chrome);
    this.#root.classList.add('graph');
    this.#root.append(this.#viewport, h('p', { id: 'graph-help', class: 'sr-only' },
      'Arrow keys move between nodes along wires. Alt with an arrow moves the node. Enter opens a rule in the code editor. '
      + 'W picks up a fact, A adds a read, N adds a rule, I adds an input, F2 renames, Delete removes. Shift F10 opens the menu.'));
  }

  #updateInsets() {
    const left = this.#toolbar.offsetLeft + this.#toolbar.offsetWidth + 16;
    const insets: Insets = { top: 24, right: 24, bottom: 24, left: Number.isFinite(left) && left > 16 ? left : 88 };
    this.#view.setInsets(insets);
  }

  #applyTransform({ x, y, k }: Transform) {
    this.#motion.viewMoved();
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
    this.#dust.view({ x, y, k }, size);
    this.#wave.view({ x, y, k }, size);
    this.#aimFlashlight();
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

  /** Restores view-only preferences (folded hubs, compact results, collapsed files) for this ruleset from localStorage. */
  #hydratePrefs() {
    try {
      const raw = localStorage.getItem(prefsStorageKey(this.#store.state));
      if (!raw) return;
      const saved = JSON.parse(raw) as { foldedHubs?: unknown; compactResults?: unknown; collapsedFiles?: unknown };
      if (Array.isArray(saved?.foldedHubs)) {
        this.#store.setFoldedHubs(saved.foldedHubs.filter((item): item is string => typeof item === 'string'));
      }
      if (typeof saved?.compactResults === 'boolean') {
        this.#store.setCompactResults(saved.compactResults);
      }
      if (Array.isArray(saved?.collapsedFiles)) {
        this.#store.setCollapsedFiles(saved.collapsedFiles.filter((item): item is string => typeof item === 'string'));
      }
    } catch { /* Storage unavailable or malformed: defaults apply. */ }
  }

  /** Persists view-only preferences (folded hubs, compact results, collapsed files) for this ruleset to localStorage. */
  #persistPrefs() {
    try {
      const { foldedHubs: hubs, compactResults, collapsedFiles: collapsed } = this.#store.state;
      const foldedHubs = [...hubs].sort();
      const collapsedFiles = [...collapsed].sort();
      const payload: { foldedHubs?: string[]; compactResults?: boolean; collapsedFiles?: string[] } = {};
      if (foldedHubs.length) payload.foldedHubs = foldedHubs;
      if (compactResults) payload.compactResults = true;
      if (collapsedFiles.length) payload.collapsedFiles = collapsedFiles;
      const key = prefsStorageKey(this.#store.state);
      if (Object.keys(payload).length) localStorage.setItem(key, JSON.stringify(payload));
      else localStorage.removeItem(key);
    } catch { /* Storage unavailable or full: preferences last for the session. */ }
  }

  /** Collapsed files currently active (empty when the ruleset has fewer than 2 rule-bearing files). */
  #activeCollapsed(state: State): ReadonlySet<string> {
    return state.collapsedFiles.size && ruleFiles(state.graph).size >= 2 ? state.collapsedFiles : emptySet;
  }

  /** Compactable 1:1 result map when Compact Results mode is ON, else undefined. */
  #compactMap(state: State): CompactMap | undefined {
    return state.compactResults ? compactableFacts(state.graph) : undefined;
  }

  /** Every canvas node key currently hidden (compact-folded facts and members of collapsed file clusters). */
  #hiddenNodes(state: State): Set<string> {
    const hidden = new Set<string>();
    const compact = this.#compactMap(state);
    if (compact) for (const name of compact.ownerOf.keys()) hidden.add(factKey(name));
    for (const file of this.#activeCollapsed(state)) {
      for (const member of fileClusterMembers(state.graph, file)) hidden.add(member);
    }
    return hidden;
  }

  /** Diagnostic counts summed across every member rule and fact of `file`'s cluster. */
  #clusterFindings(graph: Graph, file: string): { errors: number; warnings: number } {
    let errors = 0, warnings = 0;
    for (const member of fileClusterMembers(graph, file)) {
      const counts = this.#findings.counts.get(member);
      if (counts) { errors += counts.errors; warnings += counts.warnings; }
    }
    return { errors, warnings };
  }

  /** Number of rules declared in `file`. */
  #clusterRuleCount(graph: Graph, file: string): number {
    let count = 0;
    for (const rule of graph.rules.values()) if (rule.file === file) count++;
    return count;
  }

  /** Recomputes each collapsed file cluster card's centre-based top-left from its members' v1 positions. */
  #recomputeClusterPositions(state: State, skipKey?: string) {
    const collapsed = this.#activeCollapsed(state);
    const activeKeys = new Set<string>();
    const all = this.#allRects();
    for (const file of collapsed) {
      const key = clusterKey(file);
      activeKeys.add(key);
      if (key === skipKey && this.#clusterPositions.has(key)) continue;
      const memberRects: Rect[] = [];
      for (const member of fileClusterMembers(state.graph, file)) {
        const rect = all.get(member);
        if (rect) memberRects.push(rect);
      }
      const memberBounds = boundsOf(memberRects);
      const size = this.#sizes.get(key);
      if (!memberBounds || !size) continue;
      this.#clusterPositions.set(key, {
        x: Math.round(memberBounds.x + memberBounds.width / 2 - size.width / 2),
        y: Math.round(memberBounds.y + memberBounds.height / 2 - size.height / 2),
      });
    }
    for (const key of [...this.#clusterPositions.keys()]) {
      if (!activeKeys.has(key)) this.#clusterPositions.delete(key);
    }
  }

  /** Pans, keeping the zoom, so `centre` (canvas units) is at the middle of the canvas. The minimap's press. */
  #centreOn(centre: Point) {
    const { width, height } = this.#view.size;
    const k = this.#view.transform.k;
    this.#view.set({ x: width / 2 - centre.x * k, y: height / 2 - centre.y * k, k });
  }

  /** Redraws the minimap's visible nodes (including collapsed clusters, omitting hidden members), then its outline of the view. */
  #drawMinimap(state: State) {
    const rules: Rect[] = [], facts: Rect[] = [], outputs: Rect[] = [], errors: Rect[] = [], dimRules: Rect[] = [], dimFacts: Rect[] = [];
    const lineage = hasSelection(state.selection) ? lineageOf(state.graph, state.selection) : undefined;
    const scope = state.fileFilter.size ? fileScope(state.model, state.graph, state.fileFilter) : undefined;
    for (const [key, rect] of this.#rects()) {
      if (key.startsWith('cluster:')) {
        const file = keyName(key);
        const members = fileClusterMembers(state.graph, file);
        const inLineage = !lineage || [...members].some(m => lineage.lineageNodes.has(m));
        const matches = !state.query || matchesQuery(state, file) || [...members].some(m => matchesNode(state, m));
        const inScope = !scope || state.fileFilter.has(file) || [...members].some(m => scope.primaryNodes.has(m) || scope.boundaryNodes.has(m));
        const dimmed = (!!lineage && !inLineage) || !matches || (!lineage && !inScope);
        if (dimmed) { dimRules.push(rect); continue; }
        if (this.#clusterFindings(state.graph, file).errors > 0) errors.push(rect);
        else rules.push(rect);
        continue;
      }
      const isRule = key.startsWith('rule:');
      const dimmed = (!!lineage && !lineage.lineageNodes.has(key))
        || (!!state.query && !matchesNode(state, key))
        || (!lineage && !!scope && !scope.primaryNodes.has(key) && !scope.boundaryNodes.has(key));
      if (dimmed) {
        (isRule ? dimRules : dimFacts).push(rect);
        continue;
      }
      if ((this.#findings.counts.get(key)?.errors ?? 0) > 0) errors.push(rect);
      else if (!isRule && state.graph.facts.get(keyName(key))?.requested) outputs.push(rect);
      else (isRule ? rules : facts).push(rect);
    }
    const { rule, fact } = state.selection;
    let selected = rule ? this.#rect(ruleKey(rule)) : fact ? this.#rect(factKey(fact)) : undefined;
    if (!selected && fact && state.compactResults) {
      const owner = compactOwnerOf(state.graph, fact);
      if (owner) selected = this.#rect(ruleKey(owner));
    }
    this.#minimap.nodes({ rules, facts, outputs, errors, dimRules, dimFacts, selected }, this.#bounds());
    this.#minimap.view(this.#view.transform, this.#view.size);
  }

  /** Smoothly glides the viewport to frame the given node keys inside the uncovered canvas. */
  #fitKeys(keys: Iterable<string>) {
    const rects: Rect[] = [];
    for (const key of keys) {
      const rect = this.#drawnRect(key) ?? this.#rect(key);
      if (rect) rects.push(rect);
    }
    const bounds = boundsOf(rects);
    const area = this.#uncovered();
    if (!bounds || !area.width || !area.height) return;
    const left = this.#toolbar.offsetLeft + this.#toolbar.offsetWidth + 16;
    const insets: Insets = { top: 24, right: 24, bottom: 24, left: Number.isFinite(left) && left > 16 ? left : 88 };
    this.#view.glideTo(fitTransform(bounds, area.width, area.height, insets));
  }

  #fitLineage() {
    const state = this.#store.state;
    if (!state.isolated || !hasSelection(state.selection)) return;
    const { lineageNodes } = lineageOf(state.graph, state.selection);
    if (lineageNodes.size) this.#fitKeys(lineageNodes);
  }

  #fitFile(file: string) {
    const state = this.#store.state;
    if (this.#activeCollapsed(state).has(file)) {
      this.#fitKeys([clusterKey(file)]);
      return;
    }
    const { primaryNodes } = fileScope(state.model, state.graph, new Set([file]));
    if (primaryNodes.size) this.#fitKeys(primaryNodes);
  }

  #toScreen(point: Point): Point {
    const { x, y, k } = this.#view.transform;
    return { x: point.x * k + x, y: point.y * k + y };
  }

  #rect(key: string): Rect | undefined {
    const at = key.startsWith('cluster:') ? this.#clusterPositions.get(key) : this.#positions.get(key);
    const size = this.#sizes.get(key);
    return at && size ? rectAt(at, size) : undefined;
  }

  /** Rects for every v1 node in `#positions` (regardless of view-only folding or cluster collapse). */
  #allRects(): Map<string, Rect> {
    const rects = new Map<string, Rect>();
    for (const [key, at] of this.#positions) {
      const size = this.#sizes.get(key);
      if (size) rects.set(key, rectAt(at, size));
    }
    return rects;
  }

  /** Rects for every currently visible canvas node (excluding compact-folded facts and collapsed cluster members, including cluster cards). */
  #rects(): Map<string, Rect> {
    const state = this.#store.state;
    const hidden = this.#hiddenNodes(state);
    const rects = new Map<string, Rect>();
    for (const key of this.#positions.keys()) {
      if (hidden.has(key)) continue;
      const rect = this.#rect(key);
      if (rect) rects.set(key, rect);
    }
    for (const file of this.#activeCollapsed(state)) {
      const key = clusterKey(file);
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
    const at = key.startsWith('cluster:') ? this.#clusterPositions.get(key) : this.#positions.get(key);
    const drift = this.#drift(key);
    return !at || drift === onAnchor ? at : { x: at.x + drift.x, y: at.y + drift.y };
  }

  /** How far node `key` is drawn from its anchor: `onAnchor` itself when it is on it. */
  #drift(key: string): Point {
    const offset = this.#motion.offset(key);
    if (!offset) return onAnchor;
    const step = drawnStep / this.#view.transform.k;
    return { x: Math.round(offset.x / step) * step, y: Math.round(offset.y / step) * step };
  }

  #shownRect(key: string): Rect | undefined {
    const at = this.#shown(key), size = this.#sizes.get(key);
    return at && size ? rectAt(at, size) : undefined;
  }

  /** How far node `key` is drawn from its anchor for its wires: its offset (#drift) and its float (float.ts); `onAnchor` itself when on it. */
  #bent(key: string): Point {
    const drift = this.#drift(key), float = this.#float.offset(key);
    return float ? { x: drift.x + float.x, y: drift.y + float.y } : drift;
  }

  /** Node `key`'s box where it is drawn for its wires (#bent). */
  #floatedRect(key: string): Rect | undefined {
    const rect = this.#shownRect(key), float = this.#float.offset(key);
    return rect && float ? { ...rect, x: rect.x + float.x, y: rect.y + float.y } : rect;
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
    this.#motion.arrive();
  }

  /**
   * The first layout of a ruleset with no saved positions: dagre's layout of
   * everything, or, if dagre fails, every node placed beside its neighbours,
   * since the page needs some position for each node to draw at all.
   */
  #organized(graph: Graph): Map<string, Point> {
    try {
      return organize(graph, this.#sizes, tuning, { compact: this.#store.state.compactResults });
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
    this.#motion.syncWorld();
    // An undo or an edit in the IDE may bring many wires at once; only a wire or two reads as a snap.
    if (joined.length <= 2) for (const edge of joined) this.#motion.snap(edge);
    for (const key of landed) this.#motion.land(key);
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

  /**
   * The nodes of a move under way, for Motion's world: the pressed node and
   * the results it carries, at the anchors they were picked up from, and how
   * far the pressed node's anchor is from there now.
   */
  #held(): Held | undefined {
    const press = this.#press?.moved ? this.#press : undefined;
    if (!press) return undefined;
    const picked = new Map<string, Rect>();
    const keys: string[] = [];
    const sized = (key: string, at: Point) => {
      const size = this.#sizes.get(key);
      if (size) { picked.set(key, rectAt(at, size)); keys.push(key); }
    };
    sized(press.key, press.origin);
    if (!press.key.startsWith('cluster:')) {
      const hidden = this.#hiddenNodes(this.#store.state);
      for (const result of press.carried) {
        if (!hidden.has(result.key)) sized(result.key, result.origin);
      }
    }
    const at = (press.key.startsWith('cluster:') ? this.#clusterPositions.get(press.key) : this.#positions.get(press.key)) ?? press.origin;
    return { keys, picked, offset: { x: at.x - press.origin.x, y: at.y - press.origin.y } };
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
    this.#recomputeClusterPositions(this.#store.state);
    this.#view.setBounds(this.#bounds());
    this.#motion.glide(from, frame);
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
      after = organize(state.graph, this.#sizes, tuning, { compact: state.compactResults });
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
    const compactRules = new Set<string>();
    const compact = this.#compactMap(state);
    for (const id of state.graph.rules.keys()) {
      const folded = compact?.byRule.get(id);
      const compactResults = folded?.map(name => ({ name, problem: problems(factKey(name)) > 0 }));
      const content: NodeContent = {
        kind: 'rule', name: id, problems: problems(ruleKey(id)),
        ...(compactResults?.length ? { compactResults } : {}),
      };
      sizes.set(ruleKey(id), nodeSize(content, this.#measure));
      if (compactResults?.length) compactRules.add(ruleKey(id));
      const lines = nameLines(id);
      texts.set(ruleKey(id), { one: this.#measure(id, 'rule'), ...(lines[1] ? { two: Math.max(...lines.map(line => this.#measure(line, 'rule'))) } : {}) });
    }
    const roles = new Set<string>();
    for (const info of state.graph.facts.values()) {
      const role = !!roleMark(info);
      if (role) roles.add(factKey(info.name));
      const content: NodeContent = { kind: 'fact', name: info.name, problems: problems(factKey(info.name)), ...(role ? { role } : {}) };
      sizes.set(factKey(info.name), nodeSize(content, this.#measure));
      texts.set(factKey(info.name), { one: this.#measure(info.name, 'fact') });
    }
    for (const file of this.#activeCollapsed(state)) {
      const key = clusterKey(file);
      const counts = this.#clusterFindings(state.graph, file);
      const content: NodeContent = {
        kind: 'cluster', file, ruleCount: this.#clusterRuleCount(state.graph, file), problems: counts.errors + counts.warnings,
      };
      sizes.set(key, nodeSize(content, this.#measure));
      texts.set(key, { one: this.#measure(file, 'fact') });
    }
    this.#sizes = sizes;
    this.#texts = texts;
    this.#compactRules = compactRules;
    this.#roles = roles;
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
    this.#recomputeClusterPositions(state, this.#press?.moved && this.#press.key.startsWith('cluster:') ? this.#press.key : undefined);
    // Sizes follow the findings, and bodies follow sizes. A glide keeps its own bodies until it ends.
    if (state.graph === this.#graph && !this.#motion.gliding) this.#motion.syncWorld();
    const focusedInside = this.#nodeLayer.contains(document.activeElement);
    this.#settleCurrent(state);
    this.#drawGroups(state);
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
    const rects = this.#rects();
    if (this.#current && rects.has(this.#current)) return;
    const { rule, fact } = state.selection;
    const selected = rule ? ruleKey(rule) : fact ? factKey(fact) : undefined;
    const leaving = this.#leaving?.key === this.#current ? this.#leaving : undefined;
    const first = [...rects.keys()][0];
    this.#current = selected && rects.has(selected) ? selected
      : leaving ? nearestRemaining(leaving.rect, leaving.wired, rects) ?? first
      : first;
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
    if (state.query) for (const info of state.graph.facts.values()) if (matchesFact(state, info)) named.add(factKey(info.name));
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
    const size = factSize(rect, this.#texts.get(key)?.one ?? 0, overview.k, this.#roles.has(key));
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
      if (key.startsWith('rule:')) rules.push({ key, rect, text: this.#texts.get(key) ?? { one: 0 }, docked: [], ...(this.#compactRules.has(key) ? { compact: true } : {}) });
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
    // The dust lies under the boxes the looks just changed.
    if (changed) this.#dust.changed();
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
      rules.push({ key, rect, text: this.#texts.get(key) ?? { one: 0 }, docked: results, ...(this.#compactRules.has(key) ? { compact: true } : {}), ...this.#wiring(key, rects, results) });
    }
    const facts: OverviewFact[] = [];
    for (const info of graph.facts.values()) {
      const key = factKey(info.name), rect = rects.get(key);
      if (!rect) continue;
      const dock = docked.get(key);
      facts.push({
        key, rect, text: this.#texts.get(key)?.one ?? 0, chars: info.name.length, side: dock ? 'right' : 'left',
        priority: info.input ? 0 : info.requested ? 1 : dock ? 3 : 2, ...(dock ? { dock } : {}), ...(this.#roles.has(key) ? { role: true } : {}), ...this.#wiring(key, rects, []),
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
      if (key.startsWith('cluster:')) continue;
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
    if (!rect || !overview || key.startsWith('cluster:')) return rect;
    const { k } = overview;
    const text = this.#texts.get(key);
    if (key.startsWith('rule:')) {
      const look = overview.rules.get(key);
      if (!look || !text) return rect;
      const shown = look.text ?? (look.lines === 2 ? text.two ?? text.one : text.one);
      return ruleBox(rect, ruleSize(rect, shown, look.lines, k, undefined, look.tight ? overviewSizes.tight : overviewSizes.pad, this.#compactRules.has(key)), look.lift);
    }
    const look = overview.facts.get(key);
    if (!look) return rect;
    // Named on demand, the name is whole; at rest it may be shortened.
    const shown = this.#named.has(key) ? text?.one : look.rest ? look.text ?? text?.one : undefined;
    return factBox(rect, shown !== undefined ? factSize(rect, shown, k, this.#roles.has(key)) : rect, look.side, look.push, look.dock);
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
    this.#dust.changed();
  }

  /**
   * Whisper-quiet passive group frames beneath the wires: one softly padded
   * frame per Go file when the ruleset has multiple rule-bearing files and each
   * file's bounds stay clear of other files.
   */
  #drawGroups(state: State) {
    const { graph, held, selection, isolated, fileFilter } = state;
    const frames = this.#frames(state);
    const lineage = !held && hasSelection(selection) ? lineageOf(graph, selection) : undefined;
    const lineageFiles = new Set<string>();
    if (lineage) {
      for (const rule of graph.rules.values()) {
        if (lineage.lineageNodes.has(ruleKey(rule.id))) lineageFiles.add(rule.file);
      }
    }
    this.#groups.begin();
    for (const { file, rect } of frames) {
      const element = this.#groups.part(file, 'group', group => {
        group.replaceChildren(
          h('div', { class: 'graph-group-head' },
            h('button', { type: 'button', class: 'graph-group-label', 'data-no-pan': true }),
            h('button', { type: 'button', class: 'graph-group-collapse', 'data-no-pan': true }, icon('minimize-2', 11)),
          ),
        );
      });
      const active = fileFilter.has(file);
      const isolatedOut = !held && !!lineage && isolated && !lineageFiles.has(file);
      const dim = !!held || (!isolatedOut && !!lineage && !lineageFiles.has(file)) || (!lineage && fileFilter.size > 0 && !active);
      element.className = ['graph-group', active && 'active', dim && 'dim', isolatedOut && 'isolated-out'].filter(Boolean).join(' ');
      element.style.transform = `translate(${round(rect.x)}px, ${round(rect.y)}px)`;
      element.style.width = `${round(rect.width)}px`;
      element.style.height = `${round(rect.height)}px`;
      setAttributes(element, { 'data-group': file });
      const label = element.querySelector<HTMLButtonElement>('.graph-group-label')!;
      setText(label, file);
      setAttributes(label, {
        'data-group-file': file,
        'aria-pressed': String(active),
        'aria-label': `Scope to ${file}`,
        'data-tip': `Scope to ${file} (Shift-click to combine)`,
      });
      const collapse = element.querySelector<HTMLButtonElement>('.graph-group-collapse')!;
      setAttributes(collapse, {
        'data-collapse-file': file,
        'aria-label': `Collapse ${file}`,
        'data-tip': 'Collapse file',
      });
    }
    this.#groups.end();
  }

  #drawNodes(state: State) {
    const { graph, held, selection, isolated } = state;
    this.#toolbar.querySelector('[data-action="compact"]')?.setAttribute('aria-pressed', String(state.compactResults));
    const findings = this.#findings;
    const collapsed = this.#activeCollapsed(state);
    const compact = this.#compactMap(state);
    const hidden = this.#hiddenNodes(state);
    const heldSource = held ? factKey(held.fact.name) : undefined;
    const lineage = !held && hasSelection(selection) ? lineageOf(graph, selection) : undefined;
    const scope = !held && state.fileFilter.size ? fileScope(state.model, graph, state.fileFilter) : undefined;
    const nodeFocusClasses = (key: string, selected: boolean, matches: boolean) => {
      if (held) return [];
      const inLineage = !lineage || lineage.lineageNodes.has(key);
      if (lineage && isolated && !inLineage) return ['dim', 'isolated-out'];
      if (lineage) {
        if (!inLineage || !matches) return ['dim'];
        if (selected) return [];
        return [lineage.directNodes.has(key) ? 'near' : 'lineage'];
      }
      if (!matches) return ['dim'];
      if (scope) {
        if (scope.primaryNodes.has(key)) return [];
        return [scope.boundaryNodes.has(key) ? 'scope-boundary' : 'dim'];
      }
      return [];
    };
    this.#nodes.begin();
    for (const rule of graph.rules.values()) {
      const key = ruleKey(rule.id);
      if (hidden.has(key)) continue;
      const element = this.#nodes.part(key, 'rule', node => this.#buildRule(node));
      const counts = findings.counts.get(key);
      const verdict = held?.verdicts.get(rule.id);
      const aimed = held?.over === rule.id ? held.verdict : undefined;
      const selected = selection.rule === rule.id;
      const foldedResults = compact?.byRule.get(rule.id);
      const matches = matchesRule(state, rule)
        || (!!foldedResults?.length && foldedResults.some(name => {
          const info = graph.facts.get(name);
          return !!info && matchesFact(state, info);
        }));
      element.className = ['node', 'node-rule',
        foldedResults?.length && 'has-compact-results',
        selected && 'selected',
        held && verdict?.ok && !aimed && 'valid',
        aimed && (aimed.ok ? 'aimed' : 'refused'),
        held && !verdict?.ok && !aimed && 'dim',
        ...nodeFocusClasses(key, selected, matches),
        counts?.errors ? 'has-error' : counts?.warnings ? 'has-warning' : '',
        findings.pruned.has(rule.id) && 'pruned',
        this.#isMoving(key) && 'moving',
        this.#motion.isFresh(key) && 'fresh',
        this.#showing.has(key) && 'showing',
        this.#overview?.rules.get(key)?.lines === 2 && 'two-lines',
        this.#overview?.rules.get(key)?.text !== undefined && 'shortened',
        state.foldedHubs.has(key) && 'hub-is-folded',
      ].filter(Boolean).join(' ');
      // While the name is hidden or shortened, the tooltip names the rule.
      const named = this.#tier === 'shapes' || this.#overview?.rules.get(key)?.text !== undefined;
      setAttributes(element, {
        'data-node': key, 'data-rule': rule.id, 'data-drop-rule': rule.id, role: 'group', 'aria-roledescription': 'rule',
        'aria-label': ruleLabel(graph, rule.id, counts),
        'data-tip': ruleTip(rule, named), 'data-tip-side': 'above',
        'aria-keyshortcuts': 'Enter W A F F2 Delete', 'aria-current': selected ? 'true' : undefined,
      });
      this.#drawName(element.querySelector<HTMLElement>('.node-name')!, rule.id);
      this.#drawCompactResults(element, state, foldedResults);
      this.#drawCount(element, counts);
      this.#drawHubBadge(element, state, key);
      const edit = element.querySelector('[data-action="edit"]')!;
      setAttributes(edit, { 'aria-label': `Edit ${rule.id} in the code editor` });
      this.#place(element, key);
    }
    for (const info of graph.facts.values()) {
      const key = factKey(info.name);
      if (hidden.has(key)) continue;
      const kind = factKind(info);
      const missing = !info.input && !info.producers.length;
      const typeKind = factTypeKind(info, state.model, state.check);
      const role = roleMark(info);
      // The part is rebuilt when its icons change, such as when a check resolves the type's kind.
      const element = this.#nodes.part(key, `fact:${kind}:${typeKind}:${role}`, node => this.#buildFact(node, kind, typeGlyph(typeKind), role));
      const type = typeText(info.type, typeKind);
      const counts = findings.counts.get(key);
      const selected = selection.fact === info.name;
      const matches = matchesFact(state, info);
      const lit = state.highlight === info.name;
      element.className = ['node', 'node-fact', `kind-${kind}`,
        missing && 'no-producer',
        role && 'has-role',
        selected && 'selected',
        heldSource === key && 'source',
        held && heldSource !== key && 'dim',
        ...nodeFocusClasses(key, selected, matches),
        lit && 'lit',
        counts?.errors ? 'has-error' : counts?.warnings ? 'has-warning' : '',
        this.#isMoving(key) && 'moving',
        this.#motion.isFresh(key) && 'fresh',
        this.#named.has(key) && 'named',
        this.#overview?.facts.get(key)?.rest && 'rest',
        this.#overview?.facts.get(key)?.text !== undefined && 'shortened',
        this.#overview?.facts.get(key)?.side === 'right' && 'grow-right',
        this.#overview?.facts.get(key)?.dock && `dock-${this.#overview.facts.get(key)!.dock}`,
        state.foldedHubs.has(key) && 'hub-is-folded',
      ].filter(Boolean).join(' ');
      setAttributes(element, {
        'data-node': key, 'data-fact': info.name, 'data-kind': kind, role: 'group', 'aria-roledescription': 'fact',
        'data-type-kind': typeKind ?? 'unknown',
        'aria-label': factLabel(info, type, counts), 'data-tip': factTip(info, type, missing, this.#tier === 'shapes'), 'aria-keyshortcuts': 'W F F2 Delete',
        'aria-current': selected ? 'true' : undefined,
      });
      setText(element.querySelector('.node-name')!, info.name);
      this.#drawBadge(element, counts);
      this.#drawHubBadge(element, state, key);
      this.#place(element, key);
    }
    for (const file of collapsed) {
      const key = clusterKey(file);
      const element = this.#nodes.part(key, 'cluster', node => this.#buildCluster(node));
      const members = fileClusterMembers(graph, file);
      const ruleCount = this.#clusterRuleCount(graph, file);
      const counts = this.#clusterFindings(graph, file);
      const inLineage = !lineage || [...members].some(member => lineage.lineageNodes.has(member));
      const inDirect = !!lineage && [...members].some(member => lineage.directNodes.has(member));
      const matches = matchesQuery(state, file) || [...members].some(member => matchesNode(state, member));
      const activeScope = state.fileFilter.has(file);
      const scopeBoundary = !!scope && !activeScope && [...members].some(member => scope.boundaryNodes.has(member) || scope.primaryNodes.has(member));
      const clusterFocus: string[] = [];
      if (held) {
        clusterFocus.push('dim');
      } else if (lineage && isolated && !inLineage) {
        clusterFocus.push('dim', 'isolated-out');
      } else if (lineage) {
        if (!inLineage || !matches) clusterFocus.push('dim');
        else clusterFocus.push(inDirect ? 'near' : 'lineage');
      } else if (!matches) {
        clusterFocus.push('dim');
      } else if (scope && !activeScope) {
        clusterFocus.push(scopeBoundary ? 'scope-boundary' : 'dim');
      }
      element.className = ['node', 'node-cluster',
        activeScope && 'active',
        ...clusterFocus,
        counts.errors ? 'has-error' : counts.warnings ? 'has-warning' : '',
        this.#isMoving(key) && 'moving',
      ].filter(Boolean).join(' ');
      const countText = plural(ruleCount, 'rule');
      const problems = problemsText(counts.errors || counts.warnings ? counts : undefined);
      setAttributes(element, {
        'data-node': key, 'data-cluster': file, role: 'group', 'aria-roledescription': 'file cluster',
        'aria-label': `${file}, ${countText}.${problems ? ` ${problems}.` : ''}`,
        'data-tip': `${file} · ${countText}${problems ? ` · ${problems}` : ''} · Double-click to expand`,
        'aria-keyshortcuts': 'Enter Space',
      });
      setText(element.querySelector('.node-name')!, file);
      setText(element.querySelector('.cluster-count')!, countText);
      this.#drawBadge(element, counts.errors || counts.warnings ? counts : undefined);
      const expand = element.querySelector<HTMLButtonElement>('.cluster-expand')!;
      setAttributes(expand, { 'data-expand-file': file, 'aria-label': `Expand ${file}`, 'data-tip': 'Expand file' });
      this.#place(element, key);
    }
    this.#nodes.end();
    this.#drawNames(state);
    this.#syncFloat();
    this.#dust.changed();
  }

  // A rule card: the icon tile, the name, optional inline compact result chips,
  // the problem count badge on the top-left corner, the Edit button on the top
  // edge near the right end, and the ports.
  #buildRule(node: HTMLDivElement) {
    const edit = h('button', { type: 'button', class: 'btn btn-outline btn-icon btn-sm node-edit', 'data-action': 'edit', 'data-tip': 'Edit', 'data-tip-side': 'above', tabindex: -1 }, icon('square-pen'));
    const hub = h('button', { type: 'button', class: 'node-hub', 'data-hub-fold': true, tabindex: -1, hidden: true });
    node.replaceChildren(
      h('div', { class: 'node-head' },
        h('span', { class: 'node-tile', 'aria-hidden': 'true' }, icon('square-function', 14)),
        h('span', { class: 'node-name' }),
      ),
      h('div', { class: 'node-compact-results', hidden: true }),
      h('span', { class: 'badge node-count', hidden: true, 'aria-hidden': 'true' }),
      hub,
      edit,
      h('span', { class: 'port port-in', 'data-port': 'in', 'aria-hidden': 'true' }),
      h('span', { class: 'port port-out', 'data-port': 'out', 'aria-hidden': 'true' }),
    );
  }

  /** Renders inline compact result chips inside a rule card when Compact Results mode is ON. */
  #drawCompactResults(element: HTMLElement, state: State, facts: readonly string[] | undefined) {
    const strip = element.querySelector<HTMLElement>('.node-compact-results')!;
    if (!facts?.length) {
      strip.hidden = true;
      if (strip.childElementCount) strip.replaceChildren();
      return;
    }
    strip.hidden = false;
    const chips = facts.map(name => {
      const info = state.graph.facts.get(name);
      const counts = this.#findings.counts.get(factKey(name));
      const selected = state.selection.fact === name;
      const lit = state.highlight === name;
      const problem = counts ? (counts.errors ? 'error' : counts.warnings ? 'warning' : undefined) : undefined;
      const typeKind = info && factTypeKind(info, state.model, state.check);
      const type = info ? typeText(info.type, typeKind) : '';
      const chip = h('button', {
        type: 'button',
        class: ['node-compact-result', selected && 'selected', lit && 'lit', problem && `has-${problem}`].filter(Boolean).join(' '),
        'data-compact-fact': name,
        'aria-pressed': String(selected),
        'aria-label': info ? factLabel(info, type, counts) : name,
        'data-tip': info ? factTip(info, type, false, false) : name,
        tabindex: -1,
      },
      h('span', { class: 'node-compact-result-icon', 'aria-hidden': 'true' }, icon(typeGlyph(typeKind), 12)),
      h('span', { class: 'node-compact-result-name mono' }, name),
      ...(problem ? [h('span', { class: 'node-compact-result-dot', 'aria-hidden': 'true' })] : []));
      return chip;
    });
    strip.replaceChildren(...chips);
  }

  /** A collapsed file cluster meta-node: file icon, filename, rule count pill, optional problem badge, and Expand button. */
  #buildCluster(node: HTMLDivElement) {
    const expand = h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm cluster-expand', tabindex: -1 }, icon('maximize-2', 14));
    node.replaceChildren(
      h('span', { class: 'node-tile', 'aria-hidden': 'true' }, icon('file-code-2', 14)),
      h('span', { class: 'node-name mono' }),
      h('span', { class: 'cluster-count' }),
      h('span', { class: 'badge node-badge', hidden: true, 'aria-hidden': 'true' }),
      expand,
    );
  }

  // A fact pill: the icon of its type's kind, the name, the problem badge, the
  // role mark of an input or requested output, and the ports.
  #buildFact(node: HTMLDivElement, kind: 'input' | 'derived' | 'output', glyph: IconName, role: IconName | undefined) {
    const hub = h('button', { type: 'button', class: 'node-hub', 'data-hub-fold': true, tabindex: -1, hidden: true });
    const ports = [h('span', { class: 'port port-out', 'data-port': 'out', 'aria-hidden': 'true' })];
    if (kind !== 'input') ports.unshift(h('span', { class: 'port port-in', 'data-port': 'in', 'aria-hidden': 'true' }));
    node.replaceChildren(
      h('span', { class: 'node-icon', 'aria-hidden': 'true' }, icon(glyph, 14)),
      h('span', { class: 'node-name' }),
      h('span', { class: 'badge node-badge', hidden: true, 'aria-hidden': 'true' }),
      ...(role ? [h('span', { class: 'node-role', 'aria-hidden': 'true' }, icon(role, 12))] : []),
      hub,
      ...ports,
    );
  }

  /** Clickable wire-degree badge on a foldable hub's corner; positioned absolutely so it never alters nodeSize(). */
  #drawHubBadge(element: HTMLElement, state: State, key: string) {
    const badge = element.querySelector<HTMLButtonElement>('[data-hub-fold]')!;
    const foldable = isFoldableHub(state.graph, key);
    badge.hidden = !foldable;
    if (!foldable) return;
    const degree = hubDegree(state.graph, key);
    const folded = state.foldedHubs.has(key);
    const label = folded ? `Show ${degree} hub wires` : `Fold ${degree} hub wires`;
    setText(badge, String(degree));
    setAttributes(badge, {
      'aria-pressed': String(folded),
      'aria-label': label,
      'data-tip': label,
      'data-tip-side': key.startsWith('rule:') ? 'below' : 'above',
    });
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
    // The overview's shifts (graph.css) go after the place; `translate` is left to the float (float.ts).
    const transform = `translate(${round(at.x)}px, ${round(at.y)}px) translate(var(--shift-x, 0px), var(--shift-y, 0px))`;
    const moved = this.#placed.get(element) !== transform;
    if (moved) { element.style.transform = transform; this.#placed.set(element, transform); }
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

  /** Redraws everything that depends on where nodes are, after an anchor moved. Only Motion calls it (Stage.drawPositions), so it knows what is drawn adrift. */
  #drawPositions() {
    if (this.#motion.running || this.#press?.moved) this.#float.pause();
    for (const [key, item] of this.#nodes.entries()) this.#place(item.element, key);
    const state = this.#store.state;
    this.#drawGroups(state);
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
    this.#dust.changed();
  }

  /** Nodes `keys`, or every node, float somewhere new (FloatStage.floated): their wires bend there, and what hangs on the wires follows. */
  #drawFloated(keys?: ReadonlySet<string>) {
    for (const [key, route] of this.#routes) if (!keys || keys.has(route.from) || keys.has(route.to)) this.#bend(key);
    const state = this.#store.state;
    this.#drawWireStates(state);
    this.#drawPending(state);
  }

  /**
   * Tells the float (float.ts) every node drawn now, the body it floats with (a
   * rule and the results docked under it are one, as in the springs), and the
   * nodes held still: the selected one, the one pressed or dragged with what
   * it carries, the ends of a wire in hand, and the one being renamed, or all
   * of them on the way to Corpo mode. Called whenever one of those may have
   * changed.
   */
  #syncFloat() {
    const state = this.#store.state;
    const { graph, selection, held } = state;
    const rects = this.#rects();
    const bodyOf = new Map<string, string>();
    for (const rule of graph.rules.keys()) for (const result of dockedResults(graph, rule, rects)) bodyOf.set(result, ruleKey(rule));
    const still = new Set<string>();
    const hold = (fact: string) => {
      still.add(factKey(fact));
      const owner = state.compactResults ? compactOwnerOf(graph, fact) : undefined;
      if (owner) still.add(ruleKey(owner));
    };
    if (selection.rule) still.add(ruleKey(selection.rule));
    if (selection.fact) hold(selection.fact);
    if (this.#press) for (const key of [this.#press.key, ...this.#press.carried.map(result => result.key)]) still.add(key);
    if (this.#pull) still.add(ruleKey(this.#pull.rule));
    if (held) {
      hold(held.fact.name);
      if (held.over) still.add(ruleKey(held.over));
    }
    if (this.#renaming) still.add(this.#renaming);
    if (leavingSpace()) for (const [key] of this.#nodes.entries()) still.add(key);
    this.#float.sync([...this.#nodes.entries()].map(([key, { element }]) => ({ key, seed: bodyOf.get(key) ?? key, element })), still);
  }

  /** A frame of motion (Stage.drawDrifted): places the nodes `keys` where they are drawn now and, if that moved any, bends their wires. */
  #drawDrifted(keys: ReadonlySet<string>) {
    this.#float.pause();
    const changed = new Set<string>();
    for (const key of keys) {
      const element = this.#nodes.get(key);
      if (element && this.#place(element, key)) changed.add(key);
    }
    if (!changed.size) return;
    const state = this.#store.state;
    for (const [key, route] of this.#routes) if (changed.has(route.from) || changed.has(route.to)) this.#bend(key);
    this.#drawWireStates(state);
    this.#drawPending(state);
    this.#drawNote(state);
    this.#dust.changed();
  }

  /** The passive frames of the expanded files, at their nodes' anchors. */
  #frames(state: State) {
    const compact = this.#compactMap(state);
    const compactFacts = compact ? new Set([...compact.ownerOf.keys()].map(factKey)) : undefined;
    return fileFrames(state.graph, this.#positions, this.#sizes, { collapsedFiles: this.#activeCollapsed(state), compactFacts });
  }

  /**
   * Every wire's path, then its state, between the boxes the nodes draw
   * (#drawnRect). Every wire is drawn whole, from its source's out port to its
   * target's in port. A forward wire bends around the nodes and the elbow
   * trunks it does not connect, and the heads of file frames, when it can do
   * so cleanly, and a backward wire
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
    const collapsed = this.#activeCollapsed(state);
    const compact = this.#compactMap(state);
    const places = this.#rects();
    const rects = new Map<string, Rect>();
    for (const [key, rect] of places) rects.set(key, this.#drawnRect(key, rect)!);
    const trunkOf = trunks(graph, rects);
    // A frame's head (its file label and collapse button) lies under the wires, so a detour keeps off it as off a trunk
    // and leaves it to the pointer. Its label is measured in the fact font, a little larger than the label's own.
    const heads = this.#frames(state).map(({ file, rect }): Rect => ({ x: rect.x + 10, y: rect.y + 4, width: this.#measure(file, 'fact') + 28, height: 16 }));
    // The unit a node belongs to: a docked result belongs to its rule, whose trunk is the wire's own.
    const unitOf = new Map<string, string>();
    for (const rule of graph.rules.keys()) for (const result of dockedResults(graph, rule, places)) unitOf.set(result, ruleKey(rule));
    if (!only) this.#docked = new Set(unitOf.keys());
    if (!only) this.#wires.begin();
    if (!only) this.#routes.clear();
    const press = this.#press?.moved ? this.#press : undefined;
    const held = new Set(press ? [press.key, ...press.carried.map(result => result.key)] : []);
    const gliding = this.#motion.gliding;
    const clusterGroups = new Map<string, { id: string; from: string; to: string; edges: Edge[] }>();
    for (const edge of graph.edges) {
      if (edge.kind === 'produce' && compact?.ownerOf.has(edge.fact)) continue;
      const key = edgeKey(edge);
      const rule = ruleKey(edge.rule), fact = factKey(edge.fact);
      const owner = edge.kind === 'read' ? compact?.ownerOf.get(edge.fact) : undefined;
      const rawFrom = edge.kind === 'produce' ? rule : owner ? ruleKey(owner) : fact;
      const rawTo = edge.kind === 'produce' ? fact : rule;
      const fromCluster = clusterForNode(graph, rawFrom, collapsed);
      const toCluster = clusterForNode(graph, rawTo, collapsed);
      const from = fromCluster ? clusterKey(fromCluster) : rawFrom;
      const to = toCluster ? clusterKey(toCluster) : rawTo;
      if (fromCluster || toCluster) {
        if (from === to) continue;
        const id = `${from}>${to}`;
        let bucket = clusterGroups.get(id);
        if (!bucket) clusterGroups.set(id, bucket = { id, from, to, edges: [] });
        bucket.edges.push(edge);
        continue;
      }
      if (only && !only.has(from) && !only.has(to) && !only.has(rule) && !only.has(fact)) continue;
      const source = rects.get(from), target = rects.get(to);
      if (!source || !target) continue;
      const group = only ? this.#wires.get(key) : this.#wires.part(key, '', g => {
        g.replaceChildren(svg('path', { class: 'wire-hit' }), svg('path', { class: 'wire-line' }), svg('path', { class: 'wire-arrow' }));
      });
      if (!group) continue;
      const own = new Set([from, to, unitOf.get(from), unitOf.get(to)]);
      const nodes = [...rects].flatMap(([node, rect]) => own.has(node) ? [] : [rect]);
      const others = [...[...trunkOf].flatMap(([unit, trunk]) => own.has(unit) ? [] : [trunk]), ...heads];
      const produce = edge.kind === 'produce';
      const ofHeld = !gliding && (held.has(from) || held.has(to));
      const route = gliding ? looseRoute(source, target, produce)
        : ofHeld ? heldRoute(source, target, produce)
        : wireRoute(source, target, produce, nodes, others);
      // The wires into a rule's docked results run down one trunk on each side of it, which the wave runs down as one.
      const trunk = produce && unitOf.get(to) === from ? `${from}:${target.y > source.y ? 'below' : 'above'}` : undefined;
      this.#routes.set(key, { route, source, target, from, to, held: ofHeld ? { produce } : undefined, trunk });
      this.#bend(key, group);
      group.classList.toggle('crosses', route.crosses);
      setAttributes(group, { 'data-edge': key, 'data-cluster-wire': undefined, 'data-cluster-count': undefined });
    }
    if (!only) this.#clusterWires = new Map([...clusterGroups.values()].map(bucket => [`cluster-wire:${bucket.id}`, bucket]));
    for (const bucket of clusterGroups.values()) {
      const wireKey = `cluster-wire:${bucket.id}`;
      if (only && !only.has(bucket.from) && !only.has(bucket.to)) continue;
      const source = rects.get(bucket.from), target = rects.get(bucket.to);
      if (!source || !target) continue;
      const count = bucket.edges.length;
      const group = only ? this.#wires.get(wireKey) : this.#wires.part(wireKey, count > 1 ? 'cluster:badge' : 'cluster:plain', g => {
        const children: SVGElement[] = [
          svg('path', { class: 'wire-hit' }),
          svg('path', { class: 'wire-line' }),
          svg('path', { class: 'wire-arrow' }),
        ];
        if (count > 1) {
          const badge = svg('g', { class: 'wire-count' });
          badge.append(svg('rect', { class: 'wire-count-bg', height: 16, rx: 8, ry: 8 }), svg('text', { class: 'wire-count-text', 'text-anchor': 'middle', 'dominant-baseline': 'central' }));
          children.push(badge);
        }
        g.replaceChildren(...children);
      });
      if (!group) continue;
      const own = new Set([bucket.from, bucket.to, unitOf.get(bucket.from), unitOf.get(bucket.to)]);
      const nodes = [...rects].flatMap(([node, rect]) => own.has(node) ? [] : [rect]);
      const others = [...[...trunkOf].flatMap(([unit, trunk]) => own.has(unit) ? [] : [trunk]), ...heads];
      const ofHeld = !gliding && (held.has(bucket.from) || held.has(bucket.to));
      const route = gliding ? looseRoute(source, target, false)
        : ofHeld ? heldRoute(source, target, false)
        : wireRoute(source, target, false, nodes, others);
      this.#routes.set(wireKey, { route, source, target, from: bucket.from, to: bucket.to, count, held: ofHeld ? { produce: false } : undefined });
      this.#bend(wireKey, group);
      group.classList.toggle('crosses', route.crosses);
      const factNames = [...new Set(bucket.edges.map(edge => edge.fact))];
      const tip = `${plural(count, 'wire')}: ${factNames.slice(0, 5).join(', ')}${factNames.length > 5 ? ', …' : ''}`;
      setAttributes(group, {
        'data-edge': undefined,
        'data-cluster-wire': bucket.id,
        'data-cluster-count': String(count),
        'data-tip': tip,
      });
    }
    if (!only) this.#wires.end();
    this.#drawWireStates(state);
  }

  /**
   * Draws wire `key` along its route, bent so that each end is where its node
   * is drawn now (#shown) and floats (#bent). A held node's wire goes around
   * nothing, so it is simply drawn again between the two nodes as shown: its
   * turns stay round however its other end leans.
   */
  #bend(key: string, group = this.#wires.get(key)) {
    const wire = this.#routes.get(key);
    if (!group || !wire) return;
    const from = this.#bent(wire.from), to = this.#bent(wire.to);
    const still = from === onAnchor && to === onAnchor;
    const target = still ? wire.target : { ...wire.target, x: wire.target.x + to.x, y: wire.target.y + to.y };
    const heldShape = !still && wire.held
      ? heldRoute({ ...wire.source, x: wire.source.x + from.x, y: wire.source.y + from.y }, target, wire.held.produce)
      : undefined;
    const d = still ? wire.route.d : heldShape ? heldShape.d : bentPath(wire.route.curve, from, to);
    const [hit, line, head] = group.children;
    setAttributes(hit!, { d });
    setAttributes(line!, { d });
    setAttributes(head!, { d: arrowPath(target) });
    if (wire.count && wire.count > 1) {
      const badge = group.querySelector<SVGGElement>('.wire-count');
      if (badge) {
        const mid = heldShape ? routeMidpoint(heldShape.curve) : routeMidpoint(wire.route.curve, from, to);
        const text = String(wire.count);
        const w = Math.max(18, text.length * 6.5 + 10);
        const bg = badge.children[0]!;
        const label = badge.children[1]!;
        setAttributes(bg, { x: round(mid.x - w / 2), y: round(mid.y - 8), width: round(w) });
        setAttributes(label, { x: round(mid.x), y: round(mid.y) });
        label.textContent = text;
      }
    }
  }

  /**
   * Each wire's state classes only: lit, selected, lineage, dimmed, in error.
   * Hover and focus changes redraw just these. Only wires in an active state
   * (lit, selected, open, fresh, near, lineage, error, cycle) and not dimmed
   * get a copy in the layer above the nodes; resting wires stay under cards.
   */
  #drawWireStates(state: State) {
    const { selection, held, isolated } = state;
    const compact = this.#compactMap(state);
    const lit = this.#litKey(state);
    const selectedKey = selection.rule ? ruleKey(selection.rule) : selection.fact ? factKey(selection.fact) : undefined;
    const selectedEdge = selection.edge ? edgeKey(selection.edge) : undefined;
    const lineage = !held && hasSelection(selection) ? lineageOf(state.graph, selection) : undefined;
    const scope = !held && state.fileFilter.size ? fileScope(state.model, state.graph, state.fileFilter) : undefined;
    const hoverFocus = !held && !state.query && !lineage && !scope && !!(lit || this.#openWire);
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
      const owner = edge.kind === 'read' ? compact?.ownerOf.get(edge.fact) : undefined;
      const ownerKey = owner ? ruleKey(owner) : undefined;
      const touches = (node?: string) => !!node && (node === rule || node === fact || node === ownerKey);
      const isSelected = selectedEdge === key;
      const isDirect = (!!lineage && lineage.directEdges.has(key)) || touches(selectedKey);
      const isLineage = !!lineage && !isSelected && !isDirect && lineage.lineageEdges.has(key);
      const isolatedOut = !held && !!lineage && isolated && !lineage.lineageEdges.has(key);
      const selectionOut = !held && !!lineage && !lineage.lineageEdges.has(key);
      const queryMiss = !!state.query && !matchesNode(state, rule) && !matchesNode(state, fact) && (!ownerKey || !matchesNode(state, ownerKey));
      const scopeBoundary = !held && !lineage && !!scope && scope.boundaryEdges.has(key);
      const scopeOut = !held && !lineage && !!scope && !scope.primaryEdges.has(key) && !scopeBoundary;
      const dim = held
        ? !cycle.has(key) && heldKey(state) !== (edge.kind === 'produce' ? rule : fact)
        : (isolatedOut || selectionOut || queryMiss || scopeOut);
      const dimStrong = !held && (selectionOut || scopeOut);
      const hubFolded = edge.kind === 'read' && ((!owner && state.foldedHubs.has(fact)) || state.foldedHubs.has(rule));
      const states = [
        this.#findings.errorEdges.has(key) && 'error',
        cycle.has(key) && 'cycle',
        isSelected && 'selected',
        this.#openWire === key && 'open',
        this.#menuWire === key && 'menu-opener',
        this.#motion.isFresh(key) && 'fresh',
        isDirect && !isSelected && 'near',
        isLineage && 'lineage',
        touches(lit) && 'lit',
      ].filter(Boolean);
      const foldedOut = hubFolded && !states.length;
      const hoverDim = !foldedOut && hoverFocus && !touches(lit) && this.#openWire !== key && !states.length;
      const crosses = group.classList.contains('crosses');
      const className = [
        'wire', crosses && 'crosses', ...states,
        scopeBoundary && 'scope-boundary',
        hoverDim && 'hover-dim',
        dim && 'dim',
        dimStrong && 'dim-strong',
        isolatedOut && 'isolated-out',
        foldedOut && 'hub-folded',
      ].filter(Boolean).join(' ');
      if (group.getAttribute('class') !== className) group.setAttribute('class', className);
      if ((dim && !(hubFolded && touches(lit) && !isolatedOut)) || !states.length) continue;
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
    for (const [wireKey, bucket] of this.#clusterWires) {
      const group = this.#wires.get(wireKey);
      if (!group) continue;
      const edgeKeys = bucket.edges.map(edgeKey);
      const touchesLit = !!lit && (lit === bucket.from || lit === bucket.to
        || bucket.edges.some(edge => lit === ruleKey(edge.rule) || lit === factKey(edge.fact)));
      const hasError = edgeKeys.some(key => this.#findings.errorEdges.has(key));
      const hasCycle = edgeKeys.some(key => cycle.has(key));
      const isDirect = (!!lineage && edgeKeys.some(key => lineage.directEdges.has(key)))
        || (!!selectedKey && (selectedKey === bucket.from || selectedKey === bucket.to));
      const isLineage = !!lineage && !isDirect && edgeKeys.some(key => lineage.lineageEdges.has(key));
      const isolatedOut = !held && !!lineage && isolated && !edgeKeys.some(key => lineage.lineageEdges.has(key));
      const selectionOut = !held && !!lineage && !edgeKeys.some(key => lineage.lineageEdges.has(key));
      const queryMiss = !!state.query && !bucket.edges.some(edge => matchesNode(state, ruleKey(edge.rule)) || matchesNode(state, factKey(edge.fact)));
      const scopePrimary = !held && !lineage && !!scope && edgeKeys.some(key => scope.primaryEdges.has(key));
      const scopeBoundary = !held && !lineage && !!scope && !scopePrimary && edgeKeys.some(key => scope.boundaryEdges.has(key));
      const scopeOut = !held && !lineage && !!scope && !scopePrimary && !scopeBoundary;
      const dim = held ? !hasCycle : (isolatedOut || selectionOut || queryMiss || scopeOut);
      const dimStrong = !held && (selectionOut || scopeOut);
      const states = [
        hasError && 'error',
        hasCycle && 'cycle',
        this.#openWire === wireKey && 'open',
        isDirect && 'near',
        isLineage && 'lineage',
        touchesLit && 'lit',
      ].filter(Boolean);
      const hoverDim = hoverFocus && !touchesLit && this.#openWire !== wireKey && !states.length;
      const crosses = group.classList.contains('crosses');
      const className = [
        'wire', 'wire-cluster', crosses && 'crosses', ...states,
        scopeBoundary && 'scope-boundary',
        hoverDim && 'hover-dim',
        dim && 'dim',
        dimStrong && 'dim-strong',
        isolatedOut && 'isolated-out',
      ].filter(Boolean).join(' ');
      if (group.getAttribute('class') !== className) group.setAttribute('class', className);
      if (dim || !states.length) continue;
      const line = group.querySelector('.wire-line')!.getAttribute('d') ?? '';
      const head = group.querySelector('.wire-arrow')!.getAttribute('d') ?? '';
      const copy = this.#topWires.part(wireKey, `${line}|${head}`, g => {
        if (g.childElementCount !== 2) g.replaceChildren(svg('path', { class: 'wire-line' }), svg('path', { class: 'wire-arrow' }));
        setAttributes(g.children[0]!, { d: line });
        setAttributes(g.children[1]!, { d: head });
      });
      const copyClass = ['wire', 'wire-cluster', ...states].join(' ');
      if (copy.getAttribute('class') !== copyClass) copy.setAttribute('class', copyClass);
    }
    this.#topWires.end();
    // A wire that moved or dimmed may no longer be the one the pointer lights.
    this.#aimFlashlight();
  }

  /** Whether the canvas is moving nodes or the author is dragging something: the sky, and the dust with it, hold their beats. */
  #busy(): boolean {
    return this.#motion.running || !!this.#press || !!this.#pull || !!this.#tile;
  }

  /** Every node for the dust (DustStage.nodes in dust.ts): where it is drawn now, how lit it is, and how far it floats. */
  *#dustNodes(): Iterable<{ key: string; rect: Rect; glow: Glow; float?: Point }> {
    for (const [key, { element }] of this.#nodes.entries()) {
      const shown = this.#shownRect(key);
      if (!shown) continue;
      const classes = element.classList;
      const glow: Glow = classes.contains('isolated-out') ? 'out'
        : classes.contains('dim') ? 'dim'
        : classes.contains('selected') ? 'selected'
          : key === this.#hovered || key === this.#focused || classes.contains('moving') ? 'hover' : 'rest';
      yield { key, rect: this.#drawnRect(key, shown)!, glow, float: this.#float.offset(key) };
    }
  }

  /** Every wire drawn now, for the wave (WaveStage.wires in wave.ts). */
  *#waveWires(): Iterable<{ key: string; from: string; to: string; d: string; trunk?: string }> {
    for (const [key, { from, to, trunk }] of this.#routes) {
      const d = this.#wires.get(key)?.querySelector('.wire-line')?.getAttribute('d');
      if (d) yield { key, from, to, d, trunk };
    }
  }

  /**
   * Wire `key` as drawn now, for the wave (WaveStage.wire): a wire faded by a
   * selection, Find, or a hovered node carries a fainter light, one on a file
   * scope's boundary a little fainter, and one faded out of sight or folded
   * into its hub none.
   */
  #waveWire(key: string): { d: string; strength: number } | undefined {
    const group = this.#wires.get(key);
    const d = group?.children[1]?.getAttribute('d');
    if (!group || !d) return undefined;
    const strength = group.matches('.dim-strong, .isolated-out, .hub-folded') ? 0
      : group.matches('.dim, .hover-dim') ? 0.35
        : group.matches('.scope-boundary') ? 0.55 : 1;
    return { d, strength };
  }

  /** Aims the flashlight on the next frame: once a frame, however many pointer moves and redraws ask. Corpo mode, or the flashlight turned off in Settings, asks for no frame. */
  #aimFlashlight() {
    if (this.#aimFrame !== undefined || (!this.#flashlight.lit && (!this.#pointer || currentTheme() !== 'space' || !effects().flashlight))) return;
    this.#aimFrame = requestAnimationFrame(() => { this.#aimFrame = undefined; this.#lightNearestWire(); });
  }

  /**
   * Lights the wire nearest the pointer, inside the flashlight's disc
   * (flashlight.ts), or none when no wire comes within it. Only in Space mode
   * with the flashlight on in Settings (effects.ts), for a fine pointer over the canvas, and never while something is moving or
   * dragged, panned, or held: the light would slide along a wire that moves
   * under it. A wire dimmed (by a selection, Find, a file scope, a hovered
   * node) or folded into its hub is never lit; a collapsed file's bundle is
   * one wire.
   */
  #lightNearestWire() {
    const pointer = this.#pointer;
    const idle = !this.#busy() && !this.#store.state.held && !this.#viewport.classList.contains('panning');
    if (!pointer || currentTheme() !== 'space' || !effects().flashlight || !finePointer.matches || !idle) { this.#flashlight.hide(); return; }
    const at = this.#view.toGraph(pointer);
    const reach = flashlight.radius / this.#view.transform.k;
    const polylines = new Map<string, { d: string; polyline: Polyline }>();
    for (const [key, { element }] of this.#wires.entries()) {
      if (element.matches('.dim, .hover-dim, .hub-folded')) continue;
      const d = element.querySelector('.wire-line')?.getAttribute('d');
      if (!d) continue;
      const kept = this.#polylines.get(key);
      polylines.set(key, kept?.d === d ? kept : { d, polyline: polylineOf(d) });
    }
    this.#polylines = polylines;
    const nearest = nearestWire(at, [...polylines].map(([key, { polyline }]) => [key, polyline] as const), reach);
    if (!nearest) { this.#flashlight.hide(); return; }
    this.#flashlight.show(nearest.keys.map(key => polylines.get(key)!.d), at, reach);
  }

  // The wire being pulled: from the held fact's out port to the aimed rule, or
  // to the pointer; from a rule's out port to the pointer.
  #drawPending(state: State) {
    let d: string | undefined;
    if (this.#pull?.moved) {
      const from = this.#floatedRect(ruleKey(this.#pull.rule));
      if (from) d = pullPath({ x: from.x + from.width, y: from.y + from.height / 2 }, this.#pull.point, false);
    } else if (state.held) {
      const heldFact = state.held.fact.name;
      const owner = state.compactResults ? compactOwnerOf(state.graph, heldFact) : undefined;
      const from = this.#floatedRect(owner ? ruleKey(owner) : factKey(heldFact));
      const target = state.held.over && state.held.verdict?.ok ? this.#floatedRect(ruleKey(state.held.over)) : undefined;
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
    const state = this.#store.state;
    const { rule, fact } = state.selection;
    const compactOwner = fact && state.compactResults ? compactOwnerOf(state.graph, fact) : undefined;
    const key = rule ? ruleKey(rule) : compactOwner ? ruleKey(compactOwner) : fact ? factKey(fact) : this.#focusWhenDrawn;
    // A rule comes with the results docked under it.
    const id = key?.startsWith('rule:') ? keyName(key) : undefined;
    const keys = key ? [key, ...(id ? dockedResults(state.graph, id, this.#rects()) : [])] : [];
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
    const state = this.#store.state;
    const { rule, fact } = state.selection;
    const compactOwner = fact && state.compactResults ? compactOwnerOf(state.graph, fact) : undefined;
    const key = rule ? ruleKey(rule) : compactOwner ? ruleKey(compactOwner) : fact ? factKey(fact) : undefined;
    if (key) requestAnimationFrame(() => { const rect = this.#drawnRect(key); if (rect) this.#reveal(rect); });
  }

  /**
   * Keeps the current Find match and its mark in step with the query, and
   * reports the count to the Find field. `delta` steps to the next or previous
   * match and reveals it. Otherwise the current match stays while it still
   * matches, else becomes the first visible match in view, else the first match,
   * auto-expanding a collapsed cluster if the match sits inside one.
   */
  #syncFind(delta?: 1 | -1) {
    const state = this.#store.state;
    const allRects = this.#allRects();
    const visibleRects = this.#rects();
    const matches = state.query ? orderMatches(allRects, nodeKeys(state.graph).filter(key => matchesNode(state, key))) : [];
    let current = this.#findCurrent && matches.includes(this.#findCurrent) ? this.#findCurrent : undefined;
    let reveal = false;
    if (delta) {
      current = stepMatch(matches, current, delta);
      reveal = true;
    } else if (!current && matches.length) {
      current = matches.find(key => this.#inView(visibleRects.get(key)));
      if (!current) { current = matches.find(key => visibleRects.has(key)) ?? matches[0]; reveal = true; }
    }
    this.#findCurrent = current;
    if (current) {
      const collapsed = clusterForNode(state.graph, current, this.#activeCollapsed(state));
      if (collapsed) this.#store.expandFile(collapsed);
    }
    const visualKey = current && this.#store.state.compactResults && current.startsWith('fact:')
      ? (() => { const owner = compactOwnerOf(this.#store.state.graph, keyName(current)); return owner ? ruleKey(owner) : current; })()
      : current;
    for (const [key, item] of this.#nodes.entries()) item.element.toggleAttribute('data-find-current', key === visualKey);
    const rect = visualKey ? (this.#rects().get(visualKey) ?? allRects.get(visualKey)) : undefined;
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
      const target = event.target as Element;
      if (target.closest('button')) return;
      const cluster = target.closest<HTMLElement>('.node-cluster')?.dataset.cluster;
      if (cluster) { store.expandFile(cluster); return; }
      const rule = target.closest<HTMLElement>('.node-rule')?.dataset.rule;
      if (rule) void store.openInEditor({ rule });
    });
    nodes.addEventListener('click', event => {
      const target = event.target as Element;
      const expand = target.closest<HTMLElement>('[data-expand-file]');
      if (expand?.dataset.expandFile) {
        event.stopPropagation();
        store.expandFile(expand.dataset.expandFile);
        return;
      }
      const chip = target.closest<HTMLElement>('[data-compact-fact]');
      if (chip?.dataset.compactFact) {
        event.stopPropagation();
        store.select({ fact: chip.dataset.compactFact });
        return;
      }
      const hub = target.closest<HTMLElement>('[data-hub-fold]');
      if (hub) {
        const key = hub.closest<HTMLElement>('[data-node]')?.dataset.node;
        if (key) {
          event.stopPropagation();
          store.toggleFoldHub(key);
        }
        return;
      }
      const edit = target.closest<HTMLElement>('[data-action="edit"]');
      const rule = edit?.closest<HTMLElement>('.node-rule')?.dataset.rule;
      if (!rule) return;
      event.stopPropagation();
      store.select({ rule });
      void store.openInEditor({ rule });
    });

    this.#groupLayer.addEventListener('click', event => {
      const target = event.target as Element;
      const collapse = target.closest<HTMLElement>('[data-collapse-file]');
      if (collapse?.dataset.collapseFile) {
        event.stopPropagation();
        store.toggleCollapseFile(collapse.dataset.collapseFile);
        return;
      }
      const label = target.closest<HTMLElement>('[data-group-file]');
      const file = label?.dataset.groupFile;
      if (!file) return;
      event.stopPropagation();
      store.toggleFileFilter(file, event.shiftKey || event.metaKey || event.ctrlKey);
    });

    // Clicks on the canvas: a wire selects its edge, empty canvas clears the selection.
    this.#viewport.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : undefined;
      if (!target || target.closest('[data-node], .graph-group-head, .graph-overlay > *, .graph-toolbar, .graph-zoom, .graph-minimap')) return;
      const wire = target.closest<SVGGElement>('[data-edge]');
      const edge = wire && store.state.graph.edges.find(candidate => edgeKey(candidate) === wire.dataset.edge);
      store.select(edge ? { edge } : {});
    });

    // The pointer on a wire lights it while it stays there.
    const wireKeyOf = (element: Element | null) => {
      const group = element?.closest<SVGGElement>('[data-edge], [data-cluster-wire]');
      if (!group) return undefined;
      return group.dataset.edge ?? (group.dataset.clusterWire ? `cluster-wire:${group.dataset.clusterWire}` : undefined);
    };
    this.#wireLayer.addEventListener('pointerover', event => {
      const key = wireKeyOf(event.target as Element);
      if (key === this.#openWire) return;
      this.#openWire = key;
      this.#drawWireStates(store.state);
    });
    this.#wireLayer.addEventListener('pointerout', event => {
      const next = event.relatedTarget instanceof Element ? wireKeyOf(event.relatedTarget) : undefined;
      if (next === this.#openWire) return;
      this.#openWire = next;
      this.#drawWireStates(store.state);
    });

    // Wires of the hovered or focused node light up, and hovering an inline compact result chip highlights that fact.
    nodes.addEventListener('pointerover', event => {
      const target = event.target as Element;
      const chip = target.closest<HTMLElement>('[data-compact-fact]')?.dataset.compactFact;
      if (chip !== this.#compactHover) {
        if (this.#compactHover && store.state.highlight === this.#compactHover) store.highlight(undefined);
        this.#compactHover = chip;
        if (chip) store.highlight(chip);
      }
      this.#hover(target.closest<HTMLElement>('[data-node]')?.dataset.node);
    });
    nodes.addEventListener('pointerleave', () => {
      if (this.#compactHover && store.state.highlight === this.#compactHover) store.highlight(undefined);
      this.#compactHover = undefined;
      this.#hover(undefined);
    });
    nodes.addEventListener('focusin', event => {
      const key = (event.target as HTMLElement).dataset?.node;
      if (!key) return;
      this.#current = key;
      this.#focused = key;
      this.#syncTabStops();
      this.#drawWireStates(store.state);
      this.#drawNames(store.state);
      this.#dust.changed();
    });
    nodes.addEventListener('focusout', () => {
      this.#focused = undefined;
      queueMicrotask(() => { this.#drawWireStates(store.state); this.#drawNames(store.state); this.#dust.changed(); });
    });

    // A fine pointer over the canvas lights the nearest wire in Space mode (#lightNearestWire). Over a floating
    // control or a form it lights nothing.
    this.#viewport.addEventListener('pointermove', event => {
      if (event.pointerType === 'touch') return;
      const over = event.target instanceof Element && event.target.closest('.graph-toolbar, .graph-zoom, .graph-minimap, .graph-overlay > *');
      this.#pointer = over ? undefined : { x: event.clientX, y: event.clientY };
      this.#aimFlashlight();
    }, { passive: true });
    this.#viewport.addEventListener('pointerleave', () => { this.#pointer = undefined; this.#aimFlashlight(); });
    document.addEventListener('infergo:effects', () => this.#aimFlashlight());
    document.addEventListener('infergo:eclipse', () => this.#syncFloat());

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
    this.#toolbar.querySelector('[data-action="compact"]')!.addEventListener('click', () => store.toggleCompactResults());
    this.#zoom.addEventListener('click', event => {
      const action = (event.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action;
      if (action === 'zoom-in') this.#view.zoomBy(1.25);
      else if (action === 'zoom-out') this.#view.zoomBy(1 / 1.25);
      else if (action === 'fit') this.#view.fit(true);
    });

    this.#root.addEventListener('keydown', event => this.#onKey(event));
    provideMenu(this.#root, request => this.#menu(request));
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
    const at = key.startsWith('cluster:') ? this.#clusterPositions.get(key) : this.#positions.get(key);
    if (!at) return;
    const port = target.closest('[data-port="out"]');
    if (port && !key.startsWith('cluster:')) {
      // The out port pulls a wire. It never moves the node.
      event.preventDefault();
      if (key.startsWith('fact:')) {
        beginDragOnly(event, keyName(key), this.#store, { label: false });
        return;
      }
      const client = { x: event.clientX, y: event.clientY };
      port.setPointerCapture(event.pointerId);
      this.#pull = { rule: keyName(key), pointerId: event.pointerId, start: client, last: client, point: this.#view.toGraph(client), moved: false };
      this.#syncFloat();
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
    this.#syncFloat();
  }

  /**
   * The nodes that move with `key`: for a rule, its docked results plus any
   * compact-folded 1:1 results; for a collapsed file cluster, every member node
   * of that file so v1 layout positions translate in lockstep.
   */
  #carriedBy(key: string): { key: string; offset: Point; origin: Point }[] {
    if (key.startsWith('cluster:')) {
      const at = this.#clusterPositions.get(key);
      if (!at) return [];
      const file = keyName(key);
      const carried: { key: string; offset: Point; origin: Point }[] = [];
      for (const member of fileClusterMembers(this.#store.state.graph, file)) {
        const origin = this.#positions.get(member);
        if (origin) carried.push({ key: member, offset: { x: origin.x - at.x, y: origin.y - at.y }, origin });
      }
      return carried;
    }
    const at = this.#positions.get(key);
    if (!at || !key.startsWith('rule:')) return [];
    const id = keyName(key);
    const carriedKeys = new Set(dockedResults(this.#store.state.graph, id, this.#allRects()));
    if (this.#store.state.compactResults) {
      for (const fact of compactableFacts(this.#store.state.graph).byRule.get(id) ?? []) {
        const fk = factKey(fact);
        if (this.#positions.has(fk)) carriedKeys.add(fk);
      }
    }
    return [...carriedKeys].map(result => {
      const origin = this.#positions.get(result)!;
      return { key: result, offset: { x: origin.x - at.x, y: origin.y - at.y }, origin };
    });
  }

  /** Whether node `key` is being moved: the pressed node or a result it carries. */
  #isMoving(key: string): boolean {
    const press = this.#press;
    return !!press?.moved && (press.key === key || press.carried.some(result => result.key === key));
  }

  /** Puts node `key` at `at`, and the nodes it carries at their offsets from it. */
  #moveNode(key: string, at: Point, carried: readonly { key: string; offset: Point }[]) {
    if (key.startsWith('cluster:')) this.#clusterPositions.set(key, at);
    else this.#positions.set(key, at);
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
        this.#motion.pickUp();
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
    this.#motion.drag({ x: at.x - press.origin.x, y: at.y - press.origin.y });
  }

  /**
   * A node set down on top of another takes the nearest free spot in its own
   * column, with the results it carries, however far up or down that is: it
   * covers no name and keeps its place in the flow. The same in both modes,
   * so the mode never decides what is saved. Returns the node and how far its
   * anchor moved, or undefined when it stays where it was let go.
   */
  #clearDrop(press: { key: string; carried: readonly { key: string }[] }): { key: string; by: Point } | undefined {
    const keys = new Set([press.key, ...press.carried.map(result => result.key)]);
    const rects = this.#rects();
    const own = boundsOf([...keys].flatMap(key => rects.get(key) ?? []));
    const others = [...rects].flatMap(([key, rect]) => keys.has(key) ? [] : [rect]);
    if (!own || !others.some(rect => overlaps(own, rect))) return undefined;
    const free = nearestFree(own, others);
    const by = { x: free.x - own.x, y: free.y - own.y };
    for (const key of keys) {
      if (key.startsWith('cluster:')) {
        const at = this.#clusterPositions.get(key);
        if (at) this.#clusterPositions.set(key, { x: at.x + by.x, y: at.y + by.y });
      } else {
        const at = this.#positions.get(key);
        if (at) this.#positions.set(key, { x: at.x + by.x, y: at.y + by.y });
      }
    }
    return { key: press.key, by };
  }

  #onPointerUp(event: PointerEvent) {
    const press = this.#press;
    if (press && event.pointerId === press.pointerId) {
      this.#press = undefined;
      this.#syncFloat();
      if (press.moved) {
        this.#endMove(press);
        const slid = this.#clearDrop(press);
        this.#motion.letGo(false, slid);
        this.#view.setBounds(this.#bounds());
        this.#save();
        // The free spot may lie outside the window: the view follows the node there.
        const rect = slid && this.#drawnRect(press.key);
        if (rect) this.#reveal(rect);
      } else {
        const key = press.key;
        if (!key.startsWith('cluster:')) {
          this.#store.select(key.startsWith('rule:') ? { rule: keyName(key) } : { fact: keyName(key) });
        }
      }
      return;
    }
    const pull = this.#pull;
    if (pull && event.pointerId === pull.pointerId) {
      this.#pull = undefined;
      this.#syncFloat();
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
        if (press.key.startsWith('cluster:')) this.#clusterPositions.set(press.key, press.origin);
        else this.#positions.set(press.key, press.origin);
        for (const result of press.carried) this.#positions.set(result.key, result.origin);
        this.#endMove(press);
        this.#motion.letGo(true);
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
    this.#syncFloat();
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

  // ---- Context menu -------------------------------------------------------

  /**
   * The menu for a right-click, a long press, or Shift+F10 on the canvas: a
   * node's, a wire's, or the empty canvas's (see menu.ts). The press that
   * opened it never moves a node or pans. A right-click or a key selects the
   * node or wire first, so the menu acts on the selection as Delete and F2
   * do. A long press selects nothing, so on a phone the inspector sheet does
   * not rise behind the menu: the node is only focused and ringed, and a row
   * selects it when it runs, except Copy name. While a fact is held, the
   * request puts it down as Esc does and opens nothing. Floating controls and
   * forms keep the browser's menu. A rule's keyboard menu opens beside it,
   * clear of the results stacked under it.
   */
  #menu({ target, via, point }: MenuRequest): Menu | undefined {
    if (!this.#viewport.contains(target) || target.closest('.graph-toolbar, .graph-zoom, .graph-minimap, .graph-overlay > *')) return undefined;
    this.#cancelGestures();
    this.#view.cancelPan();
    const store = this.#store;
    const held = heldKey(store.state);
    if (held) {
      store.cancel();
      if (this.#positions.has(held)) this.#moveTo(held, true);
      return { label: '', items: [] };
    }
    const element = target.closest<HTMLElement>('[data-node]');
    const key = element?.dataset.node;
    const touch = via === 'touch';
    if (element && key && this.#positions.has(key)) {
      const name = keyName(key);
      const rule = key.startsWith('rule:');
      const selection: Selection = rule ? { rule: name } : { fact: name };
      if (touch) {
        // The node stays under the finger: focused, not revealed.
        this.#current = key;
        this.#syncTabStops();
        focusQuietly(element);
      } else {
        store.select(selection);
        this.#moveTo(key, true);
      }
      const state = store.state;
      const items = rule ? ruleItems(state, name, this) : factItems(state, name, this);
      // A selected node is ringed already; a long press selects nothing, so the menu rings it.
      return {
        label: name, focus: element, mark: touch ? element : undefined, side: rule ? 'beside' : 'below',
        anchor: element.getBoundingClientRect(), room: this.#uncoveredRect(),
        items: touch ? items.map(item => item.kind === 'item' && item.id !== 'copy-name' ? { ...item, run: () => { store.select(selection); item.run(); } } : item) : items,
      };
    }
    // The keyboard opens the selected wire's menu, as Delete removes a selected wire first.
    const selected = store.state.selection.edge;
    const wire = via === 'keyboard' ? selected && store.state.graph.edges.find(edge => edgeKey(edge) === edgeKey(selected)) : this.#edgeAt(target);
    if (wire) {
      const [from, to] = wire.kind === 'read' ? [wire.fact, wire.rule] : [wire.rule, wire.fact];
      const menu: Menu = { label: `Wire from ${from} to ${to}`, items: edgeItems(store.state, wire, this), anchor: via === 'keyboard' ? this.#wireMiddle(wire) : undefined };
      if (!touch) {
        store.select({ edge: wire });
        return menu;
      }
      // A long press does not select the wire, so it is drawn as selected while the menu is open.
      const key = edgeKey(wire);
      this.#menuWire = key;
      this.#drawWireStates(store.state);
      return { ...menu, closed: () => {
        if (this.#menuWire !== key) return;
        this.#menuWire = undefined;
        this.#drawWireStates(this.#store.state);
      } };
    }
    const anchor = via === 'keyboard' ? this.#uncoveredCentre() : undefined;
    return { label: 'Canvas', items: canvasItems(store.state, this, via === 'keyboard' ? undefined : point), anchor };
  }

  /** The edge of the wire under `target`, if it is one. */
  #edgeAt(target: Element): Edge | undefined {
    const key = target.closest<SVGGElement>('[data-edge]')?.dataset.edge;
    return key ? this.#store.state.graph.edges.find(edge => edgeKey(edge) === key) : undefined;
  }

  /** The middle of a wire as drawn, as an empty box in client pixels, for a menu opened from the keyboard. */
  #wireMiddle(edge: Edge): DOMRect | undefined {
    const path = this.#wires.get(edgeKey(edge))?.querySelector<SVGPathElement>('.wire-line');
    const matrix = path?.getScreenCTM();
    if (!path || !matrix) return undefined;
    const middle = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(matrix);
    return new DOMRect(middle.x, middle.y, 0, 0);
  }

  /** The part of the canvas the inspector leaves free, in client pixels. */
  #uncoveredRect(): DOMRect {
    const { width, height } = this.#uncovered();
    const box = this.#viewport.getBoundingClientRect();
    return new DOMRect(box.left, box.top, width, height);
  }

  /** The centre of the part of the canvas the inspector leaves free, as an empty box in client pixels. */
  #uncoveredCentre(): DOMRect {
    const { width, height } = this.#uncovered();
    const box = this.#viewport.getBoundingClientRect();
    return new DOMRect(box.left + width / 2, box.top + height / 2, 0, 0);
  }

  // CanvasCommands: what the menu rows run, each the code its key or button runs.

  newNode(kind: 'rule' | 'input', at?: Point) {
    if (!at) { this.#createAtCentre(kind); return; }
    // As a dropped tile: the node's grab point under the pointer, the form over it.
    const point = this.#view.toGraph(at);
    const offset = kind === 'rule' ? grab.rule : grab.fact;
    this.#openPlaceholder(kind, { x: point.x - offset.x, y: point.y - offset.y }, {}, { at: point, offset });
  }

  organize() { this.#organize(); }

  fit() { this.#view.fit(true); }

  edit(target: OpenRequest) { void this.#store.openInEditor(target); }

  addRead(rule: string) {
    this.#store.select({ rule });
    this.#root.dispatchEvent(new CustomEvent('infergo:add-read', { bubbles: true, detail: { rule } }));
  }

  /** The naming form a wire pulled out of the rule opens, under the results already stacked under it. */
  addResult(rule: string) {
    const ruleRect = this.#rect(ruleKey(rule));
    if (!ruleRect) return;
    const rects = this.#rects();
    const bottom = Math.max(ruleRect.y + ruleRect.height, ...dockedResults(this.#store.state.graph, rule, rects)
      .flatMap(key => { const rect = rects.get(key); return rect && rect.y > ruleRect.y ? [rect.y + rect.height] : []; }));
    const spot = freeSpot({ x: ruleRect.x + spacing.stack.indent, y: bottom + spacing.stack.gap }, placeholderSize.fact, [...rects.values()], true);
    this.#openPlaceholder('result', spot, { rule });
  }

  hold(fact: string) { this.#store.hold(fact); }

  setRequested(fact: string, requested: boolean) { void applyAndSettle(this.#store, { op: 'set_requested', fact, requested }); }

  rename(key: string) { this.#rename(key); }

  remove(key: string) { this.#remove(key, this.#store.state); }

  removeEdge(edge: Edge) { this.#removeEdge(edge); }

  /** Selects a node and moves focus to it, revealed. */
  select(selection: Selection) {
    this.#store.select(selection);
    const key = selection.rule ? ruleKey(selection.rule) : selection.fact ? factKey(selection.fact) : undefined;
    if (key && this.#nodes.get(key)) this.#moveTo(key);
  }

  copy(text: string) { void copyText(this.#store, text); }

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
    const cluster = key?.startsWith('cluster:') ? keyName(key) : undefined;
    const direction = directions[event.key];

    if (event.key === 'Escape' && this.#press?.moved) { handled(); this.#cancelGestures(); return; }

    if (event.altKey) {
      if (!direction || !node) return;
      handled();
      const at = node.startsWith('cluster:') ? this.#clusterPositions.get(node) : this.#positions.get(node);
      if (!at) return;
      const dx = direction === 'left' ? -nudge : direction === 'right' ? nudge : 0;
      const dy = direction === 'up' ? -nudge : direction === 'down' ? nudge : 0;
      this.#moveNode(node, { x: at.x + dx, y: at.y + dy }, this.#carriedBy(node));
      this.#motion.reanchor();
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
        if (cluster) store.expandFile(cluster);
        else if (rule) { store.select({ rule }); void store.openInEditor({ rule }); }
        else if (fact) store.select({ fact });
        return;
      case ' ':
        if (!key) return;
        handled();
        if (cluster) store.expandFile(cluster);
        else store.select(rule ? { rule } : { fact });
        return;
      case 'c':
      case 'C':
        handled();
        store.toggleCompactResults();
        return;
      case 'w':
      case 'W': {
        if (!key || cluster) return;
        handled();
        if (fact) { store.hold(fact); return; }
        const produces = rule ? state.graph.rules.get(rule)?.produces ?? [] : [];
        if (!produces.length) { this.#shell.announce(`${rule} produces no fact.`); return; }
        store.hold(produces[0]!.name);
        const targetKey = factKey(produces[0]!.name);
        if (this.#nodes.get(targetKey)) this.#moveTo(targetKey);
        return;
      }
      case 'a':
      case 'A':
        if (!rule) return;
        handled();
        this.addRead(rule);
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
      case 'f':
      case 'F':
        if (hasSelection(state.selection)) { handled(); store.toggleIsolate(); }
        return;
      case 'F2': {
        if (!key || cluster) return;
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
        if (!key || cluster) return;
        handled();
        this.#remove(key, state);
        return;
      case 'Escape':
        if (state.isolated) { handled(); store.setIsolated(false); }
        else if (state.fileFilter.size) { handled(); store.clearFileFilter(); }
        else if (hasSelection(state.selection)) { handled(); store.select({}); }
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
    this.#renaming = key;
    this.#syncFloat();
    this.#forms.rename(kind, keyName(key), place, rect.width * this.#view.transform.k, renamed => {
      this.#focusWhenDrawn = kind === 'rule' ? ruleKey(renamed) : factKey(renamed);
      this.#render();
    }, () => {
      this.#renaming = undefined;
      this.#syncFloat();
    });
  }
}

const emptySet: ReadonlySet<string> = new Set();

/** The node key of the held fact, if any. */
function heldKey(state: State): string | undefined {
  return state.held ? factKey(state.held.fact.name) : undefined;
}
