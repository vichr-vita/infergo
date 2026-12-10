// Where canvas nodes go. Pure: no DOM, text is measured through a function the
// caller passes, so layout.test.ts runs all of it under Node. index.ts draws
// exactly the sizes and positions computed here.
//
// Positions belong to the user. A model change never moves a node that has
// one; it only places nodes that arrive (beside what they are wired to) and
// carries a renamed node's position to its new name. Organize is the one
// thing that lays out everything, with dagre left to right.
import { Graph as Dagre, layout as dagreLayout, type EdgeLabel, type GraphLabel, type NodeLabel } from '@dagrejs/dagre';
import { compactableFacts, factKey, hubFoldThreshold, nodeKeys, renamedFact, renamedRule, ruleKey, type Graph } from '../derive';
import type { Point } from '../protocol';

export type { Point } from '../protocol';
export type Size = { width: number; height: number };
export type Rect = { x: number; y: number; width: number; height: number };

/** The fonts nodes draw their text in. graph.css uses the same sizes. */
export type Font = 'rule' | 'fact' | 'badge' | 'chip';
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
    /** Right padding and border. The Edit button sits on the card's top edge, so it takes no room. */
    trail: 12 + 1,
    /** Height of a rule card carrying inline compact result chips. */
    compactHeight: 54,
    /** Left/right border + padding enclosing the inline compact result strip (1 + 8 + 12 + 1). */
    compactPadX: 1 + 8 + 12 + 1,
    /** Border, the 2 px padding that centres the 12 px type icon in the chip's round end, the icon, the gap after it, the 7 px end padding, and border. */
    chipPadX: 1 + 2 + 12 + 4 + 7 + 1,
    /** Gap between adjacent inline compact result chips. */
    chipGap: 4,
    /** Extra width inside a chip carrying a diagnostic dot (6 px dot + 4 px gap). */
    chipDot: 10,
  },
  fact: {
    height: 26, minWidth: 72, maxWidth: 320,
    /** Border, the left padding that centres the 14 px type icon in the pill's round end, the icon, and the gap after it. */
    lead: 1 + 5 + 14 + 6,
    /** Right padding and border. */
    trail: 12 + 1,
    /** In place of `trail` on an input or requested output: the gap, the 12 px role mark, the padding that centres it in the round end, and border. */
    roleTrail: 6 + 12 + 6 + 1,
  },
  cluster: {
    height: 44, minWidth: 168, maxWidth: 320,
    /** Border (1), left padding (10), 20 px file icon tile, and gap (8). */
    lead: 1 + 10 + 20 + 8,
    /** Gap (8), count pill padding+border (14), gap (8), 24 px expand button, right padding (8), border (1), font-weight slack (4). */
    trail: 8 + 14 + 8 + 24 + 8 + 1 + 4,
    /** Flex gap before the optional problem badge on a cluster card. */
    problemGap: 8,
  },
  /** A problem badge: at least 18 px, 4 px padding each side, and the gap before it (the node's flex gap). */
  badge: { minWidth: 18, pad: 8, gap: 6 },
  slack: 1,
};

/** What a node's size depends on. */
export type NodeContent =
  | { kind: 'rule'; name: string; problems: number; compactResults?: readonly { name: string; problem?: boolean }[] }
  | { kind: 'fact'; name: string; problems: number; role?: boolean }
  | { kind: 'cluster'; file: string; ruleCount: number; problems: number };

