// Building blocks the three inspector views share: the header, sections with
// an 11 px heading, fact and rule chips, and problem rows with fix buttons.
// Everything is built once and updated in place, so a redraw never replaces
// the element that has focus.
import type { FactInfo, Graph } from '../derive';
import { h, reconcile, setText } from '../dom';
import { icon, type IconName } from '../icons';
import type { Diagnostic } from '../protocol';
import type { Store } from '../store';
import { fixButton } from '../widgets/actions';

/** Clears the selection, which hides the inspector, and gives focus back to the canvas. */
export function closeInspector(store: Store) {
  store.select({ rule: undefined, fact: undefined, edge: undefined });
  document.getElementById('graph-root')?.focus({ preventScroll: true });
}

export function selectRule(store: Store, rule: string) {
  store.select({ rule, fact: undefined, edge: undefined });
}

export function selectFact(store: Store, fact: string) {
  store.select({ fact, rule: undefined, edge: undefined });
}

export type Header = {
  element: HTMLElement;
  glyph: HTMLElement;
  title: HTMLElement;
  trailing: HTMLElement;
  foldHub: HTMLButtonElement;
  isolate: HTMLButtonElement;
  close: HTMLButtonElement;
  setIsolated(on: boolean): void;
  setFoldHub(options?: { key: string; degree: number; folded: boolean }): void;
};

/** The header row: a kind icon, the name as a focusable heading, room for a badge, optional Fold hub, Isolate, and Close. */
export function header(store: Store): Header {
  const glyph = h('span', { class: 'inspector-glyph' });
  const title = h('h2', { class: 'inspector-title mono', tabindex: '-1' });
  const trailing = h('span', { class: 'inspector-trailing' });
  let hubKey: string | undefined;
  const foldHub = h('button', {
    type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'data-action': 'fold-hub',
    'aria-label': 'Fold hub wires', 'aria-pressed': 'false', 'data-tip': 'Fold hub wires', hidden: true,
  }, icon('eye-off'));
  foldHub.addEventListener('click', () => { if (hubKey) store.toggleFoldHub(hubKey); });
  const isolate = h('button', {
    type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'data-action': 'isolate',
    'aria-label': 'Isolate lineage', 'aria-pressed': 'false', 'aria-keyshortcuts': 'F',
    'data-tip': 'Isolate lineage', 'data-tip-kbd': 'F',
  }, icon('focus'));
  isolate.addEventListener('click', () => store.toggleIsolate());
  const close = h('button', {
    type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'data-action': 'close', 'aria-label': 'Close', 'data-tip': 'Close', 'data-tip-kbd': 'Esc',
  }, icon('x'));
  close.addEventListener('click', () => closeInspector(store));
  const setIsolated = (on: boolean) => {
    isolate.setAttribute('aria-pressed', String(on));
    const label = on ? 'Show all' : 'Isolate lineage';
    isolate.setAttribute('aria-label', label);
    isolate.dataset.tip = label;
  };
  const setFoldHub = (options?: { key: string; degree: number; folded: boolean }) => {
    hubKey = options?.key;
    foldHub.hidden = !options;
    if (!options) return;
    foldHub.setAttribute('aria-pressed', String(options.folded));
    const label = options.folded ? `Show ${options.degree} hub wires` : `Fold ${options.degree} hub wires`;
    foldHub.setAttribute('aria-label', label);
    foldHub.dataset.tip = label;
  };
  return { element: h('header', { class: 'inspector-header' }, glyph, title, trailing, foldHub, isolate, close), glyph, title, trailing, foldHub, isolate, close, setIsolated, setFoldHub };
}

/** Sets an icon element's glyph only when it changes. */
export function setGlyph(element: HTMLElement, name: IconName) {
  if (element.dataset.glyph === name) return;
  element.dataset.glyph = name;
  element.replaceChildren(icon(name));
}

export type Section = { element: HTMLElement; heading: HTMLElement; count: HTMLElement; body: HTMLElement };

