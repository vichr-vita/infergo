// The light on the page while the mode changes: darkness closes in from the
// far corners towards the switch, and light opens out from it on the way back.
//
// Both modes have to show at once, each where the light says. The page itself
// is switched at the start and stays live, so the author can go on working in
// it. A picture of it in the old mode, taken by the View Transitions API, lies
// on top and is masked by the light. Only the picture is captured: the live
// page has no `view-transition-name` of its own once it is switched, because
// a browser neither hit-tests nor paints in place what a transition captures.
// The picture has a hole where the switch is, which draws the same light itself.
import type { Theme } from '../theme';
import { lightAt } from './timeline';

/** The normalised distance from the middle of the reference's page to its corner: `lightAt` is measured in these. */
const cornerDistance = 0.64;

/** The light's contours are ellipses this much taller than wide, on a page as tall as it is wide. */
const tallness = 1.35;

/**
 * What the picture is to do: `follow` the light, `clear` to show the live page everywhere, or `cover` it everywhere, so
 * that the live page can change unseen. Each is reached from any look in `ms`, and keeps `everywhere` + `lit` × the
 * light's own share of the picture.
 */
export type Aim = 'follow' | 'clear' | 'cover';
const aims: Record<Aim, { everywhere: number; lit: number; ms: number }> = {
  follow: { everywhere: 0, lit: 1, ms: 150 },
  clear: { everywhere: 0, lit: 0, ms: 200 },
  cover: { everywhere: 1, lit: 0, ms: 200 },
};

/** Keys that change nothing on the page by themselves. */
const modifierKeys = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock', 'Fn']);

/** Stops along the light's gradient. */
const stops = 24;

/** The name the picture is captured under; eclipse.css styles its pseudo-elements. */
const pictureName = 'eclipse';

/** The light of the page around `control`: its middle, and the radii at which the distance is `cornerDistance`. */
function light(control: DOMRect) {
  const x = control.left + control.width / 2, y = control.top + control.height / 2;
  const across = Math.max(x, innerWidth - x) / innerWidth, down = Math.max(y, innerHeight - y) / (tallness * innerHeight);
  const corner = Math.hypot(across, down);
  return { x, y, radiusX: corner * innerWidth, radiusY: corner * tallness * innerHeight };
}

/** How far the ends of `control` are from its middle, in the distances of `lightAt`. */
export const halfWidth = (control: DOMRect) => control.width / 2 / light(control).radiusX * cornerDistance;

/** The whole page with the pill `control` cut out of it, as a path. The cut keeps one of the screen's pixels inside the pill's rim, because the browser draws the rim to whole pixels. */
function aroundPill(control: DOMRect): string {
  const inset = 1 / devicePixelRatio, height = control.height - 2 * inset, radius = height / 2, straight = control.width - control.height;
  return `path(evenodd, "M0 0H${innerWidth}V${innerHeight}H0Z M${control.left + inset + radius} ${control.top + inset}h${straight}a${radius} ${radius} 0 0 1 0 ${height}h${-straight}a${radius} ${radius} 0 0 1 0 ${-height}Z")`;
}

/** Whether this browser can hold a picture of the page over the live page. Without it the mode changes at once. */
export const canTakePictures = () => typeof document.startViewTransition === 'function';

/** One change of the page's mode under a picture of the old one. `show` it on every frame, and `drop` it at the end. */
export class PageLight {
  /** The picture was dropped, by the browser too (a resized page), and the live page shows. */
  gone = false;
  /** Whether the author did something to the page that the picture does not show. */
  stale = false;
  /** The mode in the picture. */
  readonly theme: Theme;
  /** Settles once the browser has taken the picture, or would not. Until then it sends every pointer event to the root element. */
  readonly taken: Promise<void>;
  readonly #control: Element;
  readonly #transition: ViewTransition;
  /** What `show` sets on the picture, once there is one. Its animation runs nothing: it is paused, and keeps the picture for as long as it is there. */
  #look: KeyframeEffect | undefined;
  #hold: Animation | undefined;
  /** The light reached this far when it was last shown. */
  #reach = 0;
  /** A new picture covers the page, and is on its way to `#aim` for `#left` ms more. */
  #everywhere = 1;
  #lit = 0;
  #aim: Aim | undefined;
  #left = 0;
  #shown = '';

