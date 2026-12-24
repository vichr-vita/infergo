// Corpo and Space mode. main.ts calls installTheme() before anything mounts
// and bindThemeButton() for the switch in the top bar. The mode is
// `document.documentElement.dataset.theme`, always 'light' (Corpo mode) or
// 'space'; every change dispatches `infergo:theme` on document with
// `detail: { theme }`. A first visit follows prefers-color-scheme, and keeps
// following it until the user picks a mode with the switch; the pick is kept
// in localStorage.
//
// A press plays the eclipse (src/eclipse/): one clock here, `flight`, runs
// through its timeline and draws the switch and the page's light on every
// frame. The mode itself changes when the page's light starts to. A press in
// mid-flight turns the clock round.
import { h } from './dom';
import { canTakePictures, halfWidth, PageLight } from './eclipse/pagelight';
import { drawSwitch } from './eclipse/switch';
import { advance, cardsHome, eclipseAt, eclipseEnd, landed, lightChange, type Flight } from './eclipse/timeline';

export type Theme = 'light' | 'space';

export type ThemeDetail = { theme: Theme };

const storageKey = 'infergo.theme';

/** What people call the modes. */
const themeName: Record<Theme, string> = { light: 'Corpo mode', space: 'Space mode' };

const other = (theme: Theme): Theme => (theme === 'space' ? 'light' : 'space');

/** The longest step of the eclipse's clock: after a frame that took longer it goes on from where it was, so nothing jumps. */
const longestStep = 100;

