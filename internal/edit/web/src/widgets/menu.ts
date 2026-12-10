// The context menu: one element, made on first use and appended to <body> as
// the tooltip is. Regions register a provider for their root with
// provideMenu, which builds the rows for whatever was right-clicked, long
// pressed, or focused when the ContextMenu key or Shift+F10 went down. Only
// one menu is open at a time. It closes when a row is chosen, on Esc and Tab,
// on a press outside it, on a wheel outside it, a resize, a blur, a hidden
// tab, and when focus leaves it; main.ts also closes it when the model
// changes or a fact is picked up. This module knows nothing about the store
// or the regions.
import { h } from '../dom';
import { pastThreshold } from '../drag';
import { icon, type IconName } from '../icons';
import { typingTarget } from './actions';
import { focusQuietly } from './tooltip';

/** One row or a separator, in display order. `keys` is split on spaces, as `data-tip-kbd` is. */
export type MenuItem =
  | { kind: 'item'; id: string; label: string; icon: IconName; keys?: string; danger?: boolean; disabled?: string; run(): void }
  | { kind: 'separator' };

export type Menu = {
  /** The menu's accessible name: the target's name. */
  label: string;
  /** No rows means: suppress the browser's menu and open nothing. */
  items: MenuItem[];
  /**
   * The box to open against. The keyboard opens against it, by default the
   * focused element's box; a long press opens against it and the finger
   * together, so the menu covers neither.
   */
  anchor?: DOMRect;
  /** Keyboard only: which side of the anchor the menu opens on. Below by default; beside keeps a node's neighbours under it in view. */
  side?: 'below' | 'beside';
  /** The free area a side is chosen in, such as the canvas the inspector leaves free. The menu is still kept inside the viewport. */
  room?: Rect;
  /** Where focus returns. Defaults to the element that had focus when the menu opened. */
  focus?: HTMLElement;
  /** Carries `.menu-opener` while the menu is open, so a target the menu did not select still shows what the menu is about. */
  mark?: Element;
  /** Runs once when the menu closes, however it closes: for a region that marks the target itself. */
  closed?(): void;
};

export type MenuRequest = { target: Element; via: 'pointer' | 'keyboard' | 'touch'; point?: { x: number; y: number } };

// Declared here rather than imported, because widgets do not import from a region.
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
/** A box in client coordinates; a DOMRect is one. */
export type Rect = { left: number; top: number; right: number; bottom: number };
/** Which side of a box a menu prefers. Each falls back to the next that fits: beside to below, above to beside, below to above. */
export type Side = 'below' | 'beside' | 'above';

/** The gap between a box and a menu opened under, over, or beside it. */
const anchorGap = 4;
/** How far a touch menu stays from the finger on each side, with the gap: about 12 px, so the finger does not cover its first row. */
const fingerClearance = 8;
/** How long a touch must rest before it opens the menu. */
const longPress = 500;

type Focusable = HTMLElement | SVGElement;

/** The open menu: its rows by index into `items`, where focus returns, and the target marked while it is open. */
type Open = {
  items: MenuItem[]; rows: Map<number, HTMLButtonElement>; opener: Focusable | undefined; marked: Element | undefined; closed: (() => void) | undefined;
  /** The window's size when the menu opened, so a late or repeated resize event for that same size leaves it open. */
  size: Size;
};

let element: HTMLDivElement | undefined;
let open: Open | undefined;
/** Set by a keyboard or touch opening, so the browser's own `contextmenu` for the same key or press is swallowed. */
let swallowContextMenu = false;
/** Set when a long press opened the menu, so the mouse press and click that follow the lift do nothing. */
let swallowClick = false;

/**
 * A region calls this once in mount. For a right-click, a long press, the
 * ContextMenu key, or Shift+F10 inside `root`, `provide` returns the menu, or
 * undefined to leave the browser's own. It selects and focuses its target first.
 */