  /** Takes the picture of the page in `theme`, then has `change` switch the live page. */
  constructor(theme: Theme, control: Element, change: () => void) {
    this.theme = theme;
    this.#control = control;
    const root = document.documentElement;
    root.style.setProperty('view-transition-name', pictureName);
    this.#transition = document.startViewTransition(() => {
      root.style.setProperty('view-transition-name', 'none');
      change();
    });
    this.taken = this.#transition.ready.then(() => {
      if (this.gone) return;
      this.#look = new KeyframeEffect(root, null, { duration: 1, fill: 'both', pseudoElement: `::view-transition-old(${pictureName})` });
      this.#hold = new Animation(this.#look);
      this.#hold.pause();
    }, () => { /* the browser would not take the picture (a hidden or resized page); `finished` follows */ });
    document.addEventListener('pointerdown', this.#outdate, true);
    document.addEventListener('pointermove', this.#outdate, true);
    document.addEventListener('wheel', this.#outdate, { capture: true, passive: true });
    document.addEventListener('keydown', this.#outdate, true);
    // Rejects only when `change` throws, which then also reaches the page's error handler.
    void this.#transition.finished.finally(() => this.drop());
  }

  /** The author does something to the page. What went to the root element, while the picture was taken, did nothing. */
  #outdate = (event: Event) => {
    if (event instanceof PointerEvent && event.type === 'pointermove' && !event.buttons) return;
    if (event instanceof KeyboardEvent && modifierKeys.has(event.key)) return;
    if (event.target === document.documentElement) return;
    if (event.target instanceof Node && this.#control.contains(event.target)) return;
    this.stale = true;
  };

  /** How much of the picture shows at `distance` from the switch while the light reaches `reach`. */
  #kept(reach: number, distance: number): number {
    const lit = lightAt(reach, distance);
    return this.#everywhere + this.#lit * (this.theme === 'light' ? lit : 1 - lit);
  }

  /** How light the page is at `distance` from the switch, picture and live page together: `lightAt(reach, distance)`, unless the picture is still arriving, clears, or covers. */
  lightAt(reach: number, distance: number): number {
    const kept = this.#kept(reach, distance);
    return this.theme === 'light' ? kept : 1 - kept;
  }

  /** How much of the picture shows at the switch and at the far corner, one of which has the most of it and the other the least. */
  get #ends() { return [this.#kept(this.#reach, 0), this.#kept(this.#reach, cornerDistance)] as const; }

  /** Whether the browser has taken the picture, and it lies over the page. */
  get ready() { return this.#look !== undefined; }

  /** Whether the picture shows as much of itself as the light says. */
  get arrived() { return this.#lit === 1; }

  /** Whether the picture hides the live page everywhere. */
  get covers() { return Math.min(...this.#ends) > 0.999; }

  /** Whether anything of the picture can be seen. */
  get visible() { return Math.max(...this.#ends) > 0.01; }

  /** One frame, `elapsed` ms after the last: the light reaches `reach`, and the picture is to do `aim`. */
  show(reach: number, elapsed: number, aim: Aim) {
    this.#reach = reach;
    if (!this.#look) return;
    const { everywhere, lit, ms } = aims[aim];
    if (aim !== this.#aim) { this.#aim = aim; this.#left = ms; }
    const step = this.#left > elapsed ? elapsed / this.#left : 1;
    this.#everywhere += (everywhere - this.#everywhere) * step;
    this.#lit += (lit - this.#lit) * step;
    this.#left -= elapsed;
    const opacities = Array.from({ length: stops + 1 }, (_, index) => this.#kept(reach, index / stops * cornerDistance));
    const control = this.#control.getBoundingClientRect();
    const { x, y, radiusX, radiusY } = light(control);
    const gradient = `radial-gradient(ellipse ${radiusX}px ${radiusY}px at ${x}px ${y}px, ${opacities.map(opacity => `rgb(0 0 0 / ${opacity.toFixed(4)})`).join(', ')})`;
    const look = { maskImage: gradient, clipPath: aroundPill(control) };
    const key = gradient + look.clipPath;
    if (key === this.#shown) return;
    this.#shown = key;
    this.#look.setKeyframes([look, look]);
  }

  /** Takes the picture away at once. */
  drop() {
    if (this.gone) return;
    this.gone = true;
    this.#transition.skipTransition();
    this.#hold?.cancel();
    document.documentElement.style.removeProperty('view-transition-name');
    document.removeEventListener('pointerdown', this.#outdate, true);
    document.removeEventListener('pointermove', this.#outdate, true);
    document.removeEventListener('wheel', this.#outdate, true);
    document.removeEventListener('keydown', this.#outdate, true);
  }
}
