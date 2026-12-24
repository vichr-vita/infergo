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

/** How long a new picture takes to give way to the light where the light has already changed, and how long one that is out of date takes to fade. */
const catchUpMs = 150, fadeMs = 200;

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
  /** The mode in the picture. */
  readonly #theme: Theme;
  readonly #control: Element;
  readonly #transition: ViewTransition;
  /** What `show` sets on the picture, once there is one. Its animation runs nothing: it is paused, and keeps the picture for as long as it is there. */
  #look: KeyframeEffect | undefined;
  #hold: Animation | undefined;
  #age = 0;
  #fading = false;
  #faded = 0;
  #shown = '';

  /** Takes the picture of the page in `theme`, then has `change` switch the live page. */
  constructor(theme: Theme, control: Element, change: () => void) {
    this.#theme = theme;
    this.#control = control;
    const root = document.documentElement;
    root.style.setProperty('view-transition-name', pictureName);
    this.#transition = document.startViewTransition(() => {
      root.style.setProperty('view-transition-name', 'none');
      change();
    });
    this.#transition.ready.then(() => {
      if (this.gone) return;
      this.#look = new KeyframeEffect(root, null, { duration: 1, fill: 'both', pseudoElement: `::view-transition-old(${pictureName})` });
      this.#hold = new Animation(this.#look);
      this.#hold.pause();
      document.addEventListener('pointerdown', this.#outdate, true);
      document.addEventListener('pointermove', this.#outdate, true);
      document.addEventListener('wheel', this.#outdate, { capture: true, passive: true });
      document.addEventListener('keydown', this.#outdate, true);
    }, () => { /* the browser would not take the picture (a hidden or resized page); `finished` follows */ });
    // Rejects only when `change` throws, which then also reaches the page's error handler.
    void this.#transition.finished.finally(() => this.drop());
  }

  /** The author does something to the page the picture does not show: the picture fades, so the live page is all there is. */
  #outdate = (event: Event) => {
    if (event instanceof PointerEvent && event.type === 'pointermove' && !event.buttons) return;
    if (event instanceof KeyboardEvent && modifierKeys.has(event.key)) return;
    if (event.target instanceof Node && this.#control.contains(event.target)) return;
    this.#fading = true;
  };

  /** Whether the picture went out of date and has faded out for good. */
  get faded() { return this.#faded >= fadeMs; }

  /** How much of the picture shows at `distance` from the switch while the light reaches `reach`: all of it until it is there to be masked. */
  #kept(reach: number, distance: number): number {
    if (!this.#look) return 1;
    const lit = lightAt(reach, distance), own = this.#theme === 'light' ? lit : 1 - lit;
    const arrived = Math.min(1, this.#age / catchUpMs), faded = Math.min(1, this.#faded / fadeMs);
    return (1 - (1 - own) * arrived) * (1 - faded);
  }

  /** How light the page is at `distance` from the switch, picture and live page together: `lightAt(reach, distance)`, unless the picture is still arriving or fades. */
  lightAt(reach: number, distance: number): number {
    const kept = this.#kept(reach, distance);
    return this.#theme === 'light' ? kept : 1 - kept;
  }

  /** One frame, `elapsed` ms after the last: the light reaches `reach`. */
  show(reach: number, elapsed: number) {
    if (!this.#look) return;
    this.#age += elapsed;
    if (this.#fading) this.#faded += elapsed;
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
