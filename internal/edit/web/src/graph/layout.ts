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
export type Font = 'rule' | 'fact' | 'badge';
export type Measure = (text: string, font: Font) => number;

/**
 * Node geometry in canvas units (CSS pixels at zoom 1), from DESIGN.md, "The
 * canvas". Every horizontal part graph.css draws is counted here, borders
 * included; change both together. A node one pixel too narrow ellipsizes its
 * name, so a pixel of slack absorbs canvas text measurement rounding.
 */
export const metrics = {
  rule: {
    height: 36, minWidth: 120, maxWidth: 320,
    /** Border, left padding, the 20 px icon tile, and the gap after it. */
    lead: 1 + 8 + 20 + 8,
    /** Gap, the 24 px Edit button, right padding, and border. */
    trail: 8 + 24 + 5 + 1,
  },
  fact: {
    height: 26, minWidth: 72, maxWidth: 320,
    /** Border, left padding, the 14 px kind icon, and the gap after it. */
    lead: 1 + 8 + 14 + 6,
    /** Right padding and border. */
    trail: 12 + 1,
  },
  /** A problem badge: at least 18 px, 4 px padding each side, and the gap before it (the node's flex gap). */
  badge: { minWidth: 18, pad: 8, gap: { rule: 8, fact: 6 } },
  slack: 1,
};

/** What a node's size depends on. */
export type NodeContent =
  | { kind: 'rule'; name: string; problems: number }
  | { kind: 'fact'; name: string; problems: number };

