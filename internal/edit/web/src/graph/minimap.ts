// The overview at the bottom right of the canvas: every node as a small
// rectangle and the part of the graph in view as an outline. A press or drag
// in it pans the view there. It shows only while part of the graph is out of
// view and the canvas is at least 720 px wide. It is aria-hidden and takes no
// focus: the arrow keys and Fit are the keyboard path. index.ts calls `nodes`
// when positions or the selection change and `view` when the transform or the
// canvas size changes; nothing else redraws it.
import type { Rect } from './layout';
import { setAttributes, svg } from './paint';
import type { Transform } from './view';

type Size = { width: number; height: number };

/** The map's width and height bounds in screen pixels, and the graph units of margin around the nodes. */
export const minimapSize = { minWidth: 84, maxWidth: 180, minHeight: 48, maxHeight: 180, margin: 40, minCanvas: 720 };

/**
 * The part of the graph the map draws, in graph units, and the map's aspect-adaptive
 * width and height in screen pixels: landscape graphs stay wide and compact,
 * portrait graphs become tall and readable, and the frame widens or heightens
 * about its centre so a map pixel is the same distance across and down.
 */
export function minimapFrame(bounds: Rect): { frame: Rect; width: number; height: number } {
  const { minWidth, maxWidth, minHeight, maxHeight, margin } = minimapSize;
  const padded = { x: bounds.x - margin, y: bounds.y - margin, width: bounds.width + 2 * margin, height: bounds.height + 2 * margin };
  const portrait = padded.height > padded.width;
  const width = portrait ? Math.round(Math.max(minWidth, Math.min(maxWidth, maxHeight * padded.width / padded.height))) : maxWidth;
  const height = portrait ? maxHeight : Math.round(Math.max(minHeight, Math.min(maxHeight, maxWidth * padded.height / padded.width)));
  const scale = Math.min(width / padded.width, height / padded.height);
  const frameWidth = width / scale, frameHeight = height / scale;
  return {
    frame: { x: padded.x - (frameWidth - padded.width) / 2, y: padded.y - (frameHeight - padded.height) / 2, width: frameWidth, height: frameHeight },
    width,
    height,
  };
}

/** Grouped node rectangles painted onto the minimap. */
export type MinimapNodes = {
  rules: Iterable<Rect>;
  facts: Iterable<Rect>;
  outputs?: Iterable<Rect>;
  errors?: Iterable<Rect>;
  dimRules?: Iterable<Rect>;
  dimFacts?: Iterable<Rect>;
  selected?: Rect;
};

/** The graph rect a viewport of `size` shows under `transform`. */
export function visibleRect(transform: Transform, size: Size): Rect {
  const { x, y, k } = transform;
  return { x: -x / k, y: -y / k, width: size.width / k, height: size.height / k };
}

/** Whether `inner` lies wholly inside `outer`. */
const contains = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;

function intersect(a: Rect, b: Rect): Rect | undefined {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width), bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : undefined;
}

export class Minimap {
  readonly element = document.createElement('div');
  #svg = svg('svg', { preserveAspectRatio: 'none' });
  #dimRules = svg('path', { class: 'minimap-rules minimap-dim' });
  #dimFacts = svg('path', { class: 'minimap-facts minimap-dim' });
  #rules = svg('path', { class: 'minimap-rules' });
  #facts = svg('path', { class: 'minimap-facts' });
  #outputs = svg('path', { class: 'minimap-outputs' });
  #errors = svg('path', { class: 'minimap-errors' });
  #selected = svg('path', { class: 'minimap-selected' });
  #view = svg('rect', { class: 'minimap-view' });
  #frame?: Rect;
  #size: Size = { width: minimapSize.maxWidth, height: minimapSize.minHeight };
  #bounds?: Rect;
  #pointer?: number;

