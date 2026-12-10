// How nodes look below the detail floor, where their text stops shrinking.
// A node keeps its detail anatomy: a rule stays a card and a fact a pill. Only
// the text holds a constant size on screen (rule names 11 px, fact names
// 10 px), and a node grows, in canvas units, just enough to hold it. Rules
// always show their name, shortened with an ellipsis only as the last resort;
// a fact shows its name inside its own pill where the grown pill fits, as a
// map declutters its labels, else as much of it as fits with an ellipsis, and
// stays a quiet compact pill when even that does not fit. While the rules grow,
// inputs and requested outputs hold the room their shortest name needs.
// Pure, so overview.test.ts runs it under Node. index.ts decides
// the looks when the view settles, and graph.css draws the same boxes from
// --zoom and the per-node custom properties index.ts sets, so a zoom gesture
// stays smooth between two decisions. Change the numbers here and the
// formulas in graph.css together.
import { boundsOf, metrics, overlaps, type Rect, type Size } from './layout';

/**
 * Sizes on screen, in pixels, below the detail floor. `rule` and `fact` are
 * the name sizes, `pad` the least padding around a grown node's text on every
 * side (`tight` where a card has no room for that), `ruleLine` the line height of a rule name, `pill` a named pill's
 * height, `icon` the smallest a kind icon or the rule's icon tile is drawn
 * before it drops out, `control` the smallest the rule's 24-unit Edit button
 * is drawn (its count badge goes with it), `gap` the room kept between two
 * nodes when one grows, `wire` the room kept for a forward wire between a node
 * and the next one along it, so growing never turns it into a backward wire,
 * and `chars` the fewest characters a shortened name shows before its ellipsis.
 */
export const overviewSizes = { rule: 11, fact: 10, pad: 6, tight: 3, ruleLine: 13, pill: 14, icon: 10, control: 19, gap: 1.5, wire: 10, chars: 6 };

/**
 * What a zoom draws: whether the rule's 20-unit icon tile and a fact's 14-unit
 * kind icon are still at least `overviewSizes.icon` px on screen, and whether
 * the rule's Edit button and count badge (`controls`) are still at least
 * `overviewSizes.control` px, down to zoom 0.8.
 */
export function partsAt(k: number): { tile: boolean; icon: boolean; controls: boolean } {
  return { tile: 20 * k >= overviewSizes.icon - 1e-6, icon: 14 * k >= overviewSizes.icon - 1e-6, controls: 24 * k >= overviewSizes.control - 1e-6 };
}

/** A rule name's canvas font size over 12: it scales with the zoom until it would be under 11 px on screen. */
export const ruleTextScale = (k: number) => Math.max(1, overviewSizes.rule / (12 * k));

/** A fact name's canvas font size over 12: it scales with the zoom until it would be under 10 px on screen. */
export const factTextScale = (k: number) => Math.max(1, overviewSizes.fact / (12 * k));

/**
 * A rule card's size at zoom `k`: at least its detail `size`, grown to hold
 * its name in `lines` lines (`text` is the widest line at 12 px, in canvas
 * units) with `overviewSizes.pad` of padding on screen on every side and
 * borders 1 px on screen. A `compact` card (one carrying inline result chips)
 * keeps the chip strip's room, which its detail width counts inside
 * `metrics.rule.compactPadX` of padding and borders, now that the padding and
 * borders are the overview's. graph.css draws the same.
 */
export function ruleSize(size: Size, text: number, lines: 1 | 2, k: number, tile = partsAt(k).tile, pad: number = overviewSizes.pad, compact = false): Size {
  const { ruleLine } = overviewSizes;
  const border = 1 / k;
  const lead = Math.max(8, pad / k) + (tile ? 28 : 0);
  const trail = Math.max(12, pad / k);
  const width = 2 * border + lead + text * ruleTextScale(k) + trail + metrics.slack;
  const chips = compact ? size.width + 2 * border + Math.max(8, pad / k) + trail - metrics.rule.compactPadX : 0;
  const extraHeight = Math.max(0, size.height - metrics.rule.height);
  const height = (2 + 2 * pad) / k + lines * Math.max(16, ruleLine / k) + extraHeight;
  return { width: Math.max(size.width, width, chips), height: Math.max(size.height, height) };
}

/**
 * A named fact pill's size at zoom `k`: at least its detail `size`, grown to
 * hold its name (`text`, at 12 px in canvas units) and, while icons show, the
 * role mark of a fact with one (`role`).
 */
export function factSize(size: Size, text: number, k: number, role = false, icon = partsAt(k).icon): Size {
  const { pad, pill } = overviewSizes;
  const border = 1 / k;
  const lead = Math.max(5, pad / k) + (icon ? 20 : 0);
  const trail = icon && role ? 18 + Math.max(6, pad / k) : Math.max(12, pad / k);
  const width = 2 * border + lead + text * factTextScale(k) + trail + metrics.slack;
  return { width: Math.max(size.width, width), height: Math.max(size.height, pill / k) };
}

