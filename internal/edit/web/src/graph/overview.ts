// How nodes look below the detail floor, where their text stops shrinking.
// A node keeps its detail anatomy: a rule stays a card and a fact a pill. Only
// the text holds a constant size on screen (rule names 11 px, fact names
// 10 px), and a node grows, in canvas units, just enough to hold it. Rules
// always show their name; a fact shows its name inside its own pill where the
// grown pill fits, as a map declutters its labels, and is a plain filled pill
// otherwise. Pure, so overview.test.ts runs it under Node. index.ts decides
// the looks when the view settles, and graph.css draws the same boxes from
// --zoom and the per-node custom properties index.ts sets, so a zoom gesture
// stays smooth between two decisions. Change the numbers here and the
// formulas in graph.css together.
import { metrics, overlaps, type Rect, type Size } from './layout';

/**
 * Sizes on screen, in pixels, below the detail floor. `rule` and `fact` are
 * the name sizes, `pad` the least padding around a grown node's text on every
 * side (`tight` where a card has no room for that), `ruleLine` the line height of a rule name, `pill` a named pill's
 * height, `icon` the smallest a kind icon or the rule's icon tile is drawn
 * before it drops out, `gap` the room kept between two nodes when one grows,
 * and `wire` the room kept for a forward wire between a node and the next one
 * along it, so growing never turns it into a backward wire.
 */
export const overviewSizes = { rule: 11, fact: 10, pad: 6, tight: 3, ruleLine: 13, pill: 14, icon: 10, gap: 1.5, wire: 10 };

/** What a zoom draws: whether the rule's 20-unit icon tile and a fact's 14-unit kind icon are still at least `overviewSizes.icon` px on screen. */
export function partsAt(k: number): { tile: boolean; icon: boolean } {
  return { tile: 20 * k >= overviewSizes.icon - 1e-6, icon: 14 * k >= overviewSizes.icon - 1e-6 };
}

/** A rule name's canvas font size over 12: it scales with the zoom until it would be under 11 px on screen. */
export const ruleTextScale = (k: number) => Math.max(1, overviewSizes.rule / (12 * k));

/** A fact name's canvas font size over 12: it scales with the zoom until it would be under 10 px on screen. */
export const factTextScale = (k: number) => Math.max(1, overviewSizes.fact / (12 * k));

/**
 * A rule card's size at zoom `k`: at least its detail `size`, grown to hold
 * its name in `lines` lines (`text` is the widest line at 12 px, in canvas
 * units) with `overviewSizes.pad` of padding on screen on every side and
 * borders 1 px on screen. graph.css draws the same.
 */
export function ruleSize(size: Size, text: number, lines: 1 | 2, k: number, tile = partsAt(k).tile, pad: number = overviewSizes.pad): Size {
  const { ruleLine } = overviewSizes;
  const border = 1 / k;
  const lead = Math.max(8, pad / k) + (tile ? 28 : 0);
  const trail = Math.max(12, pad / k);
  const width = 2 * border + lead + text * ruleTextScale(k) + trail + metrics.slack;
  const height = (2 + 2 * pad) / k + lines * Math.max(16, ruleLine / k);
  return { width: Math.max(size.width, width), height: Math.max(size.height, height) };
}

/** A named fact pill's size at zoom `k`: at least its detail `size`, grown to hold its name (`text`, at 12 px in canvas units). */
export function factSize(size: Size, text: number, k: number, icon = partsAt(k).icon): Size {
  const { pad, pill } = overviewSizes;
  const border = 1 / k;
  const lead = Math.max(8, pad / k) + (icon ? 20 : 0);
  const trail = Math.max(12, pad / k);
  const width = 2 * border + lead + text * factTextScale(k) + trail + metrics.slack;
  return { width: Math.max(size.width, width), height: Math.max(size.height, pill / k) };
}

/** Which way a named pill grows: `left` keeps its out port (right edge) where it is, `right` keeps its in port. */
export type Side = 'left' | 'right';

/**
 * How far a grown rule card reaches up, as a share of its growth: 1 grows it
 * upwards only (its bottom edge, and the results docked under it, stay), 0
 * downwards only (the docked results are drawn lower), and the steps between
 * both ways.
 */
export type Lift = 0 | 0.25 | 0.5 | 0.75 | 1;

/** The lifts a card tries, upwards first: growing up leaves the results docked under it in place. */
const lifts: readonly Lift[] = [1, 0.75, 0.5, 0.25, 0];

