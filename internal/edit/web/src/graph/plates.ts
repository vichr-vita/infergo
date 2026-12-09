// Which facts show their name plate at rest in the overview tier, as a map
// declutters its labels: in order of priority, each fact gets a plate where
// one fits without covering a rule's grown card, another fact's pill, another
// plate, or the floating controls, and stays a blank pill otherwise. Pure, so
// plates.test.ts runs it under Node; index.ts measures the boxes and toggles
// the classes.
import { overlaps, type Rect, type Size } from './layout';

/** Which side of its out port a plate sits: `before` ends at the port and covers the pill, `after` starts just past it. */
export type PlateSide = 'before' | 'after';

/**
 * A fact that may be named at rest. `priority` orders the facts (lower goes
 * first: inputs, requested outputs, facts away from their producer, docked
 * results). `pill` is the fact's box and `plate` the plate's size, both in
 * canvas units. `side` is the side its hover plate uses, tried first.
 */
export type PlateFact = { key: string; priority: number; pill: Rect; plate: Size; side: PlateSide };

/**
 * Where a plate of `plate` size sits for `pill` on `side`, in canvas units,
 * as graph.css draws it. `unit` is one screen pixel in canvas units (1 / zoom).
 */
export function plateBox(pill: Rect, plate: Size, side: PlateSide, unit: number): Rect {
  const y = pill.y + pill.height / 2 - plate.height / 2;
  const right = pill.x + pill.width;
  return side === 'before'
    ? { x: right + unit - plate.width, y, width: plate.width, height: plate.height }
    : { x: right + 5 * unit, y, width: plate.width, height: plate.height };
}

/** Screen pixels kept between a rest plate and anything else. */
const platePadding = 3;

/**
 * The facts named at rest and the side of each plate. Facts go in order of
 * priority, then left to right; each takes its preferred side when its plate
 * there lies inside `view` (the part of the canvas on screen), touches no box
 * in `blocked` (grown rule cards, the floating controls), no other fact's
 * pill, and no plate already placed, else the other side, else none.
 */
export function restPlates(facts: readonly PlateFact[], blocked: readonly Rect[], unit: number, view?: Rect): Map<string, PlateSide> {
  const margin = platePadding * unit;
  const order = [...facts].sort((a, b) => a.priority - b.priority || a.pill.x - b.pill.x || a.pill.y - b.pill.y);
  const placed: Rect[] = [];
  const sides = new Map<string, PlateSide>();
  for (const fact of order) {
    const other: PlateSide = fact.side === 'before' ? 'after' : 'before';
    for (const side of [fact.side, other]) {
      const box = plateBox(fact.pill, fact.plate, side, unit);
      const inside = !view || (box.x >= view.x && box.y >= view.y && box.x + box.width <= view.x + view.width && box.y + box.height <= view.y + view.height);
      const clear = inside && !blocked.some(rect => overlaps(box, rect, margin))
        && !facts.some(pill => pill.key !== fact.key && overlaps(box, pill.pill, margin))
        && !placed.some(rect => overlaps(box, rect, margin));
      if (!clear) continue;
      placed.push(box);
      sides.set(fact.key, side);
      break;
    }
  }
  return sides;
}