/** Which way a named pill grows: `left` keeps its out port (right edge) where it is, `right` keeps its in port. */
export type Side = 'left' | 'right';

/**
 * How far a grown rule card reaches up, as a share of its growth, from 0 to 1:
 * 1 grows it upwards only (its bottom edge, and the results docked under it,
 * stay), 0 downwards only (the docked results are drawn lower), and the shares
 * between both ways.
 */
export type Lift = number;

/**
 * The lifts a card tries, upwards first, since growing up leaves the results
 * docked under it in place: sixteenths, fine enough to use a gap above or
 * below a card that is only a little larger than half its growth.
 */
const lifts: readonly Lift[] = Array.from({ length: 17 }, (_, step) => 1 - step / 16);

/**
 * A rule's look: its name on one line or two, how far up its card grows, and
 * whether its padding is `tight`. `text`, the last resort, is the width at
 * 12 px of a name shortened to fit on one line, ending in an ellipsis.
 */
export type RuleLook = { lines: 1 | 2; lift: Lift; tight?: boolean; text?: number };

/** Where a fact is docked: under its rule's card, over it, or not at all. A docked pill grows away from the card. */
export type Dock = 'under' | 'over' | undefined;

/**
 * A fact's look: the side it grows to when named, whether it is named at rest,
 * how far it is drawn below (or above, negative) its place because the card
 * of the rule it is docked under grew (canvas units at the zoom decided), and
 * where it is docked. `text` is set when the name at rest is shortened: the
 * width at 12 px of the characters it shows and the ellipsis.
 */
export type FactLook = { side: Side; rest: boolean; push: number; dock?: Dock; text?: number };

/**
 * What a node is wired to in the flow: `before` are the nodes whose forward
 * wires arrive at its left edge, `after` those its forward wires go to. A node
 * grows only while it stays right of the first and left of the second.
 */
export type Wiring = { before?: readonly string[]; after?: readonly string[] };

/** A rule as declutter sees it. `text` is the name's width at 12 px, on one line and on two (absent without a hump); `docked` the results stacked under or over it; `compact` that it carries inline result chips. */
export type OverviewRule = Wiring & { key: string; rect: Rect; text: { one: number; two?: number }; docked: readonly string[]; compact?: boolean };

/**
 * A fact as declutter sees it. `priority` orders the facts (lower first:
 * inputs, requested outputs, facts away from their producer, docked results);
 * `side` is the side it grows to by preference. `chars` is the name's length:
 * names are set in a monospace font, so each character is `text / chars`
 * wide, the ellipsis too. `role` marks a pill that ends in a role mark.
 */
export type OverviewFact = Wiring & { key: string; rect: Rect; text: number; chars?: number; priority: number; side: Side; dock?: Dock; role?: boolean };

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

/**
 * The looks of every node at zoom `k`, and the box each one draws at rest.
 *
 * Rules go first, left to right, because every rule shows its name: each
 * takes one line when its card fits there, else two lines broken at a hump,
 * growing upwards, both ways, or downwards (moving its docked results down
 * with it), whichever first touches no other node; when none does, the one
 * that covers least. When no look touches nothing, the rule's name is
 * shortened to the most that fits on one line with the tight padding, ending
 * in an ellipsis. Then facts in order of priority, then left to right:
 * each is named at rest when its grown pill, on its own side or else the
 * other, touches no other node as it is drawn by then, nor past the nodes it
 * is wired to (`Wiring`); a docked result grows only to the right. The looks
 * do not depend on the view, so panning never changes them. Where the whole name fits on neither side,
 * the fact is named with as many characters as fit, at least
 * `overviewSizes.chars`, and an ellipsis. `overviewSizes.gap` pixels are kept
 * between nodes. A fact left unnamed keeps its detail size and grows, when
 * named on demand, to the side where it covers least.
 */