/** A rule's look: its name on one line or two, how far up its card grows, and whether its padding is `tight`. */
export type RuleLook = { lines: 1 | 2; lift: Lift; tight?: boolean };

/** Where a fact is docked: under its rule's card, over it, or not at all. A docked pill grows away from the card. */
export type Dock = 'under' | 'over' | undefined;

/**
 * A fact's look: the side it grows to when named, whether it is named at rest,
 * how far it is drawn below (or above, negative) its place because the card
 * of the rule it is docked under grew (canvas units at the zoom decided), and
 * where it is docked.
 */
export type FactLook = { side: Side; rest: boolean; push: number; dock?: Dock };

/**
 * What a node is wired to in the flow: `before` are the nodes whose forward
 * wires arrive at its left edge, `after` those its forward wires go to. A node
 * grows only while it stays right of the first and left of the second.
 */
export type Wiring = { before?: readonly string[]; after?: readonly string[] };

/** A rule as declutter sees it. `text` is the name's width at 12 px, on one line and on two (absent without a hump); `docked` the results stacked under or over it. */
export type OverviewRule = Wiring & { key: string; rect: Rect; text: { one: number; two?: number }; docked: readonly string[] };

/**
 * A fact as declutter sees it. `priority` orders the facts (lower first:
 * inputs, requested outputs, facts away from their producer, docked results);
 * `side` is the side it grows to by preference.
 */
export type OverviewFact = Wiring & { key: string; rect: Rect; text: number; priority: number; side: Side; dock?: Dock };

export type Overview = { k: number; rules: Map<string, RuleLook>; facts: Map<string, FactLook>; boxes: Map<string, Rect> };

/** A grown card's box: from its place, reaching up by `lift` of its growth. */
export function ruleBox(rect: Rect, size: Size, lift: Lift): Rect {
  return { x: rect.x, y: rect.y - (size.height - rect.height) * lift, width: size.width, height: size.height };
}

/**
 * A pill's box: `push` lower than its place, ending at its right edge when it
 * grows `left`, and growing down from its top edge when docked under a card,
 * up from its bottom edge when docked over one, else both ways from its middle.
 */
export function factBox(rect: Rect, size: Size, side: Side, push = 0, dock?: Dock): Rect {
  const x = side === 'left' ? rect.x + rect.width - size.width : rect.x;
  const share = dock === 'under' ? 0 : dock === 'over' ? 1 : 0.5;
  return { x, y: rect.y + push + (rect.height - size.height) * share, width: size.width, height: size.height };
}

/** How far a docked result moves when its rule's card grows by `growth`: down for one under the card, up for one over it. */
export function pushOf(rule: Rect, result: Rect, growth: number, lift: Lift): number {
  return result.y >= rule.y + rule.height ? growth * (1 - lift) : -growth * lift;
}

function overlapArea(a: Rect, b: Rect, margin: number): number {
  const width = Math.min(a.x + a.width, b.x + b.width) + margin - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) + margin - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

const inside = (box: Rect, view: Rect) =>
  box.x >= view.x && box.y >= view.y && box.x + box.width <= view.x + view.width && box.y + box.height <= view.y + view.height;

/**
 * The looks of every node at zoom `k`, and the box each one draws at rest.
 *
 * Rules go first, left to right, because every rule shows its name: each
 * takes one line when its card fits there, else two lines broken at a hump,
 * growing upwards, both ways, or downwards (moving its docked results down
 * with it), whichever first touches no other node; when none does, the one
 * that covers least. Then facts in order of priority, then left to right:
 * each is named at rest when its grown pill, on its own side or else the
 * other, lies inside `view` (the part of the canvas on screen), touches no
 * box in `blocked` (the floating controls), and touches no other node as it is
 * drawn by then, nor past the nodes it is wired to (`Wiring`); a docked
 * result grows only to the right. `overviewSizes.gap` pixels are kept between nodes. A fact
 * left unnamed keeps its detail size and grows, when named on demand, to the
 * side where it covers least.
 */