/** A section with an 11 px heading, an optional count, and an optional button at the right of the heading. */
export function section(label: string, action?: HTMLButtonElement): Section {
  const count = h('span', { class: 'inspector-count' });
  const heading = h('h3', { class: 'inspector-heading' }, h('span', {}, label), count, action);
  const body = h('div', { class: 'inspector-body' });
  return { element: h('section', { class: 'inspector-section' }, heading, body), heading, count, body };
}

/** The icon of a fact's kind: requested output, input, a fact nothing produces, or derived. */
export function factGlyph(info: FactInfo | undefined): IconName {
  if (!info) return 'circle-alert';
  if (info.requested) return 'flag';
  if (info.input) return 'log-in';
  if (!info.producers.length) return 'circle-alert';
  return 'circle-dot';
}

export function factKindLabel(info: FactInfo | undefined): string {
  if (!info) return 'Unknown fact';
  const kind = info.input ? 'Input' : info.producers.length ? 'Derived' : 'No producer';
  return info.requested ? `${kind}, requested output` : kind;
}

/** One chip: a fact (pill) or a rule (card) that selects it, with an optional remove button. */
export type ChipItem = {
  key: string;
  kind: 'fact' | 'rule';
  name: string;
  /** Tooltip: a fact's type, or a rule's file and line. */
  tip: string;
  label: string;
  glyph: IconName;
  pending?: boolean;
  error?: boolean;
  remove?: { label: string; run(): void; disabled?: string };
};

type ChipParts = { main: HTMLButtonElement; glyph: HTMLElement; name: HTMLElement; remove: HTMLButtonElement };
const chipParts = new WeakMap<HTMLElement, ChipParts>();
type ChipElement = HTMLElement & { item?: ChipItem };

/** The chip `renderChips` drew around `target`, with the item it shows and its main button, or undefined outside every chip. */
export function chipAt(target: Element): { item: ChipItem; main: HTMLButtonElement } | undefined {
  const li = target.closest<ChipElement>('li.chip');
  const parts = li && chipParts.get(li);
  return li?.item && parts ? { item: li.item, main: parts.main } : undefined;
}

/**
 * Renders chips into `list` (a `ul`). `choose` runs when a chip is pressed,
 * `light` while one is hovered or focused (undefined on leave).
 */
export function renderChips(list: HTMLElement, items: ChipItem[], choose: (item: ChipItem) => void, light?: (item: ChipItem | undefined) => void) {
  reconcile(list, items, item => item.key, item => {
    const glyph = h('span', { class: 'chip-glyph' });
    const name = h('span', { class: 'chip-name mono' });
    const main = h('button', { type: 'button', class: 'chip-main' }, glyph, name);
    const remove = h('button', { type: 'button', class: 'chip-remove', 'data-tip': 'Remove', 'data-tip-kbd': 'Delete' }, icon('x', 12));
    const li = h('li', { class: `chip chip-${item.kind}` }, main, remove);
    chipParts.set(li, { main, glyph, name, remove });
    // Handlers read the item stored on the element, so a reused chip always acts on its current meaning.
    const current = () => (li as ChipElement).item!;
    main.addEventListener('click', () => { if (!current().pending) choose(current()); });
    main.addEventListener('keydown', event => {
      if ((event.key === 'Delete' || event.key === 'Backspace') && current().remove && !current().remove!.disabled) {
        event.preventDefault();
        current().remove!.run();
      }
    });
    remove.addEventListener('click', () => { const action = current().remove; if (action && !action.disabled) action.run(); });
    if (light) {
      for (const type of ['pointerenter', 'focus'] as const) main.addEventListener(type, () => light(current()));
      for (const type of ['pointerleave', 'blur'] as const) main.addEventListener(type, () => light(undefined));
    }
    return li;
  }, (li, item) => {
    (li as ChipElement).item = item;
    const p = chipParts.get(li)!;
    setGlyph(p.glyph, item.error ? 'circle-alert' : item.glyph);
    setText(p.name, item.pending ? `+ ${item.name}` : item.name);
    li.classList.toggle('chip-pending', !!item.pending);
    li.classList.toggle('chip-error', !!item.error);
    p.main.setAttribute('aria-label', item.label);
    p.main.dataset.tip = item.tip;
    p.main.tabIndex = item.pending ? -1 : 0;
    p.remove.hidden = !item.remove || !!item.pending;
    if (item.remove) {
      p.remove.setAttribute('aria-label', item.remove.label);
      p.remove.setAttribute('aria-disabled', String(!!item.remove.disabled));
      p.remove.dataset.tip = item.remove.disabled ?? 'Remove';
    }
  });
}