function badgeWidth(count: string, measure: Measure): number {
  return Math.max(metrics.badge.minWidth, measure(count, 'badge') + metrics.badge.pad);
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/**
 * The size of a node: fixed height, width fitted to its whole name between the
 * bounds, rounded up to whole pixels. A rule always keeps room for a badge of
 * up to two digits beside its Edit button, so a finding appearing or the
 * pointer arriving never changes its width. A fact makes room for a badge only
 * while it has one.
 */
export function nodeSize(content: NodeContent, measure: Measure): Size {
  if (content.kind === 'rule') {
    const { height, minWidth, maxWidth, lead, trail } = metrics.rule;
    const badge = badgeWidth(content.problems > 99 ? String(content.problems) : '99', measure) + metrics.badge.gap.rule;
    const width = lead + measure(content.name, 'rule') + badge + trail + metrics.slack;
    return { width: Math.ceil(clamp(width, minWidth, maxWidth)), height };
  }
  const { height, minWidth, maxWidth, lead, trail } = metrics.fact;
  const badge = content.problems ? badgeWidth(String(content.problems), measure) + metrics.badge.gap.fact : 0;
  const width = lead + measure(content.name, 'fact') + badge + trail + metrics.slack;
  return { width: Math.ceil(clamp(width, minWidth, maxWidth)), height };
}

/** Spacing of Organize and of placing a new node beside its neighbours, in canvas units. */
export const spacing = {
  /** Gap between a rule and a fact it produces: the two read as one step. */
  produce: 24,
  /** Gap between a fact and a rule that reads it: where one step hands over to the next. */
  read: 56,
  /** Vertical gap between nodes stacked in one column. */
  node: 16,
  /** Clear space kept around a placed node, and between nodes Organize packs side by side. */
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

/** A wire of the canvas as a directed pair of node keys, and whether it is a produce (rule to its result). */
type Wire = { from: string; to: string; produce: boolean };

/** Wires of the canvas: rule to each fact it produces, fact to each rule that reads it. */
function wiresOf(graph: Graph): Wire[] {
  return graph.edges.map(edge => edge.kind === 'produce'
    ? { from: ruleKey(edge.rule), to: factKey(edge.fact), produce: true }
    : { from: factKey(edge.fact), to: ruleKey(edge.rule), produce: false });
}

/** The dagre settings Organize orders nodes with. Exported so experiments can compare settings. */
export type Tuning = {
  ranker: 'network-simplex' | 'tight-tree' | 'longest-path';
  align?: 'UL' | 'UR' | 'DL' | 'DR';
  /** Weight of a rule-to-result wire; higher keeps a result in the column right after its rule and level with it. */
  produceWeight: number;
};

/*
 * Organize, measured on the bonus ruleset (26 rules, 40 facts, 66 nodes) with
 * names at 7.2 units per character, as Chromium draws 12 px monospace. Wire is
 * the summed straight distance from each wire's start to its end. Fit is the
 * zoom that shows everything on a 1440 x 900 window.
 *
 *   layout                                           box           wire     Fit
 *   before: dagre ranks, one 48 gap, typed pills     6,727 x 479   16,028   0.20
 *   packed, network-simplex, no align, node gap 20   6,172 x 537   22,829   0.22
 *   packed, longest-path, no align                   6,172 x 495   19,770   0.22
 *   packed, network-simplex, UL                      6,172 x 452   22,249   0.22
 *   packed, network-simplex, UR                      6,172 x 614   21,033   0.22
 *   packed, network-simplex, DL                      6,172 x 748   25,735   0.22
 *   packed, network-simplex, DR                      6,172 x 657   19,298   0.22
 *   packed, network-simplex, DR, node gap 16 (kept)  6,179 x 609   16,211   0.22
 *   (tight-tree ranks this graph as network-simplex does; a produce weight of
 *   1 or 8 changes nothing here, but 8 keeps results level with their rules
 *   when a reader pulls the other way.)
 *
 * The width is the floor for a strictly left-to-right drawing: the chain from
 * role through RoleRate, BaseBonus, ... to paymentReference is 27 nodes that
 * must sit end to end, about 5,140 units of nodes plus 13 produce gaps and 13
 * read gaps. Packing removes everything beyond that chain; only a narrower
 * node or a drawing that wraps the chain could go further.
 */
export const tuning: Tuning = { ranker: 'network-simplex', align: 'DR', produceWeight: 8 };

/**
 * Lays out every node left to right. Dagre ranks and orders the nodes (each
 * rule one column after what it reads, each result one column after its
 * rule) and sets their vertical positions. Then the columns are packed: a
 * node starts right after the nodes before it that it is wired to (24 units
 * after its producer, 56 after a fact it reads) or that share its height band,
 * not after the widest node of the column before. Last, a fact nothing
 * produces (an input) moves right until it sits just before its first reader.
 * Returns top-left corners in whole canvas units, with the top-left of the
 * drawing at (0, 0). Throws when dagre returns geometry that cannot be drawn.
 */
export function organize(graph: Graph, sizes: ReadonlyMap<string, Size>, settings: Tuning = tuning): Map<string, Point> {
  const keys = nodeKeys(graph);
  const sizeOf = (key: string) => sizes.get(key) ?? { width: 120, height: 30 };
  const wires = wiresOf(graph);
  const dagre = new Dagre<GraphLabel, NodeLabel, EdgeLabel>({ multigraph: true });
  dagre.setGraph({ rankdir: 'LR', ranker: settings.ranker, align: settings.align, ranksep: spacing.read, nodesep: spacing.node, edgesep: 8, marginx: 0, marginy: 0 });
  for (const key of keys) dagre.setNode(key, { ...sizeOf(key) });
  for (const wire of wires) dagre.setEdge(wire.from, wire.to, { minlen: 1, weight: wire.produce ? settings.produceWeight : 1 }, `${wire.from}>${wire.to}`);
  dagreLayout(dagre);

  // Dagre puts every node of a rank on one vertical line, so the line is the rank.
  type Box = { key: string; rank: number; x: number; y: number; width: number; height: number };
  const boxes = new Map<string, Box>();
  const lines: number[] = [];
  for (const key of keys) {
    const node = dagre.node(key);
    const x = node?.x, y = node?.y;
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Invalid node geometry: ${key}`);
    const { width, height } = sizeOf(key);
    boxes.set(key, { key, rank: Math.round(x), x: 0, y: y - height / 2, width, height });
    lines.push(Math.round(x));
  }
  const ranks = [...new Set(lines)].sort((a, b) => a - b);
  for (const box of boxes.values()) box.rank = ranks.indexOf(box.rank);

  const before = new Map<string, Wire[]>(), after = new Map<string, Wire[]>();
  for (const wire of wires) {
    if (!boxes.has(wire.from) || !boxes.has(wire.to)) continue;
    before.set(wire.to, [...before.get(wire.to) ?? [], wire]);
    after.set(wire.from, [...after.get(wire.from) ?? [], wire]);
  }
  const gap = (wire: Wire) => wire.produce ? spacing.produce : spacing.read;
  const sameBand = (a: Box, b: Box) => a.y < b.y + b.height + spacing.clearance && b.y < a.y + a.height + spacing.clearance;
  const ordered = [...boxes.values()].sort((a, b) => a.rank - b.rank);

  // Pack left to right. A wire against the rank order (a cycle dagre broke) constrains nothing.
  for (const box of ordered) {
    let x = 0;
    for (const wire of before.get(box.key) ?? []) {
      const from = boxes.get(wire.from)!;
      if (from.rank < box.rank) x = Math.max(x, from.x + from.width + gap(wire));
    }
    for (const other of ordered) {
      if (other.rank >= box.rank) break;
      if (sameBand(other, box)) x = Math.max(x, other.x + other.width + spacing.produce);
    }
    box.x = x;
  }
  // Inputs move right to their first reader, rightmost first so one never passes another.
  for (const box of [...ordered].reverse()) {
    if ((before.get(box.key) ?? []).some(wire => boxes.get(wire.from)!.rank < box.rank)) continue;
    let limit = Infinity;
    for (const wire of after.get(box.key) ?? []) {
      const to = boxes.get(wire.to)!;
      if (to.rank > box.rank) limit = Math.min(limit, to.x - gap(wire) - box.width);
    }
    for (const other of ordered) {
      if (other.rank > box.rank && sameBand(other, box)) limit = Math.min(limit, other.x - spacing.produce - box.width);
    }
    if (Number.isFinite(limit) && limit > box.x) box.x = limit;
  }

  const placed = new Map<string, Point>();
  const bounds = boundsOf(boxes.values()) ?? { x: 0, y: 0 };
  for (const box of boxes.values()) placed.set(box.key, { x: Math.round(box.x - bounds.x), y: Math.round(box.y - bounds.y) });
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
  // A result goes just after its rule; a reader after its fact, and an input before its reader, at the wider gap.
  const gap = key.startsWith('fact:') ? spacing.produce : spacing.read;
  if (left.length) want = { x: Math.max(...left.map(rect => rect.x + rect.width)) + gap, y: middle(left) };
  else if (right.length) want = { x: Math.min(...right.map(rect => rect.x)) - spacing.read - size.width, y: middle(right) };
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
 * The wire between two node rects, from the middle of the source's right edge
 * to just before the middle of the target's left edge, where `arrowPath`
 * draws the head. A forward wire is a horizontal cubic Bézier. A backward one
 * (target left of source) takes the rounded detour of `detour`.
 */
export function wirePath(from: Rect, to: Rect): string {
  const start = { x: from.x + from.width, y: from.y + from.height / 2 };
  const end = { x: to.x - arrow.length, y: to.y + to.height / 2 };
  if (end.x >= start.x) {
    const bend = Math.max(24, Math.min(160, (end.x - start.x) / 2));
    return `M${r(start.x)},${r(start.y)} C${r(start.x + bend)},${r(start.y)} ${r(end.x - bend)},${r(end.y)} ${r(end.x)},${r(end.y)}`;
  }
  return rounded(detour(start, end, from, to), detourSpacing.radius);
}

/** The short leg out of and into a port, the room kept around both nodes, and the corner radius of a backward wire. */
export const detourSpacing = { stub: 16, clearance: 16, radius: 8 };

/**
 * The corners of a backward wire from `start` on `from` to `end` before `to`:
 * a stub right out of the port, a vertical leg, a horizontal lane, a vertical
 * leg, and a stub right into the port. The lane runs through the gap between
 * the nodes when one is stacked above the other with room for the corners,
 * else above or below both, whichever is shorter. Neither node is crossed.
 */
export function detour(start: Point, end: Point, from: Rect, to: Rect): Point[] {
  const { stub, clearance, radius } = detourSpacing;
  const [upper, lower] = from.y <= to.y ? [from, to] : [to, from];
  const gapTop = upper.y + upper.height, gapBottom = lower.y;
  let lane: number;
  if (gapBottom - gapTop >= 2 * radius) lane = (gapTop + gapBottom) / 2;
  else {
    const above = Math.min(from.y, to.y) - clearance;
    const below = Math.max(from.y + from.height, to.y + to.height) + clearance;
    const travel = (y: number) => Math.abs(start.y - y) + Math.abs(end.y - y);
    lane = travel(above) < travel(below) ? above : below;
  }
  const out = start.x + stub, into = end.x - stub;
  return [start, { x: out, y: start.y }, { x: out, y: lane }, { x: into, y: lane }, { x: into, y: end.y }, end];
}

/** An SVG path through `points` with each corner rounded to at most `radius`, less where a leg is too short for it. */
function rounded(points: Point[], radius: number): string {
  let d = `M${r(points[0]!.x)},${r(points[0]!.y)}`;
  for (let index = 1; index < points.length - 1; index++) {
    const before = points[index - 1]!, corner = points[index]!, after = points[index + 1]!;
    const inLength = Math.hypot(corner.x - before.x, corner.y - before.y);
    const outLength = Math.hypot(after.x - corner.x, after.y - corner.y);
    const cut = Math.min(radius, inLength / 2, outLength / 2);
    if (cut === 0) continue;
    const entry = { x: corner.x - (corner.x - before.x) / inLength * cut, y: corner.y - (corner.y - before.y) / inLength * cut };
    const exit = { x: corner.x + (after.x - corner.x) / outLength * cut, y: corner.y + (after.y - corner.y) / outLength * cut };
    d += ` L${r(entry.x)},${r(entry.y)} Q${r(corner.x)},${r(corner.y)} ${r(exit.x)},${r(exit.y)}`;
  }
  const last = points[points.length - 1]!;
  return `${d} L${r(last.x)},${r(last.y)}`;
}

/** Rounds a coordinate to a tenth, which keeps path strings short. */
const r = (value: number) => Math.round(value * 10) / 10;

/**
 * The wire being pulled, from a node's out port to `end`: one simple curve
 * that leaves the port to the right. Over empty canvas it ends at the pointer
 * from whatever side the pointer is on, so pulling left of the source never
 * loops around it; snapped to a rule's in port (`snapped`), it arrives from
 * the left as a wire does.
 */
export function pullPath(start: Point, end: Point, snapped: boolean): string {
  const bend = Math.max(16, Math.min(96, Math.hypot(end.x - start.x, end.y - start.y) / 3));
  const into = snapped ? { x: end.x - bend, y: end.y } : end;
  return `M${r(start.x)},${r(start.y)} C${r(start.x + bend)},${r(start.y)} ${r(into.x)},${r(into.y)} ${r(end.x)},${r(end.y)}`;
}

/** The arrowhead: its length along the wire and its half-width. */
export const arrow = { length: 6, half: 3.5 };

/** The arrowhead of a wire into `to`, its tip on the target's left edge. */
export function arrowPath(to: Rect): string {
  const tip = { x: to.x, y: to.y + to.height / 2 };
  return `M${tip.x - arrow.length},${tip.y - arrow.half} L${tip.x},${tip.y} L${tip.x - arrow.length},${tip.y + arrow.half} Z`;
}