export function declutter(rules: readonly OverviewRule[], facts: readonly OverviewFact[], k: number,
  options: { blocked?: readonly Rect[]; view?: Rect } = {}): Overview {
  const margin = overviewSizes.gap / k;
  const boxes = new Map<string, Rect>();
  for (const node of [...rules, ...facts]) boxes.set(node.key, node.rect);
  const ruleLooks = new Map<string, RuleLook>();
  const factLooks = new Map<string, FactLook>();
  const pushes = new Map<string, number>();
  const cover = (box: Rect, skip: ReadonlySet<string>) => {
    let area = 0;
    for (const [key, other] of boxes) if (!skip.has(key)) area += overlapArea(box, other, margin);
    return area;
  };
  // How far a box runs past the room its wiring leaves it, counted as covered area so it is avoided like an overlap.
  const room = overviewSizes.wire / k;
  const crowds = (box: Rect, node: Wiring) => {
    let past = 0;
    for (const key of node.before ?? []) { const other = boxes.get(key); if (other) past += Math.max(0, other.x + other.width + room - box.x); }
    for (const key of node.after ?? []) { const other = boxes.get(key); if (other) past += Math.max(0, box.x + box.width + room - other.x); }
    return past * box.height;
  };

  const base = new Map(boxes);
  const decide = (rule: OverviewRule) => {
    const own = new Set([rule.key, ...rule.docked]);
    // Decided again, a rule starts from its place, and its docked results from theirs.
    for (const key of own) if (base.has(key)) boxes.set(key, base.get(key)!);
    const options: { look: RuleLook; card: Rect; moved: [string, number][]; area: number }[] = [];
    const lines: (1 | 2)[] = rule.text.two === undefined ? [1] : [1, 2];
    // The tight padding is the last resort, tried only when no look with the usual padding fits.
    for (const tight of [false, true]) for (const count of lines) {
      if (tight && options.some(option => !option.area)) break;
      const size = ruleSize(rule.rect, count === 1 ? rule.text.one : rule.text.two!, count, k, undefined, tight ? overviewSizes.tight : overviewSizes.pad);
      const growth = size.height - rule.rect.height;
      for (const lift of lifts) {
        const card = ruleBox(rule.rect, size, lift);
        const moved = rule.docked.flatMap(key => {
          const rect = base.get(key);
          return rect ? [[key, pushOf(rule.rect, rect, growth, lift)] as [string, number]] : [];
        });
        let area = cover(card, own) + crowds(card, rule);
        for (const [key, push] of moved) area += cover({ ...base.get(key)!, y: base.get(key)!.y + push }, own);
        options.push({ look: { lines: count, lift, ...(tight ? { tight } : {}) }, card, moved, area });
        if (!growth) break;
      }
    }
    const chosen = options.find(option => !option.area) ?? options.reduce((best, option) => option.area < best.area ? option : best);
    ruleLooks.set(rule.key, chosen.look);
    boxes.set(rule.key, chosen.card);
    for (const [key, push] of chosen.moved) {
      pushes.set(key, push);
      boxes.set(key, { ...base.get(key)!, y: base.get(key)!.y + push });
    }
    return chosen.area;
  };
  // Left to right first; then each rule that still covers something is decided again against the boxes the
  // others drew, with the rules around it, a few rounds, so an early rule does not box in a later one.
  const ordered = [...rules].sort((a, b) => a.rect.x - b.rect.x || a.rect.y - b.rect.y);
  let crowded = ordered.filter(rule => decide(rule) > 0);
  for (let round = 0; round < 3 && crowded.length; round++) {
    for (const rule of crowded) {
      const card = boxes.get(rule.key)!;
      for (const other of ordered) if (other !== rule && overlaps(card, boxes.get(other.key)!, margin)) decide(other);
      decide(rule);
    }
    crowded = ordered.filter(rule => decide(rule) > 0);
  }

  const order = [...facts].sort((a, b) => a.priority - b.priority || a.rect.x - b.rect.x || a.rect.y - b.rect.y);
  for (const fact of order) {
    const push = pushes.get(fact.key) ?? 0;
    const size = factSize(fact.rect, fact.text, k);
    const skip = new Set([fact.key]);
    // A docked result grows only to the right: its in port is where the elbow off its rule's trunk arrives.
    const sides: Side[] = fact.dock ? ['right'] : fact.side === 'left' ? ['left', 'right'] : ['right', 'left'];
    const tried = sides.map(side => {
      const box = factBox(fact.rect, size, side, push, fact.dock);
      const fits = (!options.view || inside(box, options.view)) && !(options.blocked ?? []).some(rect => overlaps(box, rect, margin));
      return { side, box, area: cover(box, skip) + crowds(box, fact), fits };
    });
    const named = tried.find(option => option.fits && !option.area);
    if (named) boxes.set(fact.key, named.box);
    const side = named?.side ?? tried.reduce((best, option) => option.area < best.area ? option : best).side;
    factLooks.set(fact.key, { side, rest: !!named, push, ...(fact.dock ? { dock: fact.dock } : {}) });
  }
  return { k, rules: ruleLooks, facts: factLooks, boxes };
}