export function declutter(rules: readonly OverviewRule[], facts: readonly OverviewFact[], k: number): Overview {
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
  // Whether a box reaches past a node it is wired to, which would turn that wire backwards.
  const backwards = (box: Rect, node: Wiring) =>
    (node.before ?? []).some(key => { const other = boxes.get(key); return !!other && other.x + other.width > box.x; })
    || (node.after ?? []).some(key => { const other = boxes.get(key); return !!other && box.x + box.width > other.x; });

  // The smallest named pill of an input or a requested output that is not docked: its name shortened to
  // `overviewSizes.chars` characters, or whole when shorter, on its own side. While the rules are decided, these
  // facts hold that room, so a growing card leaves each of them room to be named.
  const reserved = new Map<string, Rect>();
  const released = new Set<string>();
  const places = new Map(facts.map(fact => [fact.key, fact.rect]));
  for (const fact of facts) {
    if (fact.priority > 1 || fact.dock) continue;
    const chars = fact.chars ?? 0;
    const text = chars > overviewSizes.chars + 1 ? (overviewSizes.chars + 1) * fact.text / chars : fact.text;
    reserved.set(fact.key, factBox(fact.rect, factSize(fact.rect, text, k, fact.role), fact.side));
  }
  for (const [key, box] of reserved) boxes.set(key, box);

  type Option = { look: RuleLook; card: Rect; moved: [string, number][]; overlap: number; crowd: number; backward: boolean };
  const base = new Map(boxes);
  // A rule's card for a look, the pushes it gives its docked results, and what that covers.
  const optionOf = (rule: OverviewRule, own: ReadonlySet<string>, look: RuleLook): Option => {
    const text = look.text ?? (look.lines === 1 ? rule.text.one : rule.text.two!);
    const size = ruleSize(rule.rect, text, look.lines, k, undefined, look.tight ? overviewSizes.tight : overviewSizes.pad, rule.compact);
    const growth = size.height - rule.rect.height;
    const card = ruleBox(rule.rect, size, look.lift);
    const moved = rule.docked.flatMap(key => {
      const rect = base.get(key);
      return rect ? [[key, pushOf(rule.rect, rect, growth, look.lift)] as [string, number]] : [];
    });
    let overlap = cover(card, own);
    for (const [key, push] of moved) overlap += cover({ ...base.get(key)!, y: base.get(key)!.y + push }, own);
    return { look, card, moved, overlap, crowd: crowds(card, rule), backward: backwards(card, rule) };
  };
  // The look of a rule whose name is shortened to fit on one line: for each lift, the widest name that covers
  // nothing, at least `overviewSizes.chars` characters of an average width; the widest of those, upwards first.
  const shortenedRule = (rule: OverviewRule, own: ReadonlySet<string>): Option | undefined => {
    const least = rule.text.one * Math.min(1, (overviewSizes.chars + 1) / Math.max(1, rule.key.length - 'rule:'.length));
    let best: Option | undefined;
    for (const lift of lifts) {
      const at = (text: number) => optionOf(rule, own, { lines: 1, lift, tight: true, text });
      const clear = (option: Option) => !option.overlap && !option.crowd;
      if (!clear(at(least))) continue;
      let low = least, high = rule.text.one;
      for (let step = 0; step < 12; step++) {
        const middle = (low + high) / 2;
        if (clear(at(middle))) low = middle; else high = middle;
      }
      if (!best || low > best.look.text! + 0.5) best = at(low);
    }
    return best;
  };
  // A rule's look, in this order: the first that touches nothing and keeps its wires' room; the whole name that
  // touches nothing and turns no wire backwards, crowding its wires least; the name shortened (see shortenedRule);
  // and when even that does not fit, the look that covers least. A rule that covers something even so takes the
  // room the facts near it hold (`reserved`), and those facts are decided like the others.
  const decide = (rule: OverviewRule) => {
    const own = new Set([rule.key, ...rule.docked]);
    // Decided again, a rule starts from its place, and its docked results from theirs.
    for (const key of own) if (base.has(key)) boxes.set(key, base.get(key)!);
    let chosen = pick(rule, own);
    if (chosen.overlap && [...reserved.keys()].some(key => !released.has(key))) {
      const held = [...reserved].filter(([key]) => !released.has(key));
      for (const [key] of held) boxes.set(key, places.get(key)!);
      const freed = pick(rule, own);
      if (freed.overlap < chosen.overlap) {
        chosen = freed;
        const drawn = [freed.card, ...freed.moved.map(([key, push]) => ({ ...base.get(key)!, y: base.get(key)!.y + push }))];
        for (const [key, box] of held) {
          if (drawn.some(other => overlaps(box, other, margin))) released.add(key);
          else boxes.set(key, box);
        }
      } else for (const [key, box] of held) boxes.set(key, box);
    }
    ruleLooks.set(rule.key, chosen.look);
    boxes.set(rule.key, chosen.card);
    for (const [key, push] of chosen.moved) {
      pushes.set(key, push);
      boxes.set(key, { ...base.get(key)!, y: base.get(key)!.y + push });
    }
    return chosen.overlap + chosen.crowd;
  };
  const pick = (rule: OverviewRule, own: ReadonlySet<string>): Option => {
    const options: Option[] = [];
    const lines: (1 | 2)[] = rule.text.two === undefined ? [1] : [1, 2];
    // The tight padding is tried only when no look with the usual padding fits.
    for (const tight of [false, true]) for (const count of lines) {
      if (tight && options.some(option => !option.overlap && !option.crowd)) break;
      for (const lift of lifts) {
        const option = optionOf(rule, own, { lines: count, lift, ...(tight ? { tight } : {}) });
        options.push(option);
        if (option.card.height === rule.rect.height) break;
      }
    }
    const kept = options.filter(option => !option.overlap && !option.backward);
    return options.find(option => !option.overlap && !option.crowd)
      ?? (kept.length ? kept.reduce((best, option) => option.crowd < best.crowd ? option : best) : undefined)
      ?? shortenedRule(rule, own)
      ?? options.reduce((best, option) => option.overlap + option.crowd < best.overlap + best.crowd ? option : best);
  };
  // The most a rule's looks can reach: its widest card, its tallest grown up, and its tallest grown down with its
  // docked results moved. Another rule drawn there may hold room this rule needs.
  const reachOf = (rule: OverviewRule): Rect => {
    const own = new Set([rule.key, ...rule.docked]);
    const tallest = rule.text.two === undefined ? 1 : 2;
    const looks: RuleLook[] = [{ lines: 1, lift: 1 }, { lines: tallest, lift: 1 }, { lines: tallest, lift: 0 }];
    return boundsOf(looks.flatMap(look => {
      const option = optionOf(rule, own, look);
      return [option.card, ...option.moved.map(([key, push]) => ({ ...base.get(key)!, y: base.get(key)!.y + push }))];
    }))!;
  };
  // Left to right first; then each rule that still covers something takes its pick first: the rules drawn within
  // its reach go back to their places, it is decided, and they are decided again around it. A few rounds, so an
  // early rule does not box in a later one.
  const ordered = [...rules].sort((a, b) => a.rect.x - b.rect.x || a.rect.y - b.rect.y);
  let crowded = ordered.filter(rule => decide(rule) > 0);
  for (let round = 0; round < 3 && crowded.length; round++) {
    for (const rule of crowded) {
      const reach = reachOf(rule);
      const around = ordered.filter(other => other !== rule
        && [other.key, ...other.docked].some(key => overlaps(boxes.get(key)!, reach, margin)));
      for (const other of around) for (const key of [other.key, ...other.docked]) if (base.has(key)) boxes.set(key, base.get(key)!);
      decide(rule);
      for (const other of around) decide(other);
    }
    crowded = ordered.filter(rule => decide(rule) > 0);
  }
  // The facts that held room are decided from their places.
  for (const key of reserved.keys()) boxes.set(key, places.get(key)!);

  // The widest shortened name of a fact that fits on one of `sides`: whole characters, at least `overviewSizes.chars`.
  const shortenedFact = (fact: OverviewFact, sides: readonly Side[], push: number, skip: ReadonlySet<string>) => {
    const chars = fact.chars ?? 0;
    const fewest = overviewSizes.chars;
    if (chars <= fewest + 1) return undefined;
    const char = fact.text / chars;
    for (let shown = chars - 2; shown >= fewest; shown--) {
      const text = (shown + 1) * char;
      const size = factSize(fact.rect, text, k, fact.role);
      for (const side of sides) {
        const box = factBox(fact.rect, size, side, push, fact.dock);
        if (!cover(box, skip) && !crowds(box, fact)) return { side, box, text };
      }
    }
    return undefined;
  };
  const order = [...facts].sort((a, b) => a.priority - b.priority || a.rect.x - b.rect.x || a.rect.y - b.rect.y);
  for (const fact of order) {
    const push = pushes.get(fact.key) ?? 0;
    const size = factSize(fact.rect, fact.text, k, fact.role);
    const skip = new Set([fact.key]);
    // A docked result grows only to the right: its in port is where the elbow off its rule's trunk arrives.
    const sides: Side[] = fact.dock ? ['right'] : fact.side === 'left' ? ['left', 'right'] : ['right', 'left'];
    const tried = sides.map(side => {
      const box = factBox(fact.rect, size, side, push, fact.dock);
      return { side, box, area: cover(box, skip) + crowds(box, fact) };
    });
    const named = tried.find(option => !option.area);
    // When the whole name fits nowhere, the most of it that fits, ending in an ellipsis, on the preferred side first.
    const short = named ? undefined : shortenedFact(fact, sides, push, skip);
    if (named) boxes.set(fact.key, named.box);
    else if (short) boxes.set(fact.key, short.box);
    const side = named?.side ?? short?.side ?? tried.reduce((best, option) => option.area < best.area ? option : best).side;
    factLooks.set(fact.key, { side, rest: !!(named || short), push, ...(fact.dock ? { dock: fact.dock } : {}), ...(short ? { text: short.text } : {}) });
  }
  return { k, rules: ruleLooks, facts: factLooks, boxes };
}