function badgeWidth(count: string, measure: Measure): number {
  return Math.max(metrics.badge.minWidth, measure(count, 'badge') + metrics.badge.pad);
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/**
 * The size of a node: fixed height, width fitted to its whole name between the
 * bounds, rounded up to whole pixels. A rule's problem count is a badge on its
 * corner and its Edit button sits on the card's top edge, so a finding
 * appearing or the pointer arriving never changes its width. In Compact Results
 * mode, a rule card carrying inline result chips grows to `compactHeight` and
 * widens if needed to hold its chips without truncation. A fact makes room for
 * a badge only while it has one, and for its role mark (`role`) when it is an
 * input or a requested output.
 */
export function nodeSize(content: NodeContent, measure: Measure): Size {
  if (content.kind === 'rule') {
    const { height, minWidth, maxWidth, lead, trail, compactHeight, compactPadX, chipPadX, chipGap, chipDot } = metrics.rule;
    const headWidth = lead + measure(content.name, 'rule') + trail + metrics.slack;
    if (!content.compactResults?.length) {
      return { width: Math.ceil(clamp(headWidth, minWidth, maxWidth)), height };
    }
    let stripWidth = compactPadX + metrics.slack;
    content.compactResults.forEach((item, index) => {
      if (index > 0) stripWidth += chipGap;
      stripWidth += Math.ceil(measure(item.name, 'chip')) + chipPadX + (item.problem ? chipDot : 0) + metrics.slack;
    });
    return { width: Math.ceil(clamp(Math.max(headWidth, stripWidth), minWidth, maxWidth)), height: compactHeight };
  }
  if (content.kind === 'cluster') {
    const { height, minWidth, maxWidth, lead, trail, problemGap } = metrics.cluster;
    const countLabel = `${content.ruleCount} ${content.ruleCount === 1 ? 'rule' : 'rules'}`;
    const badge = content.problems ? badgeWidth(String(content.problems), measure) + problemGap : 0;
    const width = lead + measure(content.file, 'fact') + measure(countLabel, 'badge') + badge + trail + metrics.slack;
    return { width: Math.ceil(clamp(width, minWidth, maxWidth)), height };
  }
  const { height, minWidth, maxWidth, lead, trail, roleTrail } = metrics.fact;
  const badge = content.problems ? badgeWidth(String(content.problems), measure) + metrics.badge.gap : 0;
  const width = lead + measure(content.name, 'fact') + badge + (content.role ? roleTrail : trail) + metrics.slack;
  return { width: Math.ceil(clamp(width, minWidth, maxWidth)), height };
}

/**
 * The rule name split in two at the camel-case hump that balances the halves
 * best, for the two-line label of the overview tier. One part when there is no
 * hump.
 */
export function nameLines(name: string): [string] | [string, string] {
  let best: [string, string] | undefined;
  for (let index = 1; index < name.length; index++) {
    const before = name[index - 1]!, at = name[index]!, after = name[index + 1] ?? '';
    const hump = /[A-Z]/.test(at) && (/[a-z0-9]/.test(before) || (/[A-Z]/.test(before) && /[a-z]/.test(after)));
    if (!hump && !(before === '_' && at !== '_')) continue;
    const halves: [string, string] = [name.slice(0, index), name.slice(index)];
    if (!best || Math.max(...halves.map(part => part.length)) < Math.max(...best.map(part => part.length))) best = halves;
  }
  return best ?? [name];
}

/** Spacing of Organize and of placing a new node beside its neighbours, in canvas units. */
export const spacing = {
  /** Gap between a rule and a fact it produces that is not stacked under it (a second producer's result). */
  produce: 36,
  /** Base gap between a fact and a rule that reads it: where one step hands over to the next. */
  read: 56,
  /** Base vertical gap between units stacked in one column. */
  node: 32,
  /** Base vertical gap between parallel wire lanes dagre reserves inside a column. */
  edge: 16,
  /** Minimum vertical gap kept between disconnected components of the graph. */
  component: 64,
  /** Minimum vertical gap kept between file bands in a multi-file ruleset. */
  band: 48,
  /** Clear space kept around a placed node, and between nodes Organize packs side by side. */
  clearance: 12,
  /** A rule's results stack under it: indented this far from the rule's left edge, `gap` apart. */
  stack: { indent: 16, gap: 6 },
};

/** Soft padding around a file's rules and docked results for its passive background frame. */
export const framePadding = { top: 24, right: 14, bottom: 12, left: 14 };

/** Shared-trunk ("bus") orthogonal wire routing thresholds and geometry. */
export const bus = {
  /** Minimum forward read wires leaving a fact to route along a shared broadcast trunk. */
  fanOut: 4,
  /** Minimum forward read wires entering a rule to route along a shared collector trunk. */
  fanIn: 5,
  /** Horizontal offset between parallel trunks sharing a channel. */
  laneGap: 9,
  /** Minimum horizontal leg leaving a source port or entering a target arrowhead. */
  minStub: 14,
  /** Corner radius of orthogonal bus bends. */
  radius: 6,
  /** Minimum clearance a vertical trunk keeps from unrelated obstacle nodes. */
  margin: 8,
};

/**
 * Extra spread Organize adds when a layer is wide or many wires cross a rank
 * boundary. Small and narrow graphs keep the base `spacing`; high-breadth,
 * high-fan-out graphs open wider corridors so curves clear adjacent cards.
 */
export const spread = {
  /** Forward wires crossing a rank boundary before horizontal spread grows past `spacing.read`. */
  wireThreshold: 10,
  /** Units in a rank before breadth adds extra horizontal and vertical spread. */
  breadthThreshold: 7,
  /** Extra horizontal gap per unit of boundary pressure. */
  readPerWire: 3.5,
  /** Maximum extra horizontal gap added to `spacing.read` (at most 56 + 124 = 180). */
  maxExtraRead: 124,
  /** Extra vertical unit gap per unit of vertical crowding (at most 32 + 16 = 48). */
  nodePerUnit: 2,
  maxExtraNode: 16,
  /** Extra vertical edge-lane gap per unit of vertical crowding (at most 16 + 8 = 24). */
  edgePerUnit: 1,
  maxExtraEdge: 8,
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
type Wire = { from: string; to: string; produce: boolean; weight?: number };

/** Dagre edge weights used by Organize to favour local domain chains over broadcast/sink hubs. */
export const orderingWeights = {
  hub: 0.15,
  crossFile: 1,
  sameFile: 3,
};

/** The dagre settings Organize orders nodes with. Exported so experiments can compare settings. */
export type Tuning = {
  /** Dagre's own rankers, or `sinks-after-reads`: longest-path with every sink pulled back to just after what it reads. */
  ranker: 'network-simplex' | 'tight-tree' | 'longest-path' | 'sinks-after-reads';
  align?: 'UL' | 'UR' | 'DL' | 'DR';
  /** Weight of a wire from a rule to a fact stacked under another producer. */
  produceWeight: number;
};

/*
 * Organize, measured on the bonus ruleset (26 rules, 40 facts, 66 nodes) with
 * names at 7.2 units per character, as Chromium draws 12 px monospace. Fit is
 * the zoom that shows everything on a 1440 x 900 window. Through is the
 * number of times a wire passes through a node it does not connect, with
 * forward wires bending around nodes (`forwardCurve`).
 *
 * Rule names are now measured in 12 px sans at weight 600 (Liberation Sans
 * here), which is narrower, so rule cards shrank. The kept layout still
 * measures 3,133 x 786 with Fit at 0.42, because the results stacked under a
 * rule set the width of most units. Counted on the drawn paths in the page,
 * wires pass under 5 nodes they do not connect, on 2 wires (6 on 3 with mono
 * rule names); the column below counted with the earlier method.
 *
 *   layout                                                  box           Fit    through
 *   one node per column, packed, DR (until results stacked)  6,179 x 609   0.22   14
 *   stacked, dagre only, 56 gap, 38 + 34 units of trail      3,945 x 746
 *   stacked, slim cards, 40 gap, packed, network-simplex     3,149 x 746   0.42   1
 *   stacked, slim cards, 40 gap, packed, network-simplex, DR 3,149 x 995   0.42   8
 *   stacked, slim cards, 40 gap, packed, longest-path, UL    3,129 x 710   0.42   10
 *   stacked, slim cards, 40 gap, packed, longest-path        3,133 x 786   0.42   4
 *   the same, sinks after their reads (kept)                 3,133 x 786   0.42   4
 *   the same, every sink after its reads, outputs too        3,149 x 746   0.42   1
 *
 * A result no longer takes a column of its own: a rule and the facts it
 * produces are one unit, the rule card with its results stacked under it, so
 * the chain from role to paymentReference is 13 units long instead of 27
 * nodes. Dagre ranks units and the facts nothing produces; packing then
 * removes the room dagre leaves when a column holds one wide unit, which here
 * is little. Longest-path keeps the main chain on one band and its wires are
 * the shortest (11,950 units summed along the drawn paths, against 13,700 for
 * network-simplex, whose chain wanders diagonally), at three more crossings.
 * But longest-path puts every unit nothing reads in the last column, so a rule
 * just added after CompanyBonus landed at the far right with a wire across the
 * canvas. `sinksAfterReads` puts such a unit one step after what it reads.
 * With the wider base spacing (56 read gap, 32 node gap, 16 edge gap) the bonus
 * ruleset measures 3,337 x 956 with Fit at 0.399 (0.383 grown, comfortably in
 * the overview tier), and wide, high-fan-out rulesets expand further across
 * busy rank boundaries (`spread`).
 */
export const tuning: Tuning = { ranker: 'sinks-after-reads', produceWeight: 8 };

/** The part of dagre's graph a ranker uses: nodes with a rank, edges with a minimum length. */
type RankGraph = {
  nodes(): string[];
  node(v: string): { rank?: number };
  inEdges(v: string): { v: string; w: string }[] | undefined;
  outEdges(v: string): { v: string; w: string }[] | undefined;
  edge(e: { v: string; w: string }): { minlen: number };
};

/**
 * Dagre's longest-path ranking, which puts each unit as late as its readers
 * allow (an input just before its first reader), except that a unit nothing
 * reads takes the rank right after the last unit it reads instead of the last
 * rank of the whole graph. Units in `outputs` (they hold a requested output)
 * keep the last rank, so the outputs end the flow together. Units nothing
 * produces do not hold a unit back; they move up to their first reader
 * after. Dagre calls it on its acyclic copy of the graph, so every edge runs
 * forward.
 */
function sinksAfterReads(graph: RankGraph, outputs: ReadonlySet<string>) {
  const late = new Map<string, number>();
  const rankOf = (v: string): number => {
    let rank = late.get(v);
    if (rank !== undefined) return rank;
    rank = Math.min(Infinity, ...(graph.outEdges(v) ?? []).map(e => rankOf(e.w) - graph.edge(e).minlen));
    if (rank === Infinity) rank = 0;
    late.set(v, rank);
    return rank;
  };
  const nodes = graph.nodes();
  for (const v of nodes) graph.node(v).rank = rankOf(v);
  const isSource = (v: string) => !graph.inEdges(v)?.length;
  for (const v of nodes) {
    if (graph.outEdges(v)?.length || outputs.has(v)) continue;
    const after = (graph.inEdges(v) ?? []).filter(e => !isSource(e.v)).map(e => late.get(e.v)! + graph.edge(e).minlen);
    if (after.length) graph.node(v).rank = Math.max(...after);
  }
  for (const v of nodes) {
    const out = graph.outEdges(v) ?? [];
    if (isSource(v) && out.length) graph.node(v).rank = Math.min(...out.map(e => graph.node(e.w).rank! - graph.edge(e).minlen));
  }
}

/**
 * What Organize moves as one piece: a rule with the results stacked under it
 * (each fact under its first producer), or a fact nothing produces. `members`
 * lists node keys top to bottom.
 */
type Unit = { key: string; members: string[] };

/** The units of a graph, and the unit each node key belongs to. */
function unitsOf(graph: Graph): { units: Unit[]; unitOf: Map<string, string> } {
  const units: Unit[] = [];
  const unitOf = new Map<string, string>();
  for (const rule of graph.rules.values()) {
    const key = ruleKey(rule.id);
    const members = [key];
    for (const fact of rule.produces) {
      const info = graph.facts.get(fact.name);
      const fk = factKey(fact.name);
      if (info?.producers[0] === rule.id && !unitOf.has(fk) && !members.includes(fk)) members.push(fk);
    }
    for (const member of members) unitOf.set(member, key);
    units.push({ key, members });
  }
  for (const info of graph.facts.values()) {
    const key = factKey(info.name);
    if (unitOf.has(key)) continue;
    unitOf.set(key, key);
    units.push({ key, members: [key] });
  }
  return { units, unitOf };
}

/** Offsets of a unit's members from its top-left corner, and the unit's size. Folded results do not reserve stacked vertical space in `size`, while still receiving valid docked v1 offsets. */
function stackOf(members: readonly string[], sizeOf: (key: string) => Size, folded?: ReadonlySet<string>): { offsets: Map<string, Point>; size: Size } {
  const offsets = new Map<string, Point>();
  const [head, ...results] = members;
  const first = sizeOf(head!);
  offsets.set(head!, { x: 0, y: 0 });
  let width = first.width, y = first.height;
  const visible = folded?.size ? results.filter(key => !folded.has(key)) : results;
  const hidden = folded?.size ? results.filter(key => folded.has(key)) : [];
  for (const key of visible) {
    const size = sizeOf(key);
    y += spacing.stack.gap;
    offsets.set(key, { x: spacing.stack.indent, y });
    width = Math.max(width, spacing.stack.indent + size.width);
    y += size.height;
  }
  const size = { width, height: y };
  let dockedY = visible.length ? y : metrics.rule.height;
  for (const key of hidden) {
    const factSize = sizeOf(key);
    dockedY += spacing.stack.gap;
    offsets.set(key, { x: spacing.stack.indent, y: dockedY });
    dockedY += factSize.height;
  }
  return { offsets, size };
}

/**
 * Estimates peak rank breadth and peak inter-rank wire crossings before dagre
 * runs, using the same reverse-longest-path ranking as `sinksAfterReads` (with
 * cycles broken during DFS). Used to scale dagre's vertical `nodesep`/`edgesep`
 * in a single pass on wide, dense graphs without slowing down layout.
 */
function estimateCrowding(units: readonly Unit[], wires: readonly Wire[], outputs: ReadonlySet<string>): { maxBreadth: number; maxCrossings: number } {
  const out = new Map<string, string[]>(units.map(unit => [unit.key, []]));
  const inc = new Map<string, string[]>(units.map(unit => [unit.key, []]));
  for (const wire of wires) {
    out.get(wire.from)?.push(wire.to);
    inc.get(wire.to)?.push(wire.from);
  }
  const late = new Map<string, number>();
  const state = new Map<string, 1 | 2>();
  const rankOf = (v: string): number => {
    const cached = late.get(v);
    if (cached !== undefined) return cached;
    if (state.get(v) === 1) return 0;
    state.set(v, 1);
    let rank = Infinity;
    for (const w of out.get(v) ?? []) {
      if (state.get(w) === 1) continue;
      rank = Math.min(rank, rankOf(w) - 1);
    }
    if (rank === Infinity) rank = 0;
    state.set(v, 2);
    late.set(v, rank);
    return rank;
  };
  for (const unit of units) rankOf(unit.key);
  const rank = new Map(late);
  const isSource = (v: string) => !(inc.get(v)?.length);
  for (const unit of units) {
    if (out.get(unit.key)?.length || outputs.has(unit.key)) continue;
    const after = (inc.get(unit.key) ?? []).filter(v => !isSource(v)).map(v => late.get(v)! + 1);
    if (after.length) rank.set(unit.key, Math.max(...after));
  }
  for (const unit of units) {
    const outs = out.get(unit.key) ?? [];
    if (isSource(unit.key) && outs.length) rank.set(unit.key, Math.min(...outs.map(w => rank.get(w)! - 1)));
  }
  const levels = [...new Set(rank.values())].sort((a, b) => a - b);
  const indexOf = new Map(levels.map((level, index) => [level, index]));
  const counts = new Array<number>(levels.length).fill(0);
  for (const unit of units) counts[indexOf.get(rank.get(unit.key)!)!]!++;
  const crossings = new Array<number>(Math.max(0, levels.length - 1)).fill(0);
  for (const wire of wires) {
    const a = indexOf.get(rank.get(wire.from)!)!, b = indexOf.get(rank.get(wire.to)!)!;
    for (let r = a; r < b; r++) crossings[r]!++;
  }
  return { maxBreadth: Math.max(1, ...counts), maxCrossings: Math.max(0, ...crossings) };
}

/** Undirected connected components of `units` along `wires`. */
function componentsOf(units: readonly Unit[], wires: readonly Wire[]): string[][] {
  const adjacent = new Map<string, string[]>(units.map(unit => [unit.key, []]));
  for (const wire of wires) {
    adjacent.get(wire.from)?.push(wire.to);
    adjacent.get(wire.to)?.push(wire.from);
  }
  const seen = new Set<string>();
  const components: string[][] = [];
  for (const unit of units) {
    if (seen.has(unit.key)) continue;
    const members: string[] = [];
    const queue = [unit.key];
    seen.add(unit.key);
    while (queue.length) {
      const current = queue.pop()!;
      members.push(current);
      for (const next of adjacent.get(current) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    components.push(members);
  }
  return components;
}

type LayoutBox = { key: string; rank: number; x: number; y: number; width: number; height: number };

/**
 * Groups rule units of one connected component into coherent vertical bands by
 * Go source file while keeping every rule at its topological Dagre rank.
 * Single-file inputs travel with their file's band; multi-file inputs settle
 * near their readers' vertical centre in a clear slot of their own rank.
 */
function arrangeFileBands(graph: Graph, component: readonly LayoutBox[], wires: readonly Wire[], nodeGap: number) {
  const byKey = new Map(component.map(box => [box.key, box]));
  const adjacent = new Map<string, string[]>(component.map(box => [box.key, []]));
  for (const wire of wires) {
    if (!byKey.has(wire.from) || !byKey.has(wire.to)) continue;
    adjacent.get(wire.from)!.push(wire.to);
    adjacent.get(wire.to)!.push(wire.from);
  }

  const ruleFileOf = (key: string) => key.startsWith('rule:') ? graph.rules.get(key.slice('rule:'.length))?.file : undefined;
  const groups = new Map<string, LayoutBox[]>();
  const ruleUnitsByFile = new Map<string, LayoutBox[]>();
  const sharedFacts: LayoutBox[] = [];

  for (const box of component) {
    const file = ruleFileOf(box.key);
    if (file) {
      let list = groups.get(file);
      if (!list) groups.set(file, list = []);
      list.push(box);
      let rules = ruleUnitsByFile.get(file);
      if (!rules) ruleUnitsByFile.set(file, rules = []);
      rules.push(box);
      continue;
    }
    const neighbourFiles = new Set<string>();
    for (const other of adjacent.get(box.key) ?? []) {
      const otherFile = ruleFileOf(other);
      if (otherFile) neighbourFiles.add(otherFile);
    }
    if (neighbourFiles.size === 1) {
      const [only] = neighbourFiles;
      let list = groups.get(only!);
      if (!list) groups.set(only!, list = []);
      list.push(box);
    } else {
      sharedFacts.push(box);
    }
  }
  if (ruleUnitsByFile.size < 2) return;

  // Order files by their Dagre median vertical centre (preserving crossing-minimized file order),
  // tie-breaking by file path for full determinism.
  const medianY = (list: readonly LayoutBox[]) => {
    const ys = list.map(box => box.y + box.height / 2).sort((a, b) => a - b);
    const mid = Math.floor(ys.length / 2);
    return ys.length % 2 ? ys[mid]! : (ys[mid - 1]! + ys[mid]!) / 2;
  };
  const files = [...ruleUnitsByFile.keys()].sort((a, b) => medianY(ruleUnitsByFile.get(a)!) - medianY(ruleUnitsByFile.get(b)!) || a.localeCompare(b));

  const bandGap = Math.max(spacing.band, nodeGap + 20);
  const placedByRank = new Map<number, LayoutBox[]>();
  const bandSpans: { top: number; bottom: number; minRank: number; maxRank: number }[] = [];
  let cursor = 0;

  for (const file of files) {
    const members = groups.get(file)!;
    const memberSet = new Set(members.map(box => box.key));
    const byRank = new Map<number, LayoutBox[]>();
    for (const box of members) {
      let col = byRank.get(box.rank);
      if (!col) byRank.set(box.rank, col = []);
      col.push(box);
    }
    const rankHeights = new Map<number, number>();
    const localY = new Map<string, number>();
    for (const [rank, col] of byRank) {
      col.sort((a, b) => a.y - b.y || a.key.localeCompare(b.key));
      let y = 0;
      for (const box of col) {
        localY.set(box.key, y);
        y += box.height + nodeGap;
      }
      rankHeights.set(rank, Math.max(0, y - nodeGap));
    }
    const bandHeight = Math.max(0, ...rankHeights.values());
    // Vertically centre each rank's stack inside the band first.
    for (const [rank, col] of byRank) {
      const offset = (bandHeight - rankHeights.get(rank)!) / 2;
      for (const box of col) localY.set(box.key, localY.get(box.key)! + offset);
    }
    // Refine shorter ranks toward the mean centre Y of their intra-file neighbours in adjacent ranks.
    const sortedRanks = [...byRank.keys()].sort((a, b) => a - b);
    for (const rank of sortedRanks) {
      const height = rankHeights.get(rank)!;
      if (height >= bandHeight) continue;
      const col = byRank.get(rank)!;
      const centres: number[] = [];
      for (const box of col) {
        for (const other of adjacent.get(box.key) ?? []) {
          if (!memberSet.has(other)) continue;
          const nb = byKey.get(other)!;
          if (nb.rank === rank) continue;
          centres.push(localY.get(other)! + nb.height / 2);
        }
      }
      if (!centres.length) continue;
      const mean = centres.reduce((sum, v) => sum + v, 0) / centres.length;
      const offset = clamp(mean - height / 2, 0, bandHeight - height);
      let y = offset;
      for (const box of col) {
        localY.set(box.key, y);
        y += box.height + nodeGap;
      }
    }

    for (const box of members) {
      box.y = cursor + localY.get(box.key)!;
      let col = placedByRank.get(box.rank);
      if (!col) placedByRank.set(box.rank, col = []);
      col.push(box);
    }
    const fileRules = ruleUnitsByFile.get(file)!;
    const minRank = Math.min(...fileRules.map(box => box.rank));
    const maxRank = Math.max(...fileRules.map(box => box.rank));
    const top = Math.min(...fileRules.map(box => box.y));
    const bottom = Math.max(...fileRules.map(box => box.y + box.height));
    bandSpans.push({ top, bottom, minRank, maxRank });
    cursor += bandHeight + bandGap;
  }

  // Place multi-file / broadcast non-rule units near their neighbours' vertical centre,
  // clearing every unit in the same rank by at least `nodeGap` (and preferring slots clear of file frames).
  sharedFacts.sort((a, b) => a.rank - b.rank || a.y - b.y || a.key.localeCompare(b.key));
  for (const box of sharedFacts) {
    const neighbours = (adjacent.get(box.key) ?? []).map(key => byKey.get(key)!).filter(other => !sharedFacts.includes(other));
    const targetY = neighbours.length
      ? neighbours.reduce((sum, nb) => sum + nb.y + nb.height / 2, 0) / neighbours.length - box.height / 2
      : box.y;
    const col = placedByRank.get(box.rank) ?? [];
    const straddling = bandSpans.filter(span => span.minRank <= box.rank && box.rank <= span.maxRank);
    const candidates = [
      targetY,
      ...col.flatMap(other => [other.y - box.height - nodeGap, other.y + other.height + nodeGap]),
      ...straddling.flatMap(span => [
        span.top - framePadding.top - box.height - spacing.clearance,
        span.bottom + framePadding.bottom + spacing.clearance,
      ]),
    ];
    const clearsCol = (y: number) => col.every(other => y + box.height + nodeGap <= other.y || other.y + other.height + nodeGap <= y);
    const clearsFrames = (y: number) => straddling.every(span =>
      y + box.height + spacing.clearance <= span.top - framePadding.top || span.bottom + framePadding.bottom + spacing.clearance <= y);

    let bestY: number | undefined;
    let bestDist = Infinity;
    for (const y of candidates) {
      const dist = Math.abs(y - targetY);
      if (dist < bestDist && clearsCol(y) && clearsFrames(y)) { bestY = y; bestDist = dist; }
    }
    if (bestY === undefined) {
      for (const y of candidates) {
        const dist = Math.abs(y - targetY);
        if (dist < bestDist && clearsCol(y)) { bestY = y; bestDist = dist; }
      }
    }
    box.y = bestY ?? targetY;
    col.push(box);
    placedByRank.set(box.rank, col);
  }
}

/** A whisper-quiet passive frame wrapping one Go file's rules and docked results. */
export type FileFrame = { file: string; rect: Rect };

export type FileFrameOptions = {
  collapsedFiles?: ReadonlySet<string>;
  compactFacts?: ReadonlySet<string>;
};

/**
 * Passive group frames for a multi-file ruleset: one softly padded bounding box
 * per expanded rule-bearing Go file (covering its rules and their visible
 * docked results). Returns empty for single-file rulesets, and auto-hides any
 * file whose frame overlaps another expanded file's frame or contains an
 * expanded rule from another file so manual scattering never produces broken
 * overlapping boxes.
 */
export function fileFrames(graph: Graph, positions: ReadonlyMap<string, Point>, sizes: ReadonlyMap<string, Size>, options?: FileFrameOptions): FileFrame[] {
  const collapsed = options?.collapsedFiles;
  const compactFacts = options?.compactFacts;
  const byFile = new Map<string, string[]>();
  for (const rule of graph.rules.values()) {
    let list = byFile.get(rule.file);
    if (!list) byFile.set(rule.file, list = []);
    list.push(rule.id);
  }
  if (byFile.size < 2) return [];

  const rects = new Map<string, Rect>();
  for (const [key, at] of positions) {
    const size = sizes.get(key);
    if (size) rects.set(key, rectAt(at, size));
  }

  const raw: FileFrame[] = [];
  for (const [file, ruleIds] of byFile) {
    if (collapsed?.has(file)) continue;
    const memberRects: Rect[] = [];
    for (const id of ruleIds) {
      const ruleRect = rects.get(ruleKey(id));
      if (!ruleRect) continue;
      memberRects.push(ruleRect);
      for (const resultKey of dockedResults(graph, id, rects)) {
        if (compactFacts?.has(resultKey)) continue;
        const resultRect = rects.get(resultKey);
        if (resultRect) memberRects.push(resultRect);
      }
    }
    const inner = boundsOf(memberRects);
    if (!inner) continue;
    raw.push({
      file,
      rect: {
        x: Math.round(inner.x - framePadding.left),
        y: Math.round(inner.y - framePadding.top),
        width: Math.round(inner.width + framePadding.left + framePadding.right),
        height: Math.round(inner.height + framePadding.top + framePadding.bottom),
      },
    });
  }

  return raw.filter(frame => {
    for (const other of raw) {
      if (other.file !== frame.file && overlaps(frame.rect, other.rect)) return false;
    }
    for (const rule of graph.rules.values()) {
      if (rule.file === frame.file || collapsed?.has(rule.file)) continue;
      const rect = rects.get(ruleKey(rule.id));
      if (rect && overlaps(frame.rect, rect)) return false;
    }
    return true;
  });
}

/** Optional layout modifiers for `organize()`. */
export type OrganizeOptions = {
  /** When true, 1:1 compactable derived facts do not reserve stacked vertical space in `stackOf`, while still receiving valid docked v1 positions. */
  compact?: boolean;
  /** Optional explicit set of folded fact names or `fact:` keys (defaults to `compactableFacts(graph).ownerOf` when `compact` is true). */
  compactFacts?: ReadonlySet<string>;
};

/**
 * Lays out every node left to right. A rule and its results are one unit,
 * the results stacked under the rule (see `stackOf`). Dagre ranks and orders
 * the units (each one column after what it reads) and sets their vertical
 * positions, scaling vertical separation when layers are wide or wire-dense,
 * and separating disconnected components into distinct vertical bands. Then
 * the columns are packed: a unit starts after the units before it that it is
 * wired to or that share its height band, with wider horizontal channels across
 * busy rank boundaries, not after the widest unit of the column before. Last, a
 * fact nothing produces (an input) moves right until it sits just before its
 * first reader. Returns top-left corners in whole canvas units, with the
 * top-left of the drawing at (0, 0). Throws when dagre returns geometry that
 * cannot be drawn.
 */
export function organize(graph: Graph, sizes: ReadonlyMap<string, Size>, settings: Tuning = tuning, options?: OrganizeOptions): Map<string, Point> {
  const sizeOf = (key: string) => sizes.get(key) ?? { width: 120, height: 30 };
  const folded = new Set<string>();
  if (options?.compactFacts) {
    for (const entry of options.compactFacts) folded.add(entry.startsWith('fact:') ? entry : factKey(entry));
  } else if (options?.compact) {
    for (const name of compactableFacts(graph).ownerOf.keys()) folded.add(factKey(name));
  }
  const { units, unitOf } = unitsOf(graph);
  const stacks = new Map(units.map(unit => [unit.key, stackOf(unit.members, sizeOf, folded)]));
  const ruleFiles = new Set([...graph.rules.values()].map(rule => rule.file));
  const multiFile = ruleFiles.size >= 2;
  // Wires between units. A rule's own results and a rule reading its own result (a cycle) join nothing.
  // High-fan-out/fan-in hub reads are deweighted so broadcast/sink edges do not outvote local chains;
  // in multi-file rulesets, intra-file reads get higher affinity than cross-file reads.
  const wires: Wire[] = [];
  for (const edge of graph.edges) {
    const produce = edge.kind === 'produce';
    const rawFrom = produce ? ruleKey(edge.rule) : factKey(edge.fact);
    const rawTo = produce ? factKey(edge.fact) : ruleKey(edge.rule);
    const from = unitOf.get(rawFrom), to = unitOf.get(rawTo);
    if (!from || !to || from === to) continue;
    let weight: number;
    if (produce) {
      weight = settings.produceWeight;
    } else {
      const factInfo = graph.facts.get(edge.fact);
      const ruleInfo = graph.rules.get(edge.rule);
      const isHub = (factInfo?.readers.length ?? 0) >= hubFoldThreshold || (ruleInfo?.reads.length ?? 0) >= hubFoldThreshold;
      const sameFile = multiFile && from.startsWith('rule:') && to.startsWith('rule:')
        && graph.rules.get(from.slice('rule:'.length))?.file === ruleInfo?.file;
      weight = isHub ? orderingWeights.hub : sameFile ? orderingWeights.sameFile : orderingWeights.crossFile;
    }
    wires.push({ from, to, produce, weight });
  }
  const dagre = new Dagre<GraphLabel, NodeLabel, EdgeLabel>({ multigraph: true });
  const outputs = new Set(units.filter(unit => unit.members.some(key => key.startsWith('fact:') && graph.facts.get(key.slice('fact:'.length))?.requested)).map(unit => unit.key));
  const { maxBreadth, maxCrossings } = estimateCrowding(units, wires, outputs);
  const verticalPressure = Math.max(0, maxBreadth - spread.breadthThreshold, Math.floor((maxCrossings - spread.wireThreshold) / 3));
  const nodeGap = spacing.node + Math.min(spread.maxExtraNode, verticalPressure * spread.nodePerUnit);
  const edgeGap = spacing.edge + Math.min(spread.maxExtraEdge, verticalPressure * spread.edgePerUnit);
  // Dagre takes a function as its ranker, though its types name only strings.
  const ranker = (settings.ranker === 'sinks-after-reads' ? (of: RankGraph) => sinksAfterReads(of, outputs) : settings.ranker) as 'longest-path';
  dagre.setGraph({ rankdir: 'LR', ranker, align: settings.align, ranksep: spacing.read, nodesep: nodeGap, edgesep: edgeGap, marginx: 0, marginy: 0 });
  for (const unit of units) dagre.setNode(unit.key, { ...stacks.get(unit.key)!.size });
  wires.forEach((wire, index) => dagre.setEdge(wire.from, wire.to, { minlen: 1, weight: wire.weight ?? 1 }, `${index}`));
  dagreLayout(dagre);

  // Dagre puts every node of a rank on one vertical line, so the line is the rank.
  type Box = { key: string; rank: number; x: number; y: number; width: number; height: number };
  const boxes = new Map<string, Box>();
  const lines: number[] = [];
  for (const unit of units) {
    const node = dagre.node(unit.key);
    const x = node?.x, y = node?.y;
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Invalid node geometry: ${unit.key}`);
    const { width, height } = stacks.get(unit.key)!.size;
    boxes.set(unit.key, { key: unit.key, rank: Math.round(x), x: 0, y: y - height / 2, width, height });
    lines.push(Math.round(x));
  }
  const ranks = [...new Set(lines)].sort((a, b) => a - b);
  for (const box of boxes.values()) box.rank = ranks.indexOf(box.rank);

  // In multi-file rulesets, group each file's rule units into coherent vertical bands while keeping every rule at its
  // natural topological rank. Cross-cutting downstream files stay on the right and all nodes stay overlap-free.
  const components = componentsOf(units, wires);
  if (multiFile) {
    for (const keys of components) arrangeFileBands(graph, keys.map(key => boxes.get(key)!), wires, nodeGap);
  }

  // Separate disconnected components into clear vertical bands, preserving dagre's top-to-bottom order.
  if (components.length > 1) {
    const componentGap = Math.max(spacing.component, Math.round(nodeGap * 1.5));
    const spans = components.map(keys => {
      const members = keys.map(key => boxes.get(key)!);
      const top = Math.min(...members.map(box => box.y));
      const bottom = Math.max(...members.map(box => box.y + box.height));
      return { members, top, bottom };
    }).sort((a, b) => a.top - b.top);
    let cursor = spans[0]!.bottom;
    for (const span of spans.slice(1)) {
      const shift = Math.max(0, cursor + componentGap - span.top);
      if (shift > 0) for (const box of span.members) box.y += shift;
      cursor = Math.max(cursor, span.bottom + shift);
    }
  }

  // Per-boundary horizontal gaps: widen boundaries crossed by many wires or flanked by wide ranks.
  const rankCounts = new Array<number>(ranks.length).fill(0);
  for (const box of boxes.values()) rankCounts[box.rank]!++;
  const crossings = new Array<number>(Math.max(0, ranks.length - 1)).fill(0);
  for (const wire of wires) {
    const from = boxes.get(wire.from)!, to = boxes.get(wire.to)!;
    for (let r = from.rank; r < to.rank; r++) crossings[r]!++;
  }
  const boundaryGaps = crossings.map((count, r) => {
    const layerBreadth = Math.max(rankCounts[r]!, rankCounts[r + 1]!);
    const pressure = Math.max(0, count - spread.wireThreshold, (layerBreadth - spread.breadthThreshold) * 3);
    return spacing.read + Math.min(spread.maxExtraRead, Math.round(pressure * spread.readPerWire));
  });
  const layerGap = (fromRank: number, toRank: number) => {
    let widest = spacing.read;
    for (let r = fromRank; r < toRank; r++) widest = Math.max(widest, boundaryGaps[r] ?? spacing.read);
    return widest;
  };

  const before = new Map<string, Wire[]>(), after = new Map<string, Wire[]>();
  for (const wire of wires) {
    before.set(wire.to, [...before.get(wire.to) ?? [], wire]);
    after.set(wire.from, [...after.get(wire.from) ?? [], wire]);
  }
  const gap = (wire: Wire, fromRank: number, toRank: number) => wire.produce ? spacing.produce : layerGap(fromRank, toRank);
  const sameBand = (a: Box, b: Box) => a.y < b.y + b.height + nodeGap && b.y < a.y + a.height + nodeGap;
  const ordered = [...boxes.values()].sort((a, b) => a.rank - b.rank);

  // Pack left to right. A wire against the rank order (a cycle dagre broke) constrains nothing.
  for (const box of ordered) {
    let x = 0;
    for (const wire of before.get(box.key) ?? []) {
      const from = boxes.get(wire.from)!;
      if (from.rank < box.rank) x = Math.max(x, from.x + from.width + gap(wire, from.rank, box.rank));
    }
    for (const other of ordered) {
      if (other.rank >= box.rank) break;
      if (sameBand(other, box)) x = Math.max(x, other.x + other.width + layerGap(other.rank, box.rank));
    }
    box.x = x;
  }
  // Inputs move right to their first reader, rightmost first so one never passes another.
  for (const box of [...ordered].reverse()) {
    if ((before.get(box.key) ?? []).some(wire => boxes.get(wire.from)!.rank < box.rank)) continue;
    let limit = Infinity;
    for (const wire of after.get(box.key) ?? []) {
      const to = boxes.get(wire.to)!;
      if (to.rank > box.rank) limit = Math.min(limit, to.x - gap(wire, box.rank, to.rank) - box.width);
    }
    for (const other of ordered) {
      if (other.rank > box.rank && sameBand(other, box)) limit = Math.min(limit, other.x - layerGap(box.rank, other.rank) - box.width);
    }
    if (Number.isFinite(limit) && limit > box.x) box.x = limit;
  }

  const corners = new Map<string, Point>();
  const bounds = boundsOf(boxes.values()) ?? { x: 0, y: 0 };
  for (const unit of units) {
    const box = boxes.get(unit.key)!;
    for (const [key, offset] of stacks.get(unit.key)!.offsets) {
      corners.set(key, { x: Math.round(box.x - bounds.x + offset.x), y: Math.round(box.y - bounds.y + offset.y) });
    }
  }
  // In the graph's node order, as every other position map.
  return new Map(nodeKeys(graph).map(key => [key, corners.get(key)!]));
}

/**
 * The nearest free spot for a node of `size` wanted at `want`: the same x, the
 * y moved down or up in small steps until it clears every rect in `others` by
 * the clearance. `down` searches downwards only. Rounded to whole units.
 */
export function freeSpot(want: Point, size: Size, others: readonly Rect[], down = false): Point {
  const step = 8;
  for (let index = 0; index < 400; index++) {
    // 0, +1, -1, +2, -2, ... steps, or 0, +1, +2, ... downwards
    const offset = down ? index * step : index === 0 ? 0 : (index % 2 ? 1 : -1) * Math.ceil(index / 2) * step;
    const candidate = { x: Math.round(want.x), y: Math.round(want.y + offset) };
    if (!others.some(rect => overlaps(rectAt(candidate, size), rect, spacing.clearance))) return candidate;
  }
  return { x: Math.round(want.x), y: Math.round(want.y) };
}

/**
 * The free spot nearest to `want` in its own column: straight up or down to
 * where a box of its size clears every rect in `others` by the clearance.
 * A node set down on another goes there, so it covers no name and keeps its
 * place in the left-to-right order. A box moved the least way out ends just
 * above or just below one of the others, so those are the candidates; above
 * them all there is always room. Whole units when `want` and `others` are.
 */
export function nearestFree(want: Rect, others: readonly Rect[]): Point {
  const gap = spacing.clearance;
  const ys = [want.y, ...others.flatMap(rect => [Math.floor(rect.y - want.height - gap), Math.ceil(rect.y + rect.height + gap)])];
  let best = want.y, least = Infinity;
  for (const y of ys) {
    const distance = Math.abs(y - want.y);
    if (distance >= least || others.some(rect => overlaps({ ...want, y }, rect, gap))) continue;
    best = y;
    least = distance;
  }
  return { x: want.x, y: best };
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
 * Where a node that just appeared goes. A result goes under its rule, below
 * the rule's other results stacked there, as Organize stacks them. Any other
 * node goes right of what flows into it (a reader right of its fact), else
 * left of what it flows into (an input left of its reader), vertically
 * centred on those neighbours. Then it moves clear of every other node.
 * Undefined when no neighbour is placed.
 */
export function besideNeighbours(graph: Graph, key: string, size: Size, placed: ReadonlyMap<string, Point>, sizes: ReadonlyMap<string, Size>): Point | undefined {
  const { before, after } = neighbours(graph, key);
  const rectOf = (other: string) => {
    const at = placed.get(other);
    return at ? rectAt(at, sizes.get(other) ?? { width: 0, height: 0 }) : undefined;
  };
  const rects = (keys: string[]) => keys.flatMap(other => rectOf(other) ?? []);
  if (key.startsWith('fact:')) {
    const producer = before.find(rule => placed.has(rule));
    if (producer) return underRule(graph, key, size, producer, placed, sizes);
  }
  const middle = (list: Rect[]) => list.reduce((sum, rect) => sum + rect.y + rect.height / 2, 0) / list.length - size.height / 2;
  const left = rects(before);
  const right = rects(after);
  let want: Point | undefined;
  if (left.length) want = { x: Math.max(...left.map(rect => rect.x + rect.width)) + spacing.read, y: middle(left) };
  else if (right.length) want = { x: Math.min(...right.map(rect => rect.x)) - spacing.read - size.width, y: middle(right) };
  if (!want) return undefined;
  return freeSpot(want, size, allRects(placed, sizes));
}

/**
 * The spot for result `key` of `rule`: indented under the rule, below the
 * results already stacked there. The stack's own nodes need only the stack's
 * gap; everything else keeps the usual clearance.
 */
function underRule(graph: Graph, key: string, size: Size, rule: string, placed: ReadonlyMap<string, Point>, sizes: ReadonlyMap<string, Size>): Point {
  const ruleRect = rectAt(placed.get(rule)!, sizes.get(rule) ?? { width: 0, height: 0 });
  const stack = [rule];
  let bottom = ruleRect.y + ruleRect.height;
  for (const fact of graph.rules.get(rule.slice(rule.indexOf(':') + 1))?.produces ?? []) {
    const other = factKey(fact.name);
    const at = placed.get(other);
    if (other === key || !at) continue;
    const rect = rectAt(at, sizes.get(other) ?? { width: 0, height: 0 });
    if (!stacked(ruleRect, rect)) continue;
    stack.push(other);
    bottom = Math.max(bottom, rect.y + rect.height);
  }
  // A stack node shrunk by clearance - gap on each side, tested with the clearance, keeps exactly the gap.
  const shrink = spacing.clearance - spacing.stack.gap;
  const others = [...placed].map(([other, at]) => {
    const rect = rectAt(at, sizes.get(other) ?? { width: 0, height: 0 });
    return stack.includes(other) ? { x: rect.x + shrink, y: rect.y + shrink, width: rect.width - 2 * shrink, height: rect.height - 2 * shrink } : rect;
  });
  return freeSpot({ x: ruleRect.x + spacing.stack.indent, y: bottom + spacing.stack.gap }, size, others, true);
}

/**
 * Whether `result` sits stacked under or over `rule`: their horizontal extents
 * overlap, its left edge is right of the rule's elbow trunk and left of the
 * rule's out port, and they do not overlap vertically. Such a produce wire is
 * drawn as an elbow (see `wirePath`).
 */
export function stacked(rule: Rect, result: Rect): boolean {
  const minimum = elbow.trunk + elbow.radius + arrow.length;
  return result.x >= rule.x + minimum && result.x < rule.x + rule.width
    && (result.y >= rule.y + rule.height || result.y + result.height <= rule.y);
}

/**
 * The results docked under or over `rule`: those it alone produces whose
 * produce wire is drawn as the elbow. Moving the rule carries them along.
 */
export function dockedResults(graph: Graph, rule: string, rects: ReadonlyMap<string, Rect>): string[] {
  const ruleRect = rects.get(ruleKey(rule));
  if (!ruleRect) return [];
  return (graph.rules.get(rule)?.produces ?? []).flatMap(fact => {
    const key = factKey(fact.name), rect = rects.get(key);
    return rect && graph.facts.get(fact.name)?.producers.length === 1 && stacked(ruleRect, rect) ? [key] : [];
  });
}

function allRects(placed: ReadonlyMap<string, Point>, sizes: ReadonlyMap<string, Size>): Rect[] {
  return [...placed].map(([key, at]) => rectAt(at, sizes.get(key) ?? { width: 0, height: 0 }));
}

/**
 * Places `keys` one at a time, each beside a neighbour already placed when it
 * has one (so a new rule's new result goes under the rule), else under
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
      at = freeSpot(bounds ? { x: bounds.x, y: bounds.y + bounds.height + spacing.component } : { x: 0, y: 0 }, size, allRects(placed, sizes));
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

/** A wire's geometry: one run of cubic Béziers, or the corners of a line whose corners are rounded off. */
export type Shape = { curve: Curve } | { corners: Point[]; radius: number };

/** A wire as drawn: its shape, that shape's SVG path, and whether it runs under a node it does not connect. */
export type Route = { shape: Shape; d: string; crosses: boolean };

const curved = (curve: Curve): Route => ({ shape: { curve }, d: curvePath(curve), crosses: false });
const cornered = (corners: Point[], radius: number): Route => ({ shape: { corners, radius }, d: rounded(corners, radius), crosses: false });

/**
 * The path of `shape` with its start moved by `from` and its end by `to`:
 * what a wire's route becomes while its two nodes are drawn off their
 * anchors. The first two points move with the start and the last two with
 * the end, so the wire still leaves and arrives level, and every point
 * between moves by its share of the way from one to the other. A curve's
 * points are its ends and its controls; a cornered line's are its corners,
 * which are rounded off after they have moved.
 */
export function bentPath(shape: Shape, from: Point, to: Point): string {
  const points = 'curve' in shape ? [shape.curve.start, ...shape.curve.segments.flat()] : shape.corners;
  const last = points.length - 1;
  const moved = points.map((point, index) => {
    const share = last < 3 ? index / Math.max(1, last) : Math.min(1, Math.max(0, (index - 1) / (last - 2)));
    return { x: point.x + from.x + (to.x - from.x) * share, y: point.y + from.y + (to.y - from.y) * share };
  });
  if (!('curve' in shape)) return rounded(moved, shape.radius);
  const segments: [Point, Point, Point][] = [];
  for (let index = 1; index < moved.length; index += 3) segments.push([moved[index]!, moved[index + 1]!, moved[index + 2]!]);
  return curvePath({ start: moved[0]!, segments });
}

/**
 * The wire between two node rects, from the middle of the source's right edge
 * to just before the middle of the target's left edge, where `arrowPath`
 * draws the head. A produce wire into a result stacked under (or over) its
 * rule is a short elbow out of the rule's bottom (or top) edge, like a branch
 * in a tree view. A forward wire is a horizontal cubic Bézier that bends
 * around `nodes` and `trunks` when it can (`forwardCurve`). A backward
 * produce wire into a result below, above, or left of its rule leaves the
 * rule's bottom or top edge (`branchPoints`). Any other backward wire (target
 * left of source) takes the rounded detour of `detourAround`. `nodes` are the
 * nodes the wire does not connect, `trunks` the elbow trunks of other rules.
 */
export function wireRoute(from: Rect, to: Rect, produce = false, nodes: readonly Rect[] = [], trunks: readonly Rect[] = []): Route {
  const end = { x: to.x - arrow.length, y: to.y + to.height / 2 };
  const polyline = (points: Point[]): Route => {
    return { ...cornered(points, detourSpacing.radius), crosses: hitCount(sample(points), nodes) > 0 };
  };
  if (produce && stacked(from, to)) return cornered(elbowPoints(from, end), elbow.radius);
  const start = { x: from.x + from.width, y: from.y + from.height / 2 };
  if (end.x >= start.x) {
    const curve = forwardCurve(start, end, [...nodes, ...trunks]);
    return { ...curved(curve), crosses: hitCount(trace(curve), nodes) > 0 };
  }
  if (produce) {
    const points = branchPoints(from, to, end);
    if (points) return polyline(points);
  }
  return polyline(detourAround(start, end, from, to, nodes));
}

/** Dedicated vertical trunk X coordinates for broadcast fan-out facts and aggregator fan-in rules. */
export type BusTrunks = {
  broadcast: ReadonlyMap<string, number>;
  aggregator: ReadonlyMap<string, number>;
};

/** Whether a vertical trunk segment at `x` from `y1` to `y2` clears every rect in `obstacles` by `margin`. */
function verticalClear(x: number, y1: number, y2: number, obstacles: readonly Rect[], margin = 2): boolean {
  const top = Math.min(y1, y2), bottom = Math.max(y1, y2);
  for (const rect of obstacles) {
    if (x > rect.x - margin && x < rect.x + rect.width + margin && bottom > rect.y - margin && top < rect.y + rect.height + margin) {
      return false;
    }
  }
  return true;
}

/**
 * Allocates shared vertical orthogonal trunks ("buses") for high-fan-out
 * broadcast facts (`>= bus.fanOut` forward reads) and high-fan-in aggregator
 * rules (`>= bus.fanIn` forward reads). Parallel trunks sharing a vertical
 * corridor are offset by `bus.laneGap` so adjacent hubs form crisp parallel
 * rails rather than a single overlapping curtain. When `compactOwners` is
 * supplied (Compact Results mode), reads of folded facts originate from their
 * owning producer rule's right edge.
 */
export function busTrunks(graph: Graph, rects: ReadonlyMap<string, Rect>, compactOwners?: ReadonlyMap<string, string>): BusTrunks {
  const broadcast = new Map<string, number>();
  const aggregator = new Map<string, number>();

  // Docked results share their producer's unit, as in #drawWires.
  const unitOf = new Map<string, string>();
  for (const id of graph.rules.keys()) {
    for (const result of dockedResults(graph, id, rects)) unitOf.set(result, ruleKey(id));
  }

  type ForwardRead = { from: string; to: string; source: Rect; target: Rect };
  const bySource = new Map<string, ForwardRead[]>();
  const byTarget = new Map<string, ForwardRead[]>();
  for (const edge of graph.edges) {
    if (edge.kind !== 'read') continue;
    const owner = compactOwners?.get(edge.fact);
    const from = owner ? ruleKey(owner) : factKey(edge.fact);
    const to = ruleKey(edge.rule);
    if (from === to) continue;
    const source = rects.get(from), target = rects.get(to);
    if (!source || !target) continue;
    if ((target.x - arrow.length) - (source.x + source.width) < 2 * bus.minStub) continue;
    const item: ForwardRead = { from, to, source, target };
    let out = bySource.get(from);
    if (!out) bySource.set(from, out = []);
    out.push(item);
    let inc = byTarget.get(to);
    if (!inc) byTarget.set(to, inc = []);
    inc.push(item);
  }

  const allEntries = [...rects.entries()];
  const obstaclesFor = (from: string, to: string) => {
    const own = new Set([from, to, unitOf.get(from), unitOf.get(to)]);
    return allEntries.flatMap(([key, rect]) => own.has(key) ? [] : [rect]);
  };

  const allocated: { x: number; top: number; bottom: number }[] = [];
  const overlapsSpan = (aTop: number, aBottom: number, bTop: number, bBottom: number) => aTop <= bBottom && bTop <= aBottom;

  // Broadcast fan-out hubs (sorted deterministically left-to-right, top-to-bottom).
  const sources = [...bySource.entries()]
    .filter(([, list]) => list.length >= bus.fanOut)
    .sort(([aKey, aList], [bKey, bList]) => {
      const a = aList[0]!.source, b = bList[0]!.source;
      return (a.x + a.width) - (b.x + b.width) || a.y - b.y || aKey.localeCompare(bKey);
    });

  for (const [from, list] of sources) {
    const source = list[0]!.source;
    const startX = source.x + source.width;
    const startY = source.y + source.height / 2;
    const targetKeys = new Set(list.map(item => item.to));
    const ys = [startY, ...list.map(item => item.target.y + item.target.height / 2)];
    const top = Math.min(...ys), bottom = Math.max(...ys);

    let x = startX + bus.minStub + 4;
    for (let step = 0; step < 24; step++) {
      let moved = false;
      // Clear any same-column obstacle overlapping the vertical span.
      for (const [key, rect] of allEntries) {
        if (key === from || targetKeys.has(key) || unitOf.get(key) === unitOf.get(from)) continue;
        if (!overlapsSpan(top, bottom, rect.y - bus.margin, rect.y + rect.height + bus.margin)) continue;
        if (rect.x <= startX + bus.minStub && rect.x + rect.width + bus.margin > x) {
          x = rect.x + rect.width + bus.margin;
          moved = true;
        }
      }
      // Offset from any already-allocated trunk sharing this vertical corridor.
      for (const other of allocated) {
        if (overlapsSpan(top, bottom, other.top, other.bottom) && Math.abs(x - other.x) < bus.laneGap) {
          x = other.x + bus.laneGap;
          moved = true;
        }
      }
      if (!moved) break;
    }

    const trunkX = Math.round(x * 10) / 10;
    let valid = 0;
    for (const item of list) {
      const endX = item.target.x - arrow.length;
      const endY = item.target.y + item.target.height / 2;
      if (trunkX >= startX + bus.minStub && trunkX <= endX - bus.minStub
        && verticalClear(trunkX, startY, endY, obstaclesFor(item.from, item.to))) {
        valid++;
      }
    }
    if (valid >= 2) {
      broadcast.set(from, trunkX);
      allocated.push({ x: trunkX, top, bottom });
    }
  }

  // Aggregator fan-in hubs (sorted deterministically right-to-left, top-to-bottom).
  const targets = [...byTarget.entries()]
    .filter(([, list]) => list.length >= bus.fanIn)
    .sort(([aKey, aList], [bKey, bList]) => {
      const a = aList[0]!.target, b = bList[0]!.target;
      return b.x - a.x || a.y - b.y || aKey.localeCompare(bKey);
    });

  for (const [to, list] of targets) {
    const target = list[0]!.target;
    const endX = target.x - arrow.length;
    const endY = target.y + target.height / 2;
    const sourceKeys = new Set(list.map(item => item.from));
    const ys = [endY, ...list.map(item => item.source.y + item.source.height / 2)];
    const top = Math.min(...ys), bottom = Math.max(...ys);

    let x = endX - bus.minStub - 4;
    for (let step = 0; step < 24; step++) {
      let moved = false;
      for (const [key, rect] of allEntries) {
        if (key === to || sourceKeys.has(key) || unitOf.get(key) === to) continue;
        if (!overlapsSpan(top, bottom, rect.y - bus.margin, rect.y + rect.height + bus.margin)) continue;
        if (rect.x + rect.width >= endX - bus.minStub && rect.x - bus.margin < x) {
          x = rect.x - bus.margin;
          moved = true;
        }
      }
      for (const other of allocated) {
        if (overlapsSpan(top, bottom, other.top, other.bottom) && Math.abs(x - other.x) < bus.laneGap) {
          x = other.x - bus.laneGap;
          moved = true;
        }
      }
      if (!moved) break;
    }

    const trunkX = Math.round(x * 10) / 10;
    let valid = 0;
    for (const item of list) {
      const startX = item.source.x + item.source.width;
      const startY = item.source.y + item.source.height / 2;
      if (trunkX >= startX + bus.minStub && trunkX <= endX - bus.minStub
        && verticalClear(trunkX, startY, endY, obstaclesFor(item.from, item.to))) {
        valid++;
      }
    }
    if (valid >= 2) {
      aggregator.set(to, trunkX);
      allocated.push({ x: trunkX, top, bottom });
    }
  }

  return { broadcast, aggregator };
}

/**
 * Routes a forward read wire orthogonally via vertical trunk `trunkX` as one
 * whole port-to-port cornered `Route`, stopping cleanly at the arrowhead base.
 * Returns undefined so the caller can fall back to `wireRoute()` whenever the
 * span is too narrow, the wire runs backward, or the vertical trunk segment
 * would intersect an unrelated obstacle node.
 */
export function busWireRoute(from: Rect, to: Rect, trunkX: number, nodes: readonly Rect[] = []): Route | undefined {
  const start = { x: from.x + from.width, y: from.y + from.height / 2 };
  const end = { x: to.x - arrow.length, y: to.y + to.height / 2 };
  if (end.x - start.x < 2 * bus.minStub) return undefined;
  if (trunkX < start.x + bus.minStub || trunkX > end.x - bus.minStub) return undefined;
  if (!verticalClear(trunkX, start.y, end.y, nodes)) return undefined;
  const points = Math.abs(start.y - end.y) < 0.5
    ? [start, end]
    : [start, { x: trunkX, y: start.y }, { x: trunkX, y: end.y }, end];
  return { ...cornered(points, bus.radius), crosses: hitCount(sample(points), nodes) > 0 };
}

/**
 * One plain curve from port to port, which loops back when the target is left
 * of the source; the elbow of a docked result as ever. It goes around nothing,
 * so it changes only as smoothly as its ends move: the wire of every node
 * during a glide. A forward wire with nothing in its way is the same curve in
 * `wireRoute`.
 */
export function looseRoute(from: Rect, to: Rect, produce = false): Route {
  if (produce && stacked(from, to)) return wireRoute(from, to, produce);
  const start = { x: from.x + from.width, y: from.y + from.height / 2 }, end = { x: to.x - arrow.length, y: to.y + to.height / 2 };
  const bend = Math.max(24, Math.min(160, Math.abs(end.x - start.x) / 2));
  return curved({ start, segments: [[{ x: start.x + bend, y: start.y }, { x: end.x - bend, y: end.y }, end]] });
}

/** A held node's wire turns round only when it runs at least this far backward: see `heldRoute`. */
export const heldTurn = 48;

/**
 * The wire of a node while it is dragged. It goes around no node but its own
 * two, so nothing else the pointer passes changes its shape: the plain curve
 * when it runs forward. Backward, one curve would lie across both names, so
 * it turns round out of the source's port, runs back along the lane a
 * `detour` would take (between the two nodes, or above or below both), and
 * turns round again into the target's port: two half turns and a straight,
 * with no corner in it. `wireRoute` draws it again, around the others, when
 * the node is let go.
 */
export function heldRoute(from: Rect, to: Rect, produce = false): Route {
  const start = { x: from.x + from.width, y: from.y + from.height / 2 }, end = { x: to.x - arrow.length, y: to.y + to.height / 2 };
  // Closer than a turn is wide, the two nodes lie over each other: two half turns there would knot, and one short curve passes behind the held node.
  if (start.x - end.x < heldTurn || (produce && stacked(from, to))) return looseRoute(from, to, produce);
  const lane = detour(start, end, from, to)[2]!.y;
  // A control point two thirds of the turn's width out makes the turn very nearly half a circle.
  const out = start.x + Math.abs(lane - start.y) * 2 / 3, into = end.x - Math.abs(lane - end.y) * 2 / 3;
  const along = (share: number) => ({ x: start.x + (end.x - start.x) * share, y: lane });
  return curved({ start, segments: [
    [{ x: out, y: start.y }, { x: out, y: lane }, along(0)],
    [along(1 / 3), along(2 / 3), along(1)],
    [{ x: into, y: lane }, { x: into, y: end.y }, end],
  ] });
}

/** The SVG path of `wireRoute`. */
export function wirePath(from: Rect, to: Rect, produce = false, obstacles: readonly Rect[] = []): string {
  return wireRoute(from, to, produce, obstacles).d;
}

/**
 * The corners of a produce wire from `rule` into a `result` whose in port lies
 * left of the rule's out port but which is not docked (see `stacked`): out of
 * the rule's bottom edge at the elbow trunk (its top edge for a result above),
 * along a lane between the two nodes (below or above both when the result sits
 * beside the rule, on its left), to a stub left of the in port, and right into
 * it. Neither node is crossed. Undefined when the result overlaps the rule's
 * height without lying wholly left of it, for `detour` to route.
 */
export function branchPoints(rule: Rect, result: Rect, end: Point): Point[] | undefined {
  const { stub, clearance } = detourSpacing;
  const bottom = rule.y + rule.height;
  let lane: number;
  if (result.y >= bottom) lane = (bottom + result.y) / 2;
  else if (result.y + result.height <= rule.y) lane = (result.y + result.height + rule.y) / 2;
  else if (result.x + result.width <= rule.x) {
    const above = Math.min(rule.y, result.y) - clearance, below = Math.max(bottom, result.y + result.height) + clearance;
    const travel = (y: number) => Math.abs(rule.y + rule.height / 2 - y) + Math.abs(end.y - y);
    lane = travel(above) < travel(below) ? above : below;
  } else return undefined;
  const x = rule.x + elbow.trunk;
  // Like the elbow, the wire starts a unit inside the card, which paints over it.
  const y = lane > bottom ? bottom - 1 : rule.y + 1;
  const into = end.x - stub;
  return [{ x, y }, { x, y: lane }, { x: into, y: lane }, { x: into, y: end.y }, end];
}

/** A run of cubic Béziers: a start point, then each segment's two controls and its end. */
type Curve = { start: Point; segments: [Point, Point, Point][] };

function curvePath(curve: Curve): string {
  let d = `M${r(curve.start.x)},${r(curve.start.y)}`;
  for (const [a, b, end] of curve.segments) d += ` C${r(a.x)},${r(a.y)} ${r(b.x)},${r(b.y)} ${r(end.x)},${r(end.y)}`;
  return d;
}

/** One horizontal S-curve from `start` to `end`, leaving and arriving level. */
function sCurve(start: Point, end: Point): [Point, Point, Point] {
  const bend = Math.max(24, Math.min(160, (end.x - start.x) / 2));
  return [{ x: start.x + bend, y: start.y }, { x: end.x - bend, y: end.y }, end];
}

/** Points along a curve at most about `step` units apart, for testing it against obstacles and measuring it. */
function trace(curve: Curve, step = 4): Point[] {
  const points = [curve.start];
  let from = curve.start;
  for (const [a, b, end] of curve.segments) {
    // The control polygon is never shorter than the curve, so this keeps the samples close enough.
    const reach = Math.hypot(a.x - from.x, a.y - from.y) + Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(end.x - b.x, end.y - b.y);
    const count = Math.max(8, Math.ceil(reach / step));
    for (let index = 1; index <= count; index++) {
      const t = index / count, u = 1 - t;
      points.push({
        x: u * u * u * from.x + 3 * u * u * t * a.x + 3 * u * t * t * b.x + t * t * t * end.x,
        y: u * u * u * from.y + 3 * u * u * t * a.y + 3 * u * t * t * b.y + t * t * t * end.y,
      });
    }
    from = end;
  }
  return points;
}

/** How many of `obstacles` the points pass through, or come within `margin` of. */
function hitCount(points: readonly Point[], obstacles: readonly Rect[], margin = 0): number {
  return obstacles.filter(rect => points.some(p =>
    p.x > rect.x - margin && p.x < rect.x + rect.width + margin && p.y > rect.y - margin && p.y < rect.y + rect.height + margin)).length;
}

const lengthOf = (points: readonly Point[]) => points.reduce((sum, p, index) => index ? sum + Math.hypot(p.x - points[index - 1]!.x, p.y - points[index - 1]!.y) : 0, 0);

/**
 * How a forward wire avoids the nodes in its way. `lane` is how far its lane
 * runs from them, `margin` the room a detour must keep from every node it does
 * not connect (and from every elbow trunk), `run` the stretch it takes to
 * change height, and `stretch` how much longer than the plain curve it may be.
 */
export const avoidSpacing = { lane: 16, margin: 12, run: 40, stretch: 1.35 };

/**
 * A forward wire from `start` to `end`. Usually the plain S-curve. When that
 * passes through one of `obstacles` (nodes it does not connect, and the elbow
 * trunks of other rules), the wire may bend above or below them instead: a
 * curve up or down to a level lane clear of them, the lane past them, and a
 * curve back into the port. A detour is taken only when it is clean: at least
 * `avoidSpacing.margin` from every obstacle along its whole length, so it
 * never runs along a card's edge or another rule's trunk, and no more than
 * `avoidSpacing.stretch` times as long as the plain curve. Of the clean ones
 * the one that travels least far up or down wins. Otherwise the plain curve
 * stays and runs under the nodes.
 */
export function forwardCurve(start: Point, end: Point, obstacles: readonly Rect[]): Curve {
  const plain: Curve = { start, segments: [sCurve(start, end)] };
  const plainPoints = trace(plain);
  const blocking = obstacles.filter(rect => hitCount(plainPoints, [rect]) > 0);
  if (!blocking.length) return plain;
  const { lane: clearance, margin, run, stretch } = avoidSpacing;
  const left = Math.max(start.x + run / 2, Math.min(...blocking.map(rect => rect.x)) - clearance);
  const right = Math.min(end.x - run / 2, Math.max(...blocking.map(rect => rect.x + rect.width)) + clearance);
  if (right <= left) return plain;
  // Moves a lane past every node on its stretch, away from the wire's ends, until it is clear.
  const settle = (lane: number, up: boolean) => {
    for (let round = 0; round < obstacles.length; round++) {
      const inWay = obstacles.filter(rect => rect.x < right && rect.x + rect.width > left && rect.y - clearance < lane && rect.y + rect.height + clearance > lane);
      if (!inWay.length) return lane;
      lane = up ? Math.min(...inWay.map(rect => rect.y)) - clearance : Math.max(...inWay.map(rect => rect.y + rect.height)) + clearance;
    }
    return lane;
  };
  const above = settle(Math.min(...blocking.map(rect => rect.y)) - clearance, true);
  const below = settle(Math.max(...blocking.map(rect => rect.y + rect.height)) + clearance, false);
  const around = (lane: number): Curve => {
    const into = { x: Math.max(start.x + run / 2, left - run), y: lane }, out = { x: Math.min(end.x - run / 2, right + run), y: lane };
    return { start, segments: [sCurve(start, into), [{ x: into.x + (out.x - into.x) / 3, y: lane }, { x: out.x - (out.x - into.x) / 3, y: lane }, out], sCurve(out, end)] };
  };
  const longest = lengthOf(plainPoints) * stretch;
  const travel = (lane: number) => Math.abs(start.y - lane) + Math.abs(end.y - lane);
  const clean = [above, below]
    .map(lane => ({ lane, curve: around(lane) }))
    .filter(({ curve }) => {
      const points = trace(curve);
      return lengthOf(points) <= longest && !hitCount(points, obstacles, margin);
    })
    .sort((a, b) => travel(a.lane) - travel(b.lane));
  return clean[0]?.curve ?? plain;
}

/**
 * The elbow trunks of the rules with results docked under or over them, by
 * rule key: a thin rect where the trunk runs, from the rule's edge to the
 * middle of its farthest docked result. A detoured wire keeps clear of them.
 */
export function trunks(graph: Graph, rects: ReadonlyMap<string, Rect>): Map<string, Rect> {
  const found = new Map<string, Rect>();
  for (const id of graph.rules.keys()) {
    const rule = rects.get(ruleKey(id));
    const docked = dockedResults(graph, id, rects).map(key => rects.get(key)!);
    if (!rule || !docked.length) continue;
    const middles = docked.map(rect => rect.y + rect.height / 2);
    const top = Math.min(rule.y + rule.height, ...middles), bottom = Math.max(rule.y, ...middles);
    found.set(ruleKey(id), { x: rule.x + elbow.trunk - 1, y: top, width: 2, height: bottom - top });
  }
  return found;
}

/** The elbow of a stacked result: its trunk this far right of the rule's left edge, and its corner radius. */
export const elbow = { trunk: 6, radius: 2 };

/** The corners of an elbow from `rule` to `end`: down (or up) the trunk from inside the rule's edge, then right into the port. */
export function elbowPoints(rule: Rect, end: Point): Point[] {
  const x = rule.x + elbow.trunk;
  // The wire starts a unit inside the card, which paints over it, so no gap shows at the edge.
  const y = end.y > rule.y + rule.height ? rule.y + rule.height - 1 : rule.y + 1;
  return [{ x, y }, { x, y: end.y }, end];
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

/** How much longer than the plain backward detour a route around the nodes in its way may be. */
export const detourStretch = 1.6;

/**
 * A backward wire that keeps off the nodes it does not connect. The plain
 * `detour` when it is clear of `nodes`. Otherwise it tries lanes above and
 * below the nodes in the way, starting from the plain lane and from above and
 * below both ends; for each, the leg out of the source moves right, and the
 * leg into the target left, past the nodes they would cross, and the lane
 * moves again past the nodes on its longer stretch. Like `detour`, the route
 * between its two stubs never crosses the nodes it joins. The shortest route that
 * stays `avoidSpacing.margin` clear of every node and is at most
 * `detourStretch` times as long as the plain detour wins. Failing that, the
 * plain detour, which then runs under a node.
 */
export function detourAround(start: Point, end: Point, from: Rect, to: Rect, nodes: readonly Rect[]): Point[] {
  const plain = detour(start, end, from, to);
  if (!nodes.length || !hitCount(sample(plain), nodes)) return plain;
  const { stub, clearance } = detourSpacing;
  const span = (a: number, b: number, rect: Rect, low: number, high: number) =>
    rect.y - clearance < Math.max(a, b) && rect.y + rect.height + clearance > Math.min(a, b) && rect.x - clearance < high && rect.x + rect.width + clearance > low;
  const ends = [...nodes, from, to];
  const around = (first: number, up: boolean): Point[] => {
    let lane = first, out = start.x + stub, into = end.x - stub;
    for (let round = 0; round < 4; round++) {
      // The lane, past every node on its stretch (the two it joins too), away from where it started.
      for (let step = 0; step <= ends.length; step++) {
        const inWay = ends.filter(rect => rect.x < out && rect.x + rect.width > into && rect.y - clearance < lane && rect.y + rect.height + clearance > lane);
        if (!inWay.length) break;
        lane = up ? Math.min(...inWay.map(rect => rect.y)) - clearance : Math.max(...inWay.map(rect => rect.y + rect.height)) + clearance;
      }
      // The legs, right of the nodes the out leg crosses and left of those the in leg crosses.
      const outWay = nodes.filter(rect => span(start.y, lane, rect, out, out));
      const inWay = nodes.filter(rect => span(lane, end.y, rect, into, into));
      if (!outWay.length && !inWay.length) break;
      if (outWay.length) out = Math.max(...outWay.map(rect => rect.x + rect.width)) + clearance;
      if (inWay.length) into = Math.min(...inWay.map(rect => rect.x)) - clearance;
    }
    return [start, { x: out, y: start.y }, { x: out, y: lane }, { x: into, y: lane }, { x: into, y: end.y }, end];
  };
  const plainLane = plain[2]!.y;
  const top = Math.min(from.y, to.y) - clearance, bottom = Math.max(from.y + from.height, to.y + to.height) + clearance;
  const routes = [around(plainLane, true), around(plainLane, false), around(top, true), around(bottom, false)];
  const longest = lengthOf(sample(plain)) * detourStretch;
  const clean = routes
    .map(points => ({ points, samples: sample(points) }))
    .filter(({ points, samples }) => lengthOf(samples) <= longest && !hitCount(samples, nodes, avoidSpacing.margin)
      && !hitCount(sample(points.slice(1, -1)), [from, to]))
    .sort((a, b) => lengthOf(a.samples) - lengthOf(b.samples));
  return clean[0]?.points ?? plain;
}

/** Points along a polyline at most about `step` units apart, for testing it against nodes. */
function sample(points: readonly Point[], step = 4): Point[] {
  const out = [points[0]!];
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!, b = points[index]!;
    const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let part = 1; part <= count; part++) out.push({ x: a.x + (b.x - a.x) * part / count, y: a.y + (b.y - a.y) * part / count });
  }
  return out;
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

/** The midpoint along a wire's drawn `shape` (halfway by arc length), optionally displaced by endpoint drifts `from` and `to`. */
export function routeMidpoint(shape: Shape, from: Point = { x: 0, y: 0 }, to: Point = { x: 0, y: 0 }): Point {
  const raw = 'curve' in shape ? [shape.curve.start, ...shape.curve.segments.flat()] : shape.corners;
  const last = raw.length - 1;
  const moved = raw.map((point, index) => {
    const share = last < 3 ? index / Math.max(1, last) : Math.min(1, Math.max(0, (index - 1) / (last - 2)));
    return { x: point.x + from.x + (to.x - from.x) * share, y: point.y + from.y + (to.y - from.y) * share };
  });
  let pts: Point[];
  if ('curve' in shape) {
    const segments: [Point, Point, Point][] = [];
    for (let index = 1; index < moved.length; index += 3) segments.push([moved[index]!, moved[index + 1]!, moved[index + 2]!]);
    pts = trace({ start: moved[0]!, segments }, 8);
  } else {
    pts = moved;
  }
  const total = lengthOf(pts);
  if (total <= 0) return pts[0] ?? { x: 0, y: 0 };
  const half = total / 2;
  let walked = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (walked + seg >= half) {
      const t = seg > 0 ? (half - walked) / seg : 0;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    walked += seg;
  }
  return pts[pts.length - 1]!;
}

/** The arrowhead: its length along the wire and its half-width. */
export const arrow = { length: 6, half: 3.5 };

/** The arrowhead of a wire into `to`, its tip on the target's left edge. */
export function arrowPath(to: Rect): string {
  const tip = { x: to.x, y: to.y + to.height / 2 };
  return `M${r(tip.x - arrow.length)},${r(tip.y - arrow.half)} L${r(tip.x)},${r(tip.y)} L${r(tip.x - arrow.length)},${r(tip.y + arrow.half)} Z`;
}