/** The mode the user picked with the switch, if any. Storage may be unavailable (private windows, blocked site data); then nothing was picked. */
function picked(): Theme | undefined {
  try {
    const value = localStorage.getItem(storageKey);
    return value === 'light' || value === 'space' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the user picked a mode in this visit; without storage, that pick still stops the page following the system. */
let pickedNow = false;

/** Keeps the pick for the next visit. Without storage the pick lasts until the page closes. */
function remember(theme: Theme) {
  pickedNow = true;
  try { localStorage.setItem(storageKey, theme); } catch { /* storage unavailable: the pick lasts this visit */ }
}

/** The page's current mode. Everything that behaves differently in Space reads it here. */
export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'space' ? 'space' : 'light';
}

/** The picture that shows the page's old mode over the new one while the light changes, if there is one now. */
let pageLight: PageLight | undefined;

/** What an eclipse asks of the canvas now, if anything: its sky to stand still, or its cards to go to their anchors. */
let asks: 'stillness' | 'anchors' | undefined;

function ask(next: typeof asks) {
  if (next === asks) return;
  asks = next;
  announceEclipse();
}

/**
 * Whether the sky and all that moves with it have to stand still for the
 * eclipse: on the way to Space mode until the moon has landed, so no frame of
 * it is lost to them, and while the page's light changes, when one of the two
 * modes shows in a still picture. `infergo:eclipse` on document says that this
 * or `leavingSpace` may have changed.
 */
export const skyHeld = () => asks === 'stillness' || pageLight !== undefined;

/** Whether the floating cards have to go to their anchors, where the Corpo mode that comes next draws them. */
export const leavingSpace = () => asks === 'anchors';

const announceEclipse = () => document.dispatchEvent(new CustomEvent('infergo:eclipse', { bubbles: true }));

// Sets the mode at once, unless the page is in it. Controls and nodes have
// their own short colour transitions; they are held off while the mode flips
// (`.switching-theme` in eclipse.css), so nothing fades through grey.
function apply(theme: Theme) {
  const root = document.documentElement;
  if (root.dataset.theme === theme) return;
  root.classList.add('switching-theme');
  root.dataset.theme = theme;
  void document.body.offsetWidth; // computes every style with transitions off
  root.classList.remove('switching-theme');
  document.dispatchEvent(new CustomEvent<ThemeDetail>('infergo:theme', { bubbles: true, detail: { theme } }));
}

/** Sets the mode before the page shows, and follows the system's preference, at once, while the user has not picked one. */
export function installTheme() {
  const system = matchMedia('(prefers-color-scheme: dark)');
  apply(picked() ?? (system.matches ? 'space' : 'light'));
  system.addEventListener('change', () => { if (!pickedNow && !picked()) apply(system.matches ? 'space' : 'light'); });
}

/**
 * Makes `button` the switch between Corpo and Space mode: `aria-pressed` is
 * true in Space mode, and a press picks the other mode, remembers it, and
 * plays the eclipse, or changes at once under reduced motion.
 */
export function bindThemeButton(button: HTMLButtonElement) {
  const draw = drawSwitch(button);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const shade = h('div', { class: 'eclipse-shade' });
  /** The mode picked last, which the button names. The page follows it. */
  let target = currentTheme();
  let flight: Flight | undefined;
  let frame: number | undefined;

  const label = () => {
    button.setAttribute('aria-pressed', String(target === 'space'));
    button.dataset.tip = `${themeName[target]}. Press for ${themeName[other(target)]}`;
  };

  /** Draws the switch at rest in `target`. */
  const rest = () => {
    const lit = target === 'light' ? 1 : 0;
    draw(eclipseAt(target, eclipseEnd[target]), { track: [lit, lit, lit], thumb: lit });
  };

  /** Takes the picture of the old mode away. */
  const dropPicture = () => {
    if (!pageLight) return;
    pageLight.drop();
    pageLight = undefined;
    announceEclipse();
  };

  /** Ends the eclipse now, wherever it is, with everything as `target` has it. */
  const settle = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = flight = undefined;
    apply(target);
    dropPicture();
    shade.remove();
    rest();
    ask(undefined);
  };

  /** Shows the moment `flight` is at, `elapsed` ms after the last one shown. */
  const show = ({ to, ms }: Flight, elapsed: number) => {
    const now = eclipseAt(to, ms);
    ask(target === 'space' ? 'stillness' : to === 'space' || ms >= cardsHome ? 'anchors' : undefined);
    // Once its light is to change, the live page switches to `target` under a picture of the mode it was in. That
    // picture serves both ways and stays until the eclipse lands, transparent or not: taking one away costs a frame
    // or two, which nobody sees at rest. Only one the browser dropped, or one that has faded, makes room for another.
    const leaving = currentTheme() !== target;
    if (pageLight?.gone || (pageLight?.faded && leaving)) dropPicture();
    if (!pageLight && leaving && (to === target ? ms >= lightChange[to].start : ms <= lightChange[to].end)) {
      pageLight = new PageLight(currentTheme(), button, () => apply(target));
    }
    pageLight?.show(now.reach, elapsed);
    shade.style.opacity = currentTheme() === 'space' ? String(now.dim) : '0';
    // The switch is as light as the page shows itself around it. The thumb's glass darkens a little ahead of the track.
    const lightAt = (reach: number, distance: number) => pageLight?.lightAt(reach, distance) ?? (currentTheme() === 'light' ? 1 : 0);
    const end = lightAt(now.reach, halfWidth(button.getBoundingClientRect()));
    draw(now, { track: [end, lightAt(now.reach, 0), end], thumb: lightAt(now.reach - 0.08, 0) });
  };

  const run = (last: number) => {
    frame = requestAnimationFrame(time => {
      if (!flight) return;
      const elapsed = Math.min(longestStep, Math.max(0, time - last));
      flight = advance(flight, target, elapsed);
      show(flight, elapsed);
      if (landed(flight, target)) settle();
      else run(time);
    });
  };

  label();
  rest();
  button.addEventListener('click', () => {
    target = other(target);
    remember(target);
    label();
    if (reduced.matches || !canTakePictures() || document.hidden) { settle(); return; }
    if (flight) return; // the clock turns round
    flight = { to: target, ms: 0, speed: 1 };
    document.body.append(shade);
    show(flight, 0);
    run(performance.now());
  });
  // The system changed the mode while none was picked: there is no press to play the eclipse for.
  document.addEventListener('infergo:theme', () => {
    if (flight) return;
    target = currentTheme();
    label();
    rest();
  });
  reduced.addEventListener('change', () => { if (flight && reduced.matches) settle(); });
  document.addEventListener('visibilitychange', () => { if (flight && document.hidden) settle(); });
}
