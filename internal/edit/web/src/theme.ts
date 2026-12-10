// Light and Space mode. main.ts calls installTheme() before anything mounts
// and bindThemeButton() for the top bar toggle. The mode is
// `document.documentElement.dataset.theme`, always 'light' or 'space'; every
// change dispatches `infergo:theme` on document with `detail: { theme }`.
// A first visit follows prefers-color-scheme, and keeps following it until the
// user picks a mode with the button; the pick is kept in localStorage.
import { icon } from './icons';

export type Theme = 'light' | 'space';

export type ThemeDetail = { theme: Theme };

const storageKey = 'infergo.theme';

/** How long the reveal from the button runs when the mode changes. */
const revealMs = 400;

/** The mode the page is in or switching to. A view transition applies the change a moment later, so a quick second press reads this. */
let target: Theme = 'light';

/** The mode the user picked with the button, if any. Storage may be unavailable (private windows, blocked site data); then nothing was picked. */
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

// Sets the mode at once. Controls and nodes have their own short colour
// transitions; they are held off while the mode flips (`.switching-theme` in
// shell.css), so nothing fades through grey inside the reveal.
function apply(theme: Theme) {
  const root = document.documentElement;
  root.classList.add('switching-theme');
  root.dataset.theme = theme;
  void document.body.offsetWidth; // computes every style with transitions off
  root.classList.remove('switching-theme');
  document.dispatchEvent(new CustomEvent<ThemeDetail>('infergo:theme', { bubbles: true, detail: { theme } }));
}

/**
 * Switches the mode. Where the View Transitions API exists and motion is not
 * reduced, the new mode is revealed once, in a circle that grows from `origin`
 * (the button) over at most 400 ms; otherwise the switch is instant.
 */
function switchTo(theme: Theme, origin?: Element) {
  if (theme === target) return;
  target = theme;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || typeof document.startViewTransition !== 'function') {
    apply(theme);
    return;
  }
  const transition = document.startViewTransition(() => apply(theme));
  const box = origin?.getBoundingClientRect();
  const x = box ? box.left + box.width / 2 : innerWidth / 2;
  const y = box ? box.top + box.height / 2 : 0;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  void transition.ready.then(() => {
    document.documentElement.animate(
      { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: revealMs, easing: getComputedStyle(document.documentElement).getPropertyValue('--ease').trim(), pseudoElement: '::view-transition-new(root)' },
    );
  }, (reason: unknown) => {
    // A switch made while another is still revealing skips the first reveal; the mode itself has changed.
    if (!(reason instanceof DOMException && reason.name === 'AbortError')) throw reason;
  });
}

/** Sets the mode before the page shows, and follows the system's preference while the user has not picked one. */
export function installTheme() {
  const system = matchMedia('(prefers-color-scheme: dark)');
  target = picked() ?? (system.matches ? 'space' : 'light');
  apply(target);
  system.addEventListener('change', () => { if (!pickedNow && !picked()) switchTo(system.matches ? 'space' : 'light'); });
}

/**
 * Makes `button` the Light / Space toggle: `aria-pressed` is true in Space
 * mode, its icon shows the current mode (a sun or a moon with a star), and a
 * press switches the mode and remembers the pick.
 */
export function bindThemeButton(button: HTMLButtonElement) {
  const draw = () => {
    const space = currentTheme() === 'space';
    button.setAttribute('aria-pressed', String(space));
    button.dataset.tip = space ? 'Switch to Light mode' : 'Switch to Space mode';
    button.replaceChildren(icon(space ? 'moon-star' : 'sun'));
  };
  draw();
  document.addEventListener('infergo:theme', draw);
  button.addEventListener('click', () => {
    const next: Theme = target === 'space' ? 'light' : 'space';
    remember(next);
    switchTo(next, button);
  });
}
