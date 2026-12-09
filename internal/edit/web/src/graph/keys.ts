// Which node an arrow key moves to. Pure, so keys.test.ts checks it against
// rects without a DOM. index.ts passes the node rects by node key.
import { factKey, ruleKey, type Graph } from '../derive';
import type { Rect } from './layout';

export type Direction = 'up' | 'down' | 'left' | 'right';

const centre = (rect: Rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });

/** Nodes wired to `key` on its right (what it flows into) or its left (what flows into it). */
function wired(graph: Graph, key: string, side: 'left' | 'right'): string[] {
  const name = key.slice(key.indexOf(':') + 1);
  if (key.startsWith('rule:')) {
    const rule = graph.rules.get(name);
    return (side === 'right' ? rule?.produces : rule?.reads)?.map(fact => factKey(fact.name)) ?? [];
  }
  const fact = graph.facts.get(name);
  return (side === 'right' ? fact?.readers : fact?.producers)?.map(ruleKey) ?? [];
}

/**
 * The node an arrow key moves to from `from`. Right and Left follow wires
 * first (a rule to a fact it produces, a fact to a rule that reads it, and
 * back), picking the one nearest vertically; with no wire that way, and for
 * Up and Down, the nearest node in that direction by geometry wins.
 */
export function neighbour(graph: Graph, rects: ReadonlyMap<string, Rect>, from: string, direction: Direction): string | undefined {
  const here = rects.get(from);
  if (!here) return undefined;
  const origin = centre(here);
  const distance = (key: string) => {
    const point = centre(rects.get(key)!);
    return Math.abs(point.y - origin.y) * 1000 + Math.abs(point.x - origin.x);
  };
  if (direction === 'left' || direction === 'right') {
    const along = wired(graph, from, direction).filter(key => rects.has(key) && key !== from);
    if (along.length) return along.sort((a, b) => distance(a) - distance(b))[0];
  }
  // Geometry: candidates inside a 90 degree cone in that direction, scored by
  // distance along the axis plus twice the drift across it.
  let best: string | undefined;
  let bestScore = Infinity;
  for (const [key, rect] of rects) {
    if (key === from) continue;
    const point = centre(rect);
    const dx = point.x - origin.x, dy = point.y - origin.y;
    const [along, across] = direction === 'left' ? [-dx, dy] : direction === 'right' ? [dx, dy] : direction === 'up' ? [-dy, dx] : [dy, dx];
    if (along <= 0 || Math.abs(across) > along) continue;
    const score = along + 2 * Math.abs(across);
    if (score < bestScore) { best = key; bestScore = score; }
  }
  return best;
}

/** Reading order: left to right by column, then top to bottom. */
function readingOrder(rects: ReadonlyMap<string, Rect>, a: string, b: string): number {
  const first = rects.get(a), second = rects.get(b);
  if (!first || !second) return 0;
  const dx = first.x - second.x;
  return Math.abs(dx) > 1 ? dx : first.y - second.y;
}

/**
 * While a fact is held, arrows step only through the rules that can take it
 * (`targets`, rule ids), in reading order. Down and Right go forward, Up and
 * Left go back, wrapping at the ends. From a rule that is not a target, the
 * step goes to the next target after it in reading order (or the one before).
 */
export function stepTarget(rects: ReadonlyMap<string, Rect>, targets: readonly string[], from: string | undefined, direction: Direction): string | undefined {
  const keys = targets.map(ruleKey).filter(key => rects.has(key)).sort((a, b) => readingOrder(rects, a, b));
  const ordered = keys.map(key => key.slice('rule:'.length));
  if (!ordered.length) return undefined;
  const forward = direction === 'down' || direction === 'right';
  const index = from ? ordered.indexOf(from) : -1;
  if (index >= 0) return ordered[(index + (forward ? 1 : -1) + ordered.length) % ordered.length];
  const fromKey = from ? ruleKey(from) : undefined;
  if (!fromKey || !rects.has(fromKey)) return forward ? ordered[0] : ordered[ordered.length - 1];
  if (forward) return ordered.find(id => readingOrder(rects, ruleKey(id), fromKey) > 0) ?? ordered[0];
  return [...ordered].reverse().find(id => readingOrder(rects, ruleKey(id), fromKey) < 0) ?? ordered[ordered.length - 1];
}

/** Every node wired to `key`, on either side. */
export function wiredTo(graph: Graph, key: string): string[] {
  return [...wired(graph, key, 'left'), ...wired(graph, key, 'right')];
}

/**
 * Where focus goes when the node at `gone` was deleted: the nearest of the
 * nodes it was `wired` to that are still in `rects`, else the nearest node.
 * Undefined when nothing is left.
 */
export function nearestRemaining(gone: Rect, wired: readonly string[], rects: ReadonlyMap<string, Rect>): string | undefined {
  const origin = centre(gone);
  const distance = (key: string) => {
    const point = centre(rects.get(key)!);
    return Math.hypot(point.x - origin.x, point.y - origin.y);
  };
  const nearest = (keys: string[]) => keys.sort((a, b) => distance(a) - distance(b))[0];
  return nearest(wired.filter(key => rects.has(key))) ?? nearest([...rects.keys()]);
}
