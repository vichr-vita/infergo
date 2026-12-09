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

/** The map's width in screen pixels, its height bounds, and the graph units of margin around the nodes. */
export const minimapSize = { width: 180, minHeight: 48, maxHeight: 100, margin: 40, minCanvas: 720 };

/**
 * The part of the graph the map draws, in graph units, and the map's height in
 * screen pixels: the graph's bounds plus a margin, widened or heightened
 * about its centre to the map's proportions, so a map pixel is the same
 * distance across and down.
 */
export function minimapFrame(bounds: Rect): { frame: Rect; height: number } {
  const { width, minHeight, maxHeight, margin } = minimapSize;
  const padded = { x: bounds.x - margin, y: bounds.y - margin, width: bounds.width + 2 * margin, height: bounds.height + 2 * margin };
  const height = Math.round(Math.max(minHeight, Math.min(maxHeight, width * padded.height / padded.width)));
  const scale = Math.min(width / padded.width, height / padded.height);
  const frameWidth = width / scale, frameHeight = height / scale;
  return {
    frame: { x: padded.x - (frameWidth - padded.width) / 2, y: padded.y - (frameHeight - padded.height) / 2, width: frameWidth, height: frameHeight },
    height,
  };
}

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
  #rules = svg('path', { class: 'minimap-rules' });
  #facts = svg('path', { class: 'minimap-facts' });
  #selected = svg('path', { class: 'minimap-selected' });
  #view = svg('rect', { class: 'minimap-view' });
  #frame?: Rect;
  #bounds?: Rect;
  #pointer?: number;

  /** `pan` moves the view so the graph point it is given is at the middle of the canvas. */
  constructor(pan: (centre: { x: number; y: number }) => void) {
    this.element.className = 'graph-minimap';
    setAttributes(this.element, { 'aria-hidden': 'true', 'data-no-pan': true, hidden: true });
    this.#svg.append(this.#rules, this.#facts, this.#selected, this.#view);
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

  /** Redraws every node. `rules` and `facts` are node rects in graph units; `selected` is the selected node's. */
  nodes(rules: Iterable<Rect>, facts: Iterable<Rect>, selected: Rect | undefined, bounds: Rect) {
    const { frame, height } = minimapFrame(bounds);
    this.#bounds = bounds;
    this.#frame = frame;
    this.element.style.height = `${height}px`;
    setAttributes(this.#svg, { viewBox: `${frame.x} ${frame.y} ${frame.width} ${frame.height}` });
    // At least a pixel and a half tall on the map, so a fact pill does not vanish.
    const minHeight = 1.5 * frame.height / height;
    const path = (rects: Iterable<Rect>) => {
      let d = '';
      for (const rect of rects) {
        const tall = Math.max(rect.height, minHeight);
        d += `M${Math.round(rect.x)},${Math.round(rect.y + (rect.height - tall) / 2)}h${Math.round(rect.width)}v${Math.round(tall)}h${-Math.round(rect.width)}z`;
      }
      return d;
    };
    setAttributes(this.#rules, { d: path(rules) || false });
    setAttributes(this.#facts, { d: path(facts) || false });
    setAttributes(this.#selected, { d: selected ? path([selected]) : false });
  }

  /** Redraws the outline of what is in view, and shows the map only while part of the graph is outside it. */
  view(transform: Transform, size: Size) {
    const frame = this.#frame, bounds = this.#bounds;
    const visible = visibleRect(transform, size);
    const show = !!frame && !!bounds && size.width >= minimapSize.minCanvas && !contains(visible, bounds);
    if (this.element.hidden === show) this.element.hidden = !show;
    if (!show) return;
    // Inside the frame by half the outline's stroke, so no side of it is cut off.
    const inset = 0.75 * frame.width / minimapSize.width;
    const outline = intersect(visible, { x: frame.x + inset, y: frame.y + inset, width: frame.width - 2 * inset, height: frame.height - 2 * inset });
    setAttributes(this.#view, outline
      ? { x: outline.x, y: outline.y, width: outline.width, height: outline.height, visibility: undefined }
      : { visibility: 'hidden' });
  }
}
