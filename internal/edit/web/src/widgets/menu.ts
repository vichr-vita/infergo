// The context menu: one element, made on first use and appended to <body> as
// the tooltip is. Regions register a provider for their root with
// provideMenu, which builds the rows for whatever was right-clicked, long
// pressed, or focused when the ContextMenu key or Shift+F10 went down. This
// module knows nothing about the store or the regions.
import type { IconName } from '../icons';

/** One row or a separator, in display order. `keys` is split on spaces, as `data-tip-kbd` is. */
export type MenuItem =
  | { kind: 'item'; id: string; label: string; icon: IconName; keys?: string; danger?: boolean; disabled?: string; run(): void }
  | { kind: 'separator' };

export type Menu = {
  /** The menu's accessible name: the target's name. */
  label: string;
  /** No rows means: suppress the browser's menu and open nothing. */
  items: MenuItem[];
  /** Keyboard only: the box to open under. Defaults to the focused element's box. */
  anchor?: DOMRect;
  /** Where focus returns. Defaults to the element that had focus when the menu opened. */
  focus?: HTMLElement;
};

export type MenuRequest = { target: Element; via: 'pointer' | 'keyboard' | 'touch'; point?: { x: number; y: number } };

// Declared here rather than imported, because widgets do not import from a region.
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
/** A box in client coordinates; a DOMRect is one. */
export type Rect = { left: number; top: number; right: number; bottom: number };

/** The gap between a box and a menu opened under or above it. */
const anchorGap = 4;

/**
 * A region calls this once in mount. For a right-click, a long press, the
 * ContextMenu key, or Shift+F10 inside `root`, `provide` returns the menu, or
 * undefined to leave the browser's own. It selects and focuses its target first.
 */
export function provideMenu(root: HTMLElement, provide: (request: MenuRequest) => Menu | undefined): void {
  // shortcut: the foundation commit registers nothing; the component fills this in behind the same signature.
  void root;
  void provide;
}

/** Closes the open menu, if any, and returns focus to its opener. */
export function closeMenu(): void {
  // shortcut: nothing opens yet, so there is nothing to close.
}

/**
 * Where a menu of `size` goes: with its top-left corner at a point, flipped
 * left or up where it would pass the viewport's edge, or under a box, above it
 * when there is no room below. The result is clamped `margin` px inside the
 * viewport, and a menu taller than the viewport starts at the top and scrolls.
 */
export function placeMenu(size: Size, at: Point | Rect, viewport: Size, margin = 8): { left: number; top: number; maxHeight: number } {
  const maxHeight = Math.max(0, viewport.height - 2 * margin);
  const height = Math.min(size.height, maxHeight);
  const right = viewport.width - margin;
  const bottom = viewport.height - margin;
  let left: number;
  let top: number;
  if ('x' in at) {
    left = at.x + size.width > right ? at.x - size.width : at.x;
    top = at.y + height > bottom ? at.y - height : at.y;
  } else {
    left = at.left;
    const below = at.bottom + anchorGap;
    top = below + height > bottom ? at.top - anchorGap - height : below;
  }
  left = clamp(left, margin, right - size.width);
  top = clamp(top, margin, bottom - height);
  return { left, top, maxHeight };
}

/** Clamps to [low, high], preferring `low` when the range is empty. */
function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(value, high));
}

/** Drops a leading, a trailing, and a doubled separator, so hidden rows leave no stray rule. */
export function tidy(items: MenuItem[]): MenuItem[] {
  const kept: MenuItem[] = [];
  for (const item of items) {
    if (item.kind === 'separator' && (kept.length === 0 || kept[kept.length - 1]!.kind === 'separator')) continue;
    kept.push(item);
  }
  if (kept[kept.length - 1]?.kind === 'separator') kept.pop();
  return kept;
}

/**
 * The index of the row a key moves to from `from`, which is -1 when no row is
 * lit. Down and Up wrap and skip separators; disabled rows are landed on, so
 * their tooltip can give the reason. Returns -1 when there is no row.
 */
export function step(items: readonly MenuItem[], from: number, key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End'): number {
  const rows = items.flatMap((item, index) => item.kind === 'item' ? [index] : []);
  if (rows.length === 0) return -1;
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  switch (key) {
    case 'Home': return first;
    case 'End': return last;
    case 'ArrowDown': return rows.find(index => index > from) ?? first;
    case 'ArrowUp': return from < 0 ? last : [...rows].reverse().find(index => index < from) ?? last;
  }
}
