// Tooltips for the whole page, HTML and SVG alike. main.ts calls
// installTooltips() once. Any element that carries `data-tip="Text"` (and
// optionally `data-tip-kbd="Ctrl Z"`) gets one `.tooltip`: after a short rest
// under a mouse or pen, at once on keyboard focus. It hides on leave, press,
// Esc, scroll, wheel, and blur. After a press none shows until the pointer,
// released, next enters an element, and none shows while a fact is held. The
// tooltip never takes focus or pointer events and is hidden from assistive
// technology, so a control still needs its own aria-label. Do not use `title`
// anywhere: this replaces it. Focus the page moves by itself (a new node, the
// node left after a delete or an undo) goes through `focusQuietly`, which
// shows no tooltip: only the pointer resting and focus the user moved do.
import { h } from '../dom';
import { carrying } from '../drag';

/** True while `focusQuietly` moves focus, so the focusin it causes shows no tooltip. */
let quiet = false;

/** Focuses `element` without showing its tooltip: for focus the page moves itself, not the user. */
export function focusQuietly(element: HTMLElement | SVGElement, options: FocusOptions = { preventScroll: true }) {
  quiet = true;
  try {
    element.focus(options);
  } finally {
    quiet = false;
  }
}

/** How long the pointer rests on an element before its tooltip shows. */
const restDelay = 400;
/** Moving from one tooltip to the next within this time shows the next at once. */
const chainWindow = 300;
/** Space between the element and the tooltip, and between the tooltip and the viewport edge. */
const gap = 6;
const margin = 8;

export function installTooltips(doc: Document = document) {
  const tip = h('div', { class: 'tooltip', role: 'tooltip', 'aria-hidden': 'true', hidden: true });
  const text = h('span');
  const kbd = h('span', { class: 'tooltip-keys' });
  tip.append(text, kbd);
  doc.body.append(tip);

  let target: Element | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hiddenAt = 0;
  // A press hides the tooltip until the pointer leaves the element it was
  // pressed on, and a release does the same for the element it ends over, so
  // a drag leaves no tooltip behind.
  let suppressed: Element | undefined;
  // Where the last press was released. Content that moves under a still
  // pointer (the inspector opening) is not the pointer entering it.
  let releasedAt: { x: number; y: number } | undefined;
  const watcher = new MutationObserver(() => { if (target) fill(target); });

  function fill(element: Element) {
    text.textContent = element.getAttribute('data-tip') ?? '';
    const keys = element.getAttribute('data-tip-kbd');
    kbd.replaceChildren(...(keys ? keys.split(' ').map(key => h('kbd', { class: 'kbd' }, key)) : []));
    kbd.hidden = !keys;
    if (!text.textContent) hide();
    else place(element);
  }

  function show(element: Element) {
    clearTimeout(timer);
    if (carrying() || !element.isConnected || !element.getAttribute('data-tip')) return;
    target = element;
    tip.hidden = false;
    fill(element);
    watcher.disconnect();
    watcher.observe(element, { attributes: true, attributeFilter: ['data-tip', 'data-tip-kbd'] });
  }

  function hide() {
    clearTimeout(timer);
    if (!target) return;
    target = undefined;
    tip.hidden = true;
    watcher.disconnect();
    hiddenAt = performance.now();
  }

  // Below the element, centred; above it when there is no room below, or when the element
  // asks with data-tip-side="above" and there is room above. Always inside the viewport.
  function place(element: Element) {
    const anchor = element.getBoundingClientRect();
    tip.style.left = '0px';
    tip.style.top = '0px';
    const box = tip.getBoundingClientRect();
    const width = innerWidth;
    const height = innerHeight;
    const above = anchor.top - gap - box.height;
    let top = anchor.bottom + gap;
    if (element.getAttribute('data-tip-side') === 'above' && above >= margin) top = above;
    else if (top + box.height > height - margin) top = Math.max(margin, above);
    const left = Math.min(Math.max(margin, anchor.left + anchor.width / 2 - box.width / 2), Math.max(margin, width - margin - box.width));
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }

  const tipped = (node: EventTarget | null) => (node instanceof Element ? node.closest('[data-tip]') ?? undefined : undefined);

  doc.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch') return;
    if (event.buttons) return; // nothing shows while a button is held
    if (releasedAt && event.clientX === releasedAt.x && event.clientY === releasedAt.y) return;
    releasedAt = undefined;
    const element = tipped(event.target);
    if (!element || element === target || element === suppressed || carrying()) return;
    clearTimeout(timer);
    if (target || performance.now() - hiddenAt < chainWindow) { show(element); return; }
    timer = setTimeout(() => show(element), restDelay);
  });
  doc.addEventListener('pointerout', event => {
    const element = tipped(event.target);
    if (!element) return;
    const next = event.relatedTarget;
    if (next instanceof Node && element.contains(next)) return;
    if (element === suppressed) suppressed = undefined;
    clearTimeout(timer);
    if (element === target) hide();
  });
  // A drag starts on a move past its threshold, after the press.
  doc.addEventListener('pointermove', () => { if (target && carrying()) hide(); });
  doc.addEventListener('pointerdown', event => {
    suppressed = tipped(event.target);
    hide();
  }, true);
  doc.addEventListener('pointerup', event => {
    if (event.pointerType === 'touch') return;
    suppressed = tipped(doc.elementFromPoint(event.clientX, event.clientY));
    releasedAt = { x: event.clientX, y: event.clientY };
  }, true);
  doc.addEventListener('focusin', event => {
    const element = event.target instanceof Element ? event.target : undefined;
    if (!element?.hasAttribute('data-tip')) { if (target && document.activeElement !== target) hide(); return; }
    // Only keyboard focus the user moved shows a tooltip at once; focus after a click, or moved by the page, does not.
    if (!quiet && element.matches(':focus-visible')) show(element);
    else if (target && target !== element) hide();
  });
  doc.addEventListener('focusout', event => { if (event.target === target) hide(); });
  doc.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); }, true);
  for (const type of ['scroll', 'wheel', 'resize'] as const) addEventListener(type, () => hide(), { capture: true, passive: true });
}
