// The sky behind the graph in Space mode. The canvas inserts `element` as the
// viewport's first child and calls `view` whenever the pan, the zoom, or the
// canvas size changes; nothing here draws at any other time.
import type { Transform } from './view';

export class Starfield {
  readonly element = document.createElement('canvas');

  constructor() {
    this.element.className = 'graph-sky';
    this.element.setAttribute('aria-hidden', 'true');
  }

  /** Draws the sky for the view `transform` on a canvas of `size` CSS pixels. */
  view(_transform: Transform, _size: { width: number; height: number }) {}
}