  /** `pan` moves the view so the graph point it is given is at the middle of the canvas. */
  constructor(pan: (centre: { x: number; y: number }) => void) {
    this.element.className = 'graph-minimap';
    setAttributes(this.element, { 'aria-hidden': 'true', 'data-no-pan': true, hidden: true });
    this.#svg.append(this.#dimRules, this.#dimFacts, this.#rules, this.#facts, this.#outputs, this.#errors, this.#selected, this.#view);
    this.element.append(this.#svg);
    const follow = (event: PointerEvent) => {
      const frame = this.#frame;
      if (!frame) return;
      const box = this.element.getBoundingClientRect();
      const across = (event.clientX - box.left - this.element.clientLeft) / this.element.clientWidth;
      const down = (event.clientY - box.top - this.element.clientTop) / this.element.clientHeight;
      pan({ x: frame.x + across * frame.width, y: frame.y + down * frame.height });
    };
    this.element.addEventListener('pointerdown', event => {
      if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
      event.preventDefault();
      event.stopPropagation();
      this.#pointer = event.pointerId;
      this.element.setPointerCapture(event.pointerId);
      follow(event);
    });
    this.element.addEventListener('pointermove', event => { if (event.pointerId === this.#pointer) follow(event); });
    const end = (event: PointerEvent) => { if (event.pointerId === this.#pointer) this.#pointer = undefined; };
    this.element.addEventListener('pointerup', end);
    this.element.addEventListener('pointercancel', end);
    // The press already panned; the click must not reach the canvas, which would clear the selection.
    this.element.addEventListener('click', event => event.stopPropagation());
  }

  /** Redraws every node group in graph units, sized adaptively to `bounds`. */
  nodes(data: MinimapNodes, bounds: Rect) {
    const { frame, width, height } = minimapFrame(bounds);
    this.#bounds = bounds;
    this.#frame = frame;
    this.#size = { width, height };
    this.element.style.width = `${width}px`;
    this.element.style.height = `${height}px`;
    setAttributes(this.#svg, { viewBox: `${frame.x} ${frame.y} ${frame.width} ${frame.height}` });
    // At least a pixel and a half across and tall on the map, so no pill vanishes.
    const minWidth = 1.5 * frame.width / width;
    const minHeight = 1.5 * frame.height / height;
    const path = (rects: Iterable<Rect> | undefined) => {
      if (!rects) return '';
      let d = '';
      for (const rect of rects) {
        const wide = Math.max(rect.width, minWidth);
        const tall = Math.max(rect.height, minHeight);
        const rw = Math.round(wide), rh = Math.round(tall);
        d += `M${Math.round(rect.x + (rect.width - wide) / 2)},${Math.round(rect.y + (rect.height - tall) / 2)}h${rw}v${rh}h${-rw}z`;
      }
      return d;
    };
    setAttributes(this.#dimRules, { d: path(data.dimRules) || false });
    setAttributes(this.#dimFacts, { d: path(data.dimFacts) || false });
    setAttributes(this.#rules, { d: path(data.rules) || false });
    setAttributes(this.#facts, { d: path(data.facts) || false });
    setAttributes(this.#outputs, { d: path(data.outputs) || false });
    setAttributes(this.#errors, { d: path(data.errors) || false });
    setAttributes(this.#selected, { d: data.selected ? path([data.selected]) : false });
  }

  /** Redraws the outline of what is in view, and shows the map only while part of the graph is outside it. */
  view(transform: Transform, size: Size) {
    const frame = this.#frame, bounds = this.#bounds;
    const visible = visibleRect(transform, size);
    const show = !!frame && !!bounds && size.width >= minimapSize.minCanvas && !contains(visible, bounds);
    if (this.element.hidden === show) this.element.hidden = !show;
    if (!show) return;
    // Inside the frame by half the outline's stroke, so no side of it is cut off.
    const inset = 0.75 * frame.width / this.#size.width;
    const outline = intersect(visible, { x: frame.x + inset, y: frame.y + inset, width: frame.width - 2 * inset, height: frame.height - 2 * inset });
    setAttributes(this.#view, outline
      ? { x: outline.x, y: outline.y, width: outline.width, height: outline.height, visibility: undefined }
      : { visibility: 'hidden' });
  }
}
