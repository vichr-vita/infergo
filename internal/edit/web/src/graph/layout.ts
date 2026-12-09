// Where canvas nodes go. Pure: no DOM, text is measured through a function the
// caller passes, so layout.test.ts runs all of it under Node. index.ts draws
// exactly the sizes and positions computed here.
//
// Positions belong to the user. A model change never moves a node that has
// one; it only places nodes that arrive (beside what they are wired to) and
// carries a renamed node's position to its new name. Organize is the one
// thing that lays out everything, with dagre left to right.
import { Graph as Dagre, layout as dagreLayout, type EdgeLabel, type GraphLabel, type NodeLabel } from '@dagrejs/dagre';
import { factKey, nodeKeys, renamedFact, renamedRule, ruleKey, type Graph } from '../derive';
import type { Point } from '../protocol';

export type { Point } from '../protocol';
export type Size = { width: number; height: number };
export type Rect = { x: number; y: number; width: number; height: number };

/** The fonts nodes draw their text in. graph.css uses the same sizes. */
export type Font = 'rule' | 'fact' | 'type';
export type Measure = (text: string, font: Font) => number;

/**
 * Node geometry in canvas units (CSS pixels at zoom 1), from DESIGN.md, "The
 * canvas". graph.css draws the same paddings; change both together.
 */
export const metrics = {
  rule: {
    height: 36, minWidth: 160, maxWidth: 280,
    /** Left padding, the 20 px icon tile, and the gap after it. */
    lead: 8 + 20 + 8,
    /** Room kept at the right for the Edit button (24 px) and padding. */
    trail: 8 + 24 + 6,
  },
  fact: {
    height: 26, minWidth: 96, maxWidth: 280,
    /** Left padding, the 14 px kind icon, and the gap after it. */
    lead: 8 + 14 + 6,
    /** Gap between name and type. */
    gap: 6,
    trail: 12,
  },
  /** A problem badge: its width per digit plus padding, and the gap before it. */
  badge: { digit: 7, pad: 10, gap: 6 },
};

/** What a node's size depends on. */
export type NodeContent =
  | { kind: 'rule'; name: string; problems: number }
  | { kind: 'fact'; name: string; type: string; problems: number };

function badgeWidth(problems: number): number {
  if (!problems) return 0;
  return Math.max(18, String(problems).length * metrics.badge.digit + metrics.badge.pad) + metrics.badge.gap;
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** The size of a node: fixed height, width fitted to its text between the bounds, rounded up to whole pixels. */
export function nodeSize(content: NodeContent, measure: Measure): Size {
  if (content.kind === 'rule') {
    const { height, minWidth, maxWidth, lead, trail } = metrics.rule;
    const width = lead + measure(content.name, 'rule') + badgeWidth(content.problems) + trail;
    return { width: Math.ceil(clamp(width, minWidth, maxWidth)), height };
  }
  const { height, minWidth, maxWidth, lead, gap, trail } = metrics.fact;
  const width = lead + measure(content.name, 'fact') + (content.type ? gap + measure(content.type, 'type') : 0) + badgeWidth(content.problems) + trail;
  return { width: Math.ceil(clamp(width, minWidth, maxWidth)), height };
}

/** Spacing of Organize and of placing a new node beside its neighbours. */
export const spacing = {
  /** Horizontal gap between ranks: a rule and the facts it reads or produces. */
  rank: 48,
  /** Vertical gap between nodes in one rank. */
  node: 14,
  /** Clear space kept around a placed node. */
  clearance: 12,
};

/** The rect of a node at a position. */
export function rectAt(position: Point, size: Size): Rect {
  return { x: position.x, y: position.y, width: size.width, height: size.height };
}

export function overlaps(a: Rect, b: Rect, margin = 0): boolean {
  return a.x < b.x + b.width + margin && b.x < a.x + a.width + margin && a.y < b.y + b.height + margin && b.y < a.y + a.height + margin;
}

/** The smallest rect around every rect, or undefined for none. */
export function boundsOf(rects: Iterable<Rect>): Rect | undefined {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const rect of rects) {
    x1 = Math.min(x1, rect.x); y1 = Math.min(y1, rect.y);
    x2 = Math.max(x2, rect.x + rect.width); y2 = Math.max(y2, rect.y + rect.height);
  }
  return Number.isFinite(x1) ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } : undefined;
}

/** Wires of the canvas as dagre edges: rule to each fact it produces, fact to each rule that reads it. */
function wiresOf(graph: Graph): [from: string, to: string][] {
  return graph.edges.map(edge => edge.kind === 'produce' ? [ruleKey(edge.rule), factKey(edge.fact)] : [factKey(edge.fact), ruleKey(edge.rule)]);
}

/**
 * Lays out every node left to right with dagre: inputs at the left, each rule
 * right of what it reads, each fact right of its producer. Returns top-left
 * corners in whole canvas units, with the top-left of the drawing at (0, 0).
 * Throws when dagre returns geometry that cannot be drawn.
 */