export function provideMenu(root: HTMLElement, provide: (request: MenuRequest) => Menu | undefined): void {
  install();
  /** Asks for a menu and opens it. True when the browser's menu should be suppressed. */
  const request = (target: Element, via: MenuRequest['via'], point?: Point): boolean => {
    const menu = provide({ target, via, point });
    if (!menu) return false;
    show(menu, via, point);
    return true;
  };

  // A long touch: the browser's own contextmenu cannot be relied on, so a timer
  // asks instead. Moving, lifting, cancelling, or a second finger stops it.
  let press: { id: number; start: Point; timer: ReturnType<typeof setTimeout>; opened: boolean } | undefined;

  root.addEventListener('contextmenu', event => {
    if (swallowContextMenu || press?.opened) {
      // The key or long press already answered; this is the browser's echo of it.
      swallowContextMenu = false;
      event.preventDefault();
      return;
    }
    if (event.shiftKey || typingTarget(event.target) || !(event.target instanceof Element)) return;
    // A touch press the browser answered before the timer: open now, once.
    if (press) { clearTimeout(press.timer); press.opened = true; }
    const point = { x: event.clientX, y: event.clientY };
    if (!request(press ? underFinger(root, event.target, point) : event.target, press ? 'touch' : 'pointer', point)) return;
    event.preventDefault();
    if (press) swallowClick = true;
  });

  root.addEventListener('keydown', event => {
    const opens = event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
    if (!opens || event.ctrlKey || event.metaKey || event.altKey || typingTarget(event.target) || !(event.target instanceof Element)) return;
    if (!request(event.target, 'keyboard')) return;
    event.preventDefault();
    event.stopPropagation();
    swallowContextMenu = true;
  });

  const release = (event: PointerEvent) => {
    if (!press || event.pointerId !== press.id) return;
    clearTimeout(press.timer);
    press = undefined;
  };
  root.addEventListener('pointerdown', event => {
    if (press) { clearTimeout(press.timer); press = undefined; return; } // a second finger
    if (event.pointerType !== 'touch' || !event.isPrimary || event.button !== 0) return;
    const target = event.target;
    // A port is included: pulling a wire needs movement, which cancels the timer.
    if (!(target instanceof Element) || typingTarget(target)) return;
    const start = { x: event.clientX, y: event.clientY };
    const current = { id: event.pointerId, start, opened: false, timer: setTimeout(() => {
      current.opened = true;
      if (request(underFinger(root, target, start), 'touch', start)) swallowClick = true;
    }, longPress) };
    press = current;
  });
  root.addEventListener('pointermove', event => {
    if (press && event.pointerId === press.id && !press.opened && pastThreshold(press.start, { x: event.clientX, y: event.clientY })) release(event);
  });
  root.addEventListener('pointerup', release);
  root.addEventListener('pointercancel', release);
}

/** Closes the open menu, if any, and returns focus to its opener. */
export function closeMenu(): void {
  close(true);
}