/** Rule chips for a list of rule ids, such as a fact's producers. */
export function ruleChips(graph: Graph, ids: readonly string[], relation: string): ChipItem[] {
  return ids.map(id => {
    const rule = graph.rules.get(id);
    return {
      key: id, kind: 'rule', name: id, glyph: 'square-function', tip: rule ? `${rule.file}:${rule.line}` : id, label: `${relation} ${id}`,
    } satisfies ChipItem;
  });
}

export function diagnosticKey(diagnostic: Diagnostic): string {
  return [diagnostic.kind, diagnostic.rule ?? '', diagnostic.fact ?? '', diagnostic.line ?? '', diagnostic.message].join('|');
}

/**
 * Problem rows: severity icon, message, and the fix buttons. A fix moves focus
 * to `after()` once it lands, because the next check removes its row.
 */
export function renderProblems(list: HTMLElement, diagnostics: Diagnostic[], store: Store, after: () => void) {
  reconcile(list, diagnostics, diagnosticKey, diagnostic => {
    const fixes = diagnostic.fixes.map(fix => fixButton(store, fix, result => { if (result.kind === 'ok') after(); }));
    return h('li', { class: `inspector-problem problem-${diagnostic.severity}` },
      icon(diagnostic.severity === 'error' ? 'circle-alert' : 'triangle-alert', 14),
      h('span', { class: 'sr-only' }, diagnostic.severity === 'error' ? 'Error: ' : 'Warning: '),
      h('span', { class: 'inspector-problem-text' }, diagnostic.message),
      fixes.length ? h('span', { class: 'inspector-fixes' }, ...fixes) : undefined);
  }, () => undefined);
}

export type ActionBar = {
  element: HTMLElement; actions: HTMLElement; host: HTMLElement;
  edit: HTMLButtonElement; rename: HTMLButtonElement; remove: HTMLButtonElement; where: HTMLElement;
};

/**
 * The action row at the top of the rule and fact views: Edit (the primary
 * action, an outline button), Rename and Delete as icon buttons, and `where`
 * for a file and line. A delete question replaces the row in `host`.
 */
export function actionBar(removeLabel: string): ActionBar {
  const edit = h('button', {
    type: 'button', class: 'btn btn-outline', 'data-action': 'edit', 'data-tip': 'Open in code editor', 'data-tip-kbd': 'Enter',
  }, icon('code'), 'Edit');
  const rename = iconButton('pencil', 'Rename', 'rename', { kbd: 'F2' });
  const remove = iconButton('trash', removeLabel, 'delete', { danger: true, kbd: 'Delete' });
  const where = h('span', { class: 'inspector-where mono' });
  const actions = h('div', { class: 'inspector-actions' }, edit, rename, remove, where);
  const host = h('div', { class: 'inspector-confirm-host' });
  return { element: h('div', { class: 'inspector-bar' }, actions, host), actions, host, edit, rename, remove, where };
}

/** An icon button with an accessible name and a tooltip. */
export function iconButton(name: IconName, label: string, action: string, options: { kbd?: string; danger?: boolean; small?: boolean } = {}): HTMLButtonElement {
  return h('button', {
    type: 'button', class: `btn btn-icon ${options.small ? 'btn-sm ' : ''}${options.danger ? 'btn-danger' : 'btn-ghost'}`,
    'data-action': action, 'aria-label': label, 'data-tip': label, 'data-tip-kbd': options.kbd,
  }, icon(name));
}

/** Marks a control off while keeping it focusable, so its reason (a tooltip) can still be read. */
export function disable(control: HTMLButtonElement, reason: string | undefined, tip: string) {
  control.setAttribute('aria-disabled', String(!!reason));
  control.dataset.tip = reason ?? tip;
}