export function organize(graph: Graph, sizes: ReadonlyMap<string, Size>): Map<string, Point> {
  const dagre = new Dagre<GraphLabel, NodeLabel, EdgeLabel>({ multigraph: true });
  // network-simplex (the default ranker) keeps wires short, so an input sits
  // just before the first rule that reads it rather than all the way left.
  // ranksep is the gap between a node's right edge and the next rank's left.
  dagre.setGraph({ rankdir: 'LR', ranksep: spacing.rank, nodesep: spacing.node, edgesep: 8, marginx: 0, marginy: 0 });
  const keys = nodeKeys(graph);
  for (const key of keys) {
    const size = sizes.get(key) ?? { width: 120, height: 30 };
    dagre.setNode(key, { width: size.width, height: size.height });
  }
  for (const [from, to] of wiresOf(graph)) dagre.setEdge(from, to, {}, `${from}>${to}`);
  dagreLayout(dagre);
  const placed = new Map<string, Point>();
  for (const key of keys) {
    const node = dagre.node(key);
    const size = sizes.get(key) ?? { width: 120, height: 30 };
    const x = node?.x, y = node?.y;
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Invalid node geometry: ${key}`);
    placed.set(key, { x: x - size.width / 2, y: y - size.height / 2 });
  }
  const bounds = boundsOf([...placed].map(([key, at]) => rectAt(at, sizes.get(key) ?? { width: 0, height: 0 })));
  const origin = bounds ?? { x: 0, y: 0 };
  for (const [key, at] of placed) placed.set(key, { x: Math.round(at.x - origin.x), y: Math.round(at.y - origin.y) });
  return placed;
}

/**
 * The nearest free spot for a node of `size` wanted at `want`: the same x, the
 * y moved down or up in small steps until it clears every rect in `others` by
 * the clearance. Rounded to whole units.
 */
export function freeSpot(want: Point, size: Size, others: readonly Rect[]): Point {
  const step = 8;
  for (let index = 0; index < 400; index++) {
    // 0, +1, -1, +2, -2, ... steps
    const offset = index === 0 ? 0 : (index % 2 ? 1 : -1) * Math.ceil(index / 2) * step;
    const candidate = { x: Math.round(want.x), y: Math.round(want.y + offset) };
    if (!others.some(rect => overlaps(rectAt(candidate, size), rect, spacing.clearance))) return candidate;
  }
  return { x: Math.round(want.x), y: Math.round(want.y) };
}

/** Nodes left and right of a node along its wires: what flows into it, and what it flows into. */
function neighbours(graph: Graph, key: string): { before: string[]; after: string[] } {
  const [kind, name] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
  if (kind === 'rule') {
    const rule = graph.rules.get(name);
    return { before: rule?.reads.map(fact => factKey(fact.name)) ?? [], after: rule?.produces.map(fact => factKey(fact.name)) ?? [] };
  }
  const fact = graph.facts.get(name);
  return { before: fact?.producers.map(ruleKey) ?? [], after: fact?.readers.map(ruleKey) ?? [] };
}

/**
 * Where a node that just appeared goes: right of what flows into it (a result
 * right of its rule, a reader right of its fact), else left of what it flows
 * into (an input left of its reader), vertically centred on those neighbours,
 * then moved clear of every other node. Undefined when no neighbour is placed.
 */
export function besideNeighbours(graph: Graph, key: string, size: Size, placed: ReadonlyMap<string, Point>, sizes: ReadonlyMap<string, Size>): Point | undefined {
  const { before, after } = neighbours(graph, key);
  const rects = (keys: string[]) => keys.flatMap(other => {
    const at = placed.get(other);
    return at ? [rectAt(at, sizes.get(other) ?? { width: 0, height: 0 })] : [];
  });
  const middle = (list: Rect[]) => list.reduce((sum, rect) => sum + rect.y + rect.height / 2, 0) / list.length - size.height / 2;
  const left = rects(before);
  const right = rects(after);
  let want: Point | undefined;
  if (left.length) want = { x: Math.max(...left.map(rect => rect.x + rect.width)) + spacing.rank, y: middle(left) };
  else if (right.length) want = { x: Math.min(...right.map(rect => rect.x)) - spacing.rank - size.width, y: middle(right) };
  if (!want) return undefined;
  return freeSpot(want, size, allRects(placed, sizes));
}

function allRects(placed: ReadonlyMap<string, Point>, sizes: ReadonlyMap<string, Size>): Rect[] {
  return [...placed].map(([key, at]) => rectAt(at, sizes.get(key) ?? { width: 0, height: 0 }));
}

/**
 * Places `keys` one at a time, each beside a neighbour already placed when it
 * has one (so a new rule's new result goes right of the rule), else under
 * everything at the left edge. Adds to `placed` and returns it.
 */
export function placeAll(graph: Graph, keys: readonly string[], placed: Map<string, Point>, sizes: ReadonlyMap<string, Size>): Map<string, Point> {
  const remaining = [...keys];
  while (remaining.length) {
    let index = remaining.findIndex(key => besideNeighbours(graph, key, sizes.get(key) ?? { width: 0, height: 0 }, placed, sizes));
    let at: Point | undefined;
    if (index >= 0) at = besideNeighbours(graph, remaining[index]!, sizes.get(remaining[index]!) ?? { width: 0, height: 0 }, placed, sizes);
    else {
      index = 0;
      const bounds = boundsOf(allRects(placed, sizes));
      const size = sizes.get(remaining[0]!) ?? { width: 0, height: 0 };
      at = freeSpot(bounds ? { x: bounds.x, y: bounds.y + bounds.height + 40 } : { x: 0, y: 0 }, size, allRects(placed, sizes));
    }
    placed.set(remaining[index]!, at!);
    remaining.splice(index, 1);
  }
  return placed;
}

/** What `reconcile` starts from. */
export type ReconcileInput = {
  /** The graph the positions were made for; undefined on the first model. */
  before?: Graph;
  after: Graph;
  /** Current positions, by node key. */
  positions: ReadonlyMap<string, Point>;
  /** Positions of nodes that went away earlier in the session, so undoing a delete puts the node back. */
  memory: ReadonlyMap<string, Point>;
  /** Positions chosen for nodes about to be created, such as a drop from the toolbar. */
  pending: ReadonlyMap<string, Point>;
  sizes: ReadonlyMap<string, Size>;
};

/**
 * Positions for a new model. Every node that had a position keeps it. A
 * renamed rule or fact takes its old position. A new node takes its pending
 * position, else the one it had before it went away this session, else a spot
 * beside its neighbours. Nodes that went away move to `memory`. `changed` says
 * whether the set of positioned nodes differs, so the caller knows to save.
 */
export function reconcile(input: ReconcileInput): { positions: Map<string, Point>; memory: Map<string, Point>; changed: boolean } {
  const { before, after, positions, pending, sizes } = input;
  const keys = nodeKeys(after);
  const present = new Set(keys);
  const next = new Map<string, Point>();
  for (const key of keys) {
    const at = positions.get(key);
    if (at) next.set(key, at);
  }
  const memory = new Map(input.memory);
  const leaving = [...positions.keys()].filter(key => !present.has(key));
  for (const key of leaving) memory.set(key, positions.get(key)!);
  if (before) {
    for (const key of leaving) {
      const name = key.slice(key.indexOf(':') + 1);
      const renamed = key.startsWith('rule:') ? renamedRule(before, after, name) : renamedFact(before, after, name);
      const to = renamed && (key.startsWith('rule:') ? ruleKey(renamed) : factKey(renamed));
      if (to && to !== key && present.has(to) && !next.has(to)) next.set(to, positions.get(key)!);
    }
  }
  const arriving: string[] = [];
  for (const key of keys) {
    if (next.has(key)) continue;
    const at = pending.get(key) ?? memory.get(key);
    if (at) next.set(key, at);
    else arriving.push(key);
  }
  placeAll(after, arriving, next, sizes);
  for (const key of next.keys()) memory.delete(key);
  const changed = leaving.length > 0 || keys.some(key => !positions.has(key));
  return { positions: next, memory, changed };
}

/**
 * The wire between two node rects: a horizontal cubic Bézier from the middle
 * of the source's right edge to just before the middle of the target's left
 * edge, where `arrowPath` draws the head. Wires that run backwards bend wider
 * so they do not cut through the nodes they join.
 */
export function wirePath(from: Rect, to: Rect): string {
  const start = { x: from.x + from.width, y: from.y + from.height / 2 };
  return curve(start, { x: to.x - arrow.length, y: to.y + to.height / 2 });
}

/**
 * A horizontal curve from a node's out port to `end`: a target's in port, or
 * the pointer while a wire is pulled. A curve that runs backwards (right to
 * left) loops below both ends, so it does not run along the row behind the
 * nodes between them.
 */
export function curve(start: Point, end: Point): string {
  const r = (value: number) => Math.round(value * 10) / 10;
  const dx = end.x - start.x;
  if (dx >= 0) {
    const bend = Math.max(24, Math.min(160, dx / 2));
    return `M${r(start.x)},${r(start.y)} C${r(start.x + bend)},${r(start.y)} ${r(end.x - bend)},${r(end.y)} ${r(end.x)},${r(end.y)}`;
  }
  const bend = 64;
  const below = Math.max(start.y, end.y) + 56;
  return `M${r(start.x)},${r(start.y)} C${r(start.x + bend)},${r(start.y)} ${r(start.x + bend)},${r(below)} ${r(start.x)},${r(below)}`
    + ` L${r(end.x)},${r(below)} C${r(end.x - bend)},${r(below)} ${r(end.x - bend)},${r(end.y)} ${r(end.x)},${r(end.y)}`;
}

/** The arrowhead: its length along the wire and its half-width. */
export const arrow = { length: 6, half: 3.5 };

/** The arrowhead of a wire into `to`, its tip on the target's left edge. */
export function arrowPath(to: Rect): string {
  const tip = { x: to.x, y: to.y + to.height / 2 };
  return `M${tip.x - arrow.length},${tip.y - arrow.half} L${tip.x},${tip.y} L${tip.x - arrow.length},${tip.y + arrow.half} Z`;
}
