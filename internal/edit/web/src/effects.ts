// The Space mode effects the author can turn down in Settings (settings.ts):
// the float of the cards, the wave through the wires, the dust under the
// nodes, the flashlight on the nearest wire, and the twinkle of the sky. Each
// costs a little CPU or GPU while the editor is left alone or the pointer
// moves, and the defaults are the full show.
//
// The choices live in this one module. Every effect reads `effects()` when it
// decides what to do, and listens for `infergo:effects` on document to change
// course at once, as they all do for `infergo:theme` (theme.ts). The choices
// only ever take motion away: Light mode and prefers-reduced-motion still
// turn the effects off whatever they say.
//
// They are kept per browser in localStorage. Storage may be missing, blocked,
// or hold something written by hand or by an older page, so every value read
// back is checked against `effectChoices`, and one that is not a choice falls
// back to its default.

/** What each effect can be set to. */
export type Effects = {
  /** The float of the cards: on the compositor every frame, on the sky's beat three times a second, or not at all. */
  float: 'off' | 'stepped' | 'smooth';
  /** Whether a wave of light runs through the wires. */
  wave: boolean;
  /** Seconds between the start of one wave and the start of the next, whether or not the last has finished. */
  waveInterval: 5 | 15 | 30 | 60;
  /** How many times faster than its own pace the wave crosses the graph. */
  waveSpeed: 1 | 2 | 4;
  /** Times a second the wave's lights move. */
  waveRate: 20 | 30 | 60;
  /** Whether nodes float on a cloud of dust with motes in it. */
  dust: boolean;
  /** Whether the pointer lights the nearest wire. */
  flashlight: boolean;
  /** Whether stars twinkle and shooting stars cross the sky. */
  twinkle: boolean;
};

/** Every choice each effect offers, in the order Settings shows them. */
export const effectChoices: { readonly [Key in keyof Effects]: readonly Effects[Key][] } = {
  float: ['off', 'stepped', 'smooth'],
  wave: [true, false],
  waveInterval: [5, 15, 30, 60],
  waveSpeed: [1, 2, 4],
  waveRate: [20, 30, 60],
  dust: [true, false],
  flashlight: [true, false],
  twinkle: [true, false],
};

export type EffectKey = keyof Effects;

/** The full show, as the effects were before they could be chosen. */
export const defaultEffects: Readonly<Effects> = Object.freeze({
  float: 'smooth', wave: true, waveInterval: 5, waveSpeed: 1, waveRate: 30, dust: true, flashlight: true, twinkle: true,
});

/** Whether `value` is one of the choices of effect `key`. */
export function isChoice<Key extends EffectKey>(key: Key, value: unknown): value is Effects[Key] {
  const choices: readonly unknown[] = effectChoices[key];
  return choices.includes(value);
}

/** Sets effect `key` of `effects` to `value` if it is one of its choices. */
function keep<Key extends EffectKey>(effects: Effects, key: Key, value: unknown) {
  if (isChoice(key, value)) effects[key] = value;
}

const effectKeys = Object.keys(effectChoices) as EffectKey[];

/**
 * The effects kept as `raw`, the JSON `saveEffects` writes: each value that is
 * one of its effect's choices, and the default for any other or a missing one.
 * Anything that is not a JSON object gives the defaults.
 */
export function parseEffects(raw: string | null): Effects {
  let stored: unknown;
  try { stored = raw === null ? undefined : JSON.parse(raw); } catch { stored = undefined; }
  const effects: Effects = { ...defaultEffects };
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return effects;
  for (const key of effectKeys) keep(effects, key, (stored as Record<string, unknown>)[key]);
  return effects;
}

export const storageKey = 'infergo.effects';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The effects kept in `storage`, or the defaults when it holds none or cannot be read. */
export function loadEffects(storage: Store | undefined): Effects {
  try { return parseEffects(storage?.getItem(storageKey) ?? null); } catch { return { ...defaultEffects }; }
}

/**
 * Keeps `effects` in `storage`: only the ones that differ from the defaults,
 * so a default that changes later reaches everyone who never picked. Returns
 * false when storage is missing or refuses the write.
 */
export function saveEffects(storage: Store | undefined, effects: Effects): boolean {
  if (!storage) return false;
  const picked = Object.fromEntries(effectKeys.filter(key => effects[key] !== defaultEffects[key]).map(key => [key, effects[key]]));
  try {
    if (Object.keys(picked).length) storage.setItem(storageKey, JSON.stringify(picked));
    else storage.removeItem(storageKey);
    return true;
  } catch {
    return false;
  }
}

/** The page's localStorage, or undefined where reading even that throws (blocked site data). */
function pageStorage(): Store | undefined {
  try { return globalThis.localStorage; } catch { return undefined; }
}

let current: Effects | undefined;

/** The effects chosen now. Every Space mode effect reads them here. */
export function effects(): Readonly<Effects> {
  return current ??= loadEffects(pageStorage());
}

/**
 * Changes some effects, keeps them for the next visit (where storage allows;
 * otherwise the change lasts until the page closes), and dispatches
 * `infergo:effects` on document so every effect follows at once.
 */
export function setEffects(change: Partial<Effects>) {
  const next = { ...effects(), ...change };
  if (effectKeys.every(key => next[key] === current?.[key])) return;
  current = next;
  saveEffects(pageStorage(), next);
  document.dispatchEvent(new CustomEvent('infergo:effects'));
}

/** Puts every effect back to its default. */
export function resetEffects() {
  setEffects(defaultEffects);
}