// The menu element and the document listeners every menu shares, made once.
function install(): HTMLDivElement {
  if (element) return element;
  const menu = h('div', { class: 'popover menu', id: 'menu', role: 'menu', tabindex: -1, hidden: true });
  element = menu;
  document.body.append(menu);

  // Every key stays in the menu, so N, Delete, ? and / reach neither the canvas nor the shell.
  menu.addEventListener('keydown', event => {
    event.stopPropagation();
    if (!open || event.isComposing) return;
    const current = focusedIndex();
    const key = event.key;
    if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End' || key.length === 1) menu.classList.remove('pointer-lit');
    if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
      event.preventDefault();
      light(step(open.items, current, key));
    } else if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      if (current >= 0) choose(current);
    } else if (key === 'Escape' || key === 'Tab') {
      event.preventDefault();
      close(true);
    } else if (key === 'ContextMenu' || (key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      swallowContextMenu = true;
    } else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const next = typeahead(open.items, current, key);
      if (next >= 0) { event.preventDefault(); light(next); }
    }
  });
  // The browser's echo of the key that opened the menu lands here, on the focused row.
  menu.addEventListener('contextmenu', event => { swallowContextMenu = false; event.preventDefault(); });
  // A pointer entering a row lights it by focusing it, so there is never a second highlight.
  // `.pointer-lit` drops the keyboard's ring until a key moves focus again.
  menu.addEventListener('pointermove', event => {
    const row = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.menu-item') : null;
    if (!row || document.activeElement === row) return;
    menu.classList.add('pointer-lit');
    focusQuietly(row);
  });
  menu.addEventListener('pointerleave', () => { if (open && menu.contains(document.activeElement) && document.activeElement !== menu) focusQuietly(menu); });
  menu.addEventListener('click', event => {
    const row = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.menu-item') : null;
    if (!open || !row) return;
    for (const [index, button] of open.rows) if (button === row) choose(index);
  });
  menu.addEventListener('focusout', event => {
    const next = event.relatedTarget;
    if (!open || (next instanceof Node && menu.contains(next))) return;
    // Focus that moved somewhere stays there; focus lost to nothing (a blur) goes back to the opener.
    close(!(next instanceof Node));
  });

  document.addEventListener('pointerdown', event => {
    swallowContextMenu = false;
    swallowClick = false;
    if (open && !(event.target instanceof Node && menu.contains(event.target))) close(false);
  }, true);
  // The lift that ends a long press can still send a mouse press, which would
  // move focus out of the menu, and a click, which would act on the target.
  document.addEventListener('mousedown', event => {
    if (!swallowClick) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  document.addEventListener('click', event => {
    if (!swallowClick) return;
    swallowClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  // The document has no scrolling of its own, and a glide of the view is a transform, so neither closes the menu.
  addEventListener('wheel', event => { if (open && !(event.target instanceof Node && menu.contains(event.target))) close(true); }, { capture: true, passive: true });
  // WebKit can deliver the resize of a viewport change after a menu opened at the new size; only a real change closes it.
  addEventListener('resize', () => { if (open && (innerWidth !== open.size.width || innerHeight !== open.size.height)) close(true); });
  addEventListener('blur', () => close(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) close(true); });
  return menu;
}

// Builds the rows, places the menu, and moves focus in: to the first row from
// the keyboard, to the menu itself from a pointer, so no row is lit until the
// pointer or a key moves.
function show(menu: Menu, via: MenuRequest['via'], point?: Point) {
  const container = install();
  const opener = menu.focus ?? activeFocusable();
  close(false);
  const items = tidy(menu.items);
  if (!items.some(item => item.kind === 'item')) return;
  const rows = new Map<number, HTMLButtonElement>();
  container.replaceChildren(...items.map((item, index) => {
    if (item.kind === 'separator') return h('div', { class: 'menu-separator', role: 'separator' });
    const row = menuRow(item, index);
    rows.set(index, row);
    return row;
  }));
  container.setAttribute('aria-label', menu.label);
  container.classList.remove('pointer-lit');
  const marked = menu.mark;
  marked?.classList.add('menu-opener');
  open = { items, rows, opener, marked, closed: menu.closed, size: { width: innerWidth, height: innerHeight } };

  container.style.left = '0px';
  container.style.top = '0px';
  container.style.maxHeight = '';
  container.hidden = false;
  const box = container.getBoundingClientRect();
  // A pointer opens at its point. A finger gets a box around its point, joined with the anchor, and the menu opens
  // above or beside both, so neither the finger nor the target covers the first row. The keyboard opens against the
  // anchor, on the menu's side.
  const reach = fingerClearance;
  const finger = point && { left: point.x - reach, right: point.x + reach, top: point.y - reach, bottom: point.y + reach };
  const [at, side]: [Point | Rect, Side] = via === 'touch' && finger ? [menu.anchor ? union(finger, menu.anchor) : finger, 'above']
    : via === 'keyboard' || !point ? [menu.anchor ?? opener?.getBoundingClientRect() ?? { left: 8, top: 8, right: 8, bottom: 8 }, menu.side ?? 'below']
    : [point, 'below'];
  const viewport = { width: document.documentElement.clientWidth, height: innerHeight };
  const place = placeMenu({ width: box.width, height: box.height }, at, viewport, { side, room: menu.room });
  container.style.left = `${Math.round(place.left)}px`;
  container.style.top = `${Math.round(place.top)}px`;
  container.style.maxHeight = `${place.maxHeight}px`;

  if (via === 'keyboard') light(step(items, -1, 'ArrowDown'));
  else container.focus({ preventScroll: true });
}

/**
 * One row: icon, label, and the row's keys as `.kbd`. A row that cannot run
 * shows its reason as a muted second line, which also describes it to a
 * screen reader, so touch, mouse, and keyboard users all read it.
 */
function menuRow(item: Extract<MenuItem, { kind: 'item' }>, index: number): HTMLButtonElement {
  const keys = item.keys?.split(' ').filter(Boolean) ?? [];
  // The name is the label alone; the reason is the description, so a screen reader reads each once.
  const labelId = `menu-label-${index}`;
  const reasonId = item.disabled ? `menu-reason-${index}` : undefined;
  const row = h('button', {
    type: 'button', class: `menu-row menu-item${item.danger ? ' danger' : ''}`, role: 'menuitem', tabindex: -1, 'data-menu-item': item.id,
    'aria-keyshortcuts': keys.length ? keys.map(key => key === 'Ctrl' ? 'Control' : key).join('+') : undefined,
    'aria-disabled': item.disabled ? 'true' : undefined, 'aria-labelledby': labelId, 'aria-describedby': reasonId,
  }, icon(item.icon), h('span', { class: 'menu-text' },
    h('span', { class: 'menu-label', id: labelId }, item.label),
    item.disabled && h('span', { class: 'menu-reason', id: reasonId }, item.disabled)));
  if (keys.length) row.append(h('span', { class: 'menu-keys', 'aria-hidden': 'true' }, ...keys.map(key => h('kbd', { class: 'kbd' }, key))));
  return row;
}

/** Lights a row by focusing it. */
function light(index: number) {
  open?.rows.get(index)?.focus();
}

/** The index of the focused row, or -1. */
function focusedIndex(): number {
  if (!open) return -1;
  for (const [index, row] of open.rows) if (row === document.activeElement) return index;
  return -1;
}

// Closes first and returns focus to the opener, then runs the row, so a row
// that opens a form or a picker takes focus from there.
function choose(index: number) {
  const item = open?.items[index];
  if (!item || item.kind !== 'item' || item.disabled) return;
  close(true);
  item.run();
}

function close(returnFocus: boolean) {
  if (!open || !element) return;
  const { opener, marked, closed } = open;
  open = undefined;
  marked?.classList.remove('menu-opener');
  closed?.();
  element.hidden = true;
  element.replaceChildren();
  if (returnFocus && opener?.isConnected) focusQuietly(opener);
}

/**
 * What a long press is about. The browser aims a touch at the nearest node
 * within a few pixels, which takes a press on a thin wire beside a node; the
 * point itself is exact, so a wire under it wins.
 */
function underFinger(root: HTMLElement, target: Element, point: Point): Element {
  const hit = document.elementFromPoint(point.x, point.y);
  return hit?.closest('[data-edge]') && root.contains(hit) ? hit : target;
}

/** The smallest box holding both. */
function union(a: Rect, b: Rect): Rect {
  return { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) };
}

function activeFocusable(): Focusable | undefined {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement || active instanceof SVGElement) || active === document.body || element?.contains(active)) return undefined;
  return active;
}

