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
/** How long a touch must rest before it opens the menu. */
const longPress = 500;

type Focusable = HTMLElement | SVGElement;

/** The open menu: its rows by index into `items`, and where focus returns. */
type Open = { items: MenuItem[]; rows: Map<number, HTMLButtonElement>; opener: Focusable | undefined };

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
    if (!request(event.target, press ? 'touch' : 'pointer', { x: event.clientX, y: event.clientY })) return;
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
    if (!(target instanceof Element) || typingTarget(target) || target.closest('[data-port]')) return;
    const start = { x: event.clientX, y: event.clientY };
    const current = { id: event.pointerId, start, opened: false, timer: setTimeout(() => {
      current.opened = true;
      if (request(target, 'touch', start)) swallowClick = true;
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
  menu.addEventListener('pointermove', event => {
    const row = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.menu-item') : null;
    if (row && document.activeElement !== row) focusQuietly(row);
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
  addEventListener('resize', () => close(true));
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
    const row = menuRow(item);
    rows.set(index, row);
    return row;
  }));
  container.setAttribute('aria-label', menu.label);
  open = { items, rows, opener };

  container.style.left = '0px';
  container.style.top = '0px';
  container.style.maxHeight = '';
  container.hidden = false;
  const box = container.getBoundingClientRect();
  const at = via === 'keyboard' || !point ? menu.anchor ?? opener?.getBoundingClientRect() ?? { left: 8, top: 8, right: 8, bottom: 8 } : point;
  const place = placeMenu({ width: box.width, height: box.height }, at, { width: document.documentElement.clientWidth, height: innerHeight });
  container.style.left = `${Math.round(place.left)}px`;
  container.style.top = `${Math.round(place.top)}px`;
  container.style.maxHeight = `${place.maxHeight}px`;

  if (via === 'keyboard') light(step(items, -1, 'ArrowDown'));
  else container.focus({ preventScroll: true });
}

/** One row: icon, label, and the row's keys as `.kbd`, with its reason as a tooltip when it cannot run. */
function menuRow(item: Extract<MenuItem, { kind: 'item' }>): HTMLButtonElement {
  const keys = item.keys?.split(' ').filter(Boolean) ?? [];
  const row = h('button', {
    type: 'button', class: `menu-row menu-item${item.danger ? ' danger' : ''}`, role: 'menuitem', tabindex: -1, 'data-menu-item': item.id,
    'aria-keyshortcuts': keys.length ? keys.map(key => key === 'Ctrl' ? 'Control' : key).join('+') : undefined,
    'aria-disabled': item.disabled ? 'true' : undefined, 'data-tip': item.disabled,
  }, icon(item.icon), h('span', { class: 'menu-label' }, item.label));
  if (keys.length) row.append(h('span', { class: 'menu-keys', 'aria-hidden': 'true' }, ...keys.map(key => h('kbd', { class: 'kbd' }, key))));
  return row;
}

/** Lights a row by focusing it. Keys move this focus, so a disabled row's tooltip gives its reason. */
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
  const { opener } = open;
  open = undefined;
  element.hidden = true;
  element.replaceChildren();
  if (returnFocus && opener?.isConnected) focusQuietly(opener);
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
  // A DOMRect also has x and y, so a box is told apart by its edges.
  if ('bottom' in at) {
    left = at.left;
    const below = at.bottom + anchorGap;
    top = below + height > bottom ? at.top - anchorGap - height : below;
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