/** The next row after `from`, wrapping, whose label starts with `key`, or -1. */
function typeahead(items: readonly MenuItem[], from: number, key: string): number {
  const letter = key.toLocaleLowerCase();
  for (let offset = 1; offset <= items.length; offset++) {
    const index = (from + offset + items.length) % items.length;
    const item = items[index]!;
    if (item.kind === 'item' && item.label.toLocaleLowerCase().startsWith(letter)) return index;
  }
  return -1;
}

/**
 * Where a menu of `size` goes: with its top-left corner at a point, flipped
 * left or up where it would pass the viewport's edge, or against a box on
 * `side`: under it (or over it when there is no room), beside it top-aligned
 * (right, else left, else under), or over it (else beside, else under). Room
 * for a side is measured inside `room`, by default the viewport. The result is
 * clamped `margin` px inside the viewport, and a menu taller than the
 * viewport starts at the top and scrolls.
 */
export function placeMenu(size: Size, at: Point | Rect, viewport: Size, options: { margin?: number; side?: Side; room?: Rect } = {}): { left: number; top: number; maxHeight: number } {
  const { margin = 8, side = 'below' } = options;
  const maxHeight = Math.max(0, viewport.height - 2 * margin);
  const height = Math.min(size.height, maxHeight);
  const right = viewport.width - margin;
  const bottom = viewport.height - margin;
  let left: number;
  let top: number;
  // A DOMRect also has x and y, so a box is told apart by its edges.
  if ('bottom' in at) {
    const free = options.room ?? { left: 0, top: 0, right: viewport.width, bottom: viewport.height };
    const roomRight = at.right + anchorGap + size.width <= Math.min(right, free.right - margin);
    const roomLeft = at.left - anchorGap - size.width >= Math.max(margin, free.left + margin);
    const roomAbove = at.top - anchorGap - height >= Math.max(margin, free.top + margin);
    const roomBelow = at.bottom + anchorGap + height <= Math.min(bottom, free.bottom - margin);
    const beside = (side === 'beside' || (side === 'above' && !roomAbove)) && (roomRight || roomLeft);
    if (beside) {
      left = roomRight ? at.right + anchorGap : at.left - anchorGap - size.width;
      top = at.top;
    } else if (side === 'above' && roomAbove) {
      left = at.left;
      top = at.top - anchorGap - height;
    } else {
      left = at.left;
      top = roomBelow || side === 'above' ? at.bottom + anchorGap : at.top - anchorGap - height;
    }
  } else {
    left = at.x + size.width > right ? at.x - size.width : at.x;
    top = at.y + height > bottom ? at.y - height : at.y;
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
 * a screen reader reads their reason. Returns -1 when there is no row.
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
