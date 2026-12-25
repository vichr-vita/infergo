// The eclipse between Corpo and Space mode, as a function of time. Pure: it
// knows no DOM. `eclipseAt(to, ms)` says how everything looks `ms` after the
// press that switches to `to`: the thumb and its icon (switch.ts draws them)
// and the light on the page (pagelight.ts). The two directions have keyframes
// of their own, because the way back is no mirror of the way there. `advance`
// moves the clock (theme.ts), also backwards, when a press turns the eclipse
// round.
//
// The keyframes were measured on a reference film, frame by frame: each is
// [milliseconds after the press, value]. Lengths are shares of the switch's
// height. To make the whole eclipse faster or slower, change
// `eclipseTimeScale` and nothing else.
import type { Theme } from '../theme';

/** How long the eclipse takes against its keyframes: 1 is the reference's own pace, about 4.3 s, and 0.5 is twice as fast. */
export const eclipseTimeScale = 1;

type Keyframes = readonly (readonly [ms: number, value: number])[];

/** Everything that moves, for one direction. DESIGN.md, "The eclipse", tells the story. */
type Tracks = Record<
  // The thumb: 0 at the sun's end of the track, 1 at the moon's; its width and the icon's size against rest.
  | 'travel' | 'thumbWidth' | 'iconScale'
  // The sun: its disc, the ends of its rays, how far gold has run down them from the tip, and how much of the dark disc shows.
  | 'disc' | 'rayInner' | 'rayOuter' | 'gilt' | 'discShade'
  // Totality: the ring, the warm glow around it, and the glint on it, with its place in degrees above horizontal.
  | 'ring' | 'glow' | 'glint' | 'glintAngle'
  // The moon: how much it shows, how warm it is, and the dark disc that cuts it, which leaves along `occluderAngle`.
  | 'moon' | 'moonWarmth' | 'occluderOffset' | 'occluderRadius'
  // A gold shimmer along the moon's edge, and its place in degrees; the rim's flash as the thumb lands.
  | 'shimmer' | 'shimmerAngle' | 'rimFlash'
  // The outline icon at the end the thumb is not at.
  | 'idleMoon' | 'idleMoonScale' | 'idleSun' | 'idleSunScale'
  // The page: how far its light reaches (see `lightAt`), and how much Space mode is dimmed.
  | 'reach' | 'dim',
  Keyframes
>;

/** The eclipse at one moment: the value of every track. */
export type Eclipse = Record<keyof Tracks, number>;

/** The dark disc leaves the moon, and comes back over it, along this line: degrees above horizontal, to the right. */
export const occluderAngle = 46;

const still = (value: number): Keyframes => [[0, value]];

const toSpace: Tracks = {
  travel: [[0, 0], [100, 0], [133, 0.002], [233, 0.007], [333, 0.017], [433, 0.031], [533, 0.05], [633, 0.071], [733, 0.09], [833, 0.117], [933, 0.145], [1033, 0.176], [1133, 0.209], [1233, 0.242], [1333, 0.278], [1433, 0.312], [1533, 0.342], [1633, 0.374], [1733, 0.403], [1833, 0.432], [1933, 0.454], [2000, 0.466], [2067, 0.477], [2133, 0.487], [2200, 0.494], [2267, 0.499], [2333, 0.507], [2400, 0.521], [2467, 0.535], [2533, 0.551], [2633, 0.58], [2733, 0.613], [2833, 0.65], [2933, 0.69], [3033, 0.731], [3133, 0.771], [3233, 0.811], [3333, 0.849], [3433, 0.882], [3533, 0.911], [3633, 0.936], [3733, 0.958], [3833, 0.975], [3933, 0.991], [4000, 1.003], [4067, 1.008], [4133, 1.007], [4200, 1.003], [4300, 1]],
  thumbWidth: [[0, 1], [100, 0.98], [150, 0.983], [233, 0.995], [333, 1.01], [533, 1.025], [833, 1.04], [1400, 1.047], [1833, 1.062], [2433, 1.063], [2933, 1.058], [3433, 1.046], [3933, 1.035], [4133, 1.012], [4300, 1]],
  iconScale: [[0, 1], [100, 0.975], [280, 1]],
  disc: [[0, 0.078], [867, 0.079], [1000, 0.084], [1200, 0.095], [1333, 0.105], [1467, 0.116], [1600, 0.126], [1667, 0.13], [1733, 0.133], [1800, 0.134], [1867, 0.137], [2000, 0.141]],
  rayInner: [[0, 0.105], [867, 0.105], [1200, 0.121], [1333, 0.13], [1467, 0.133], [1600, 0.126]],
  rayOuter: [[0, 0.159], [867, 0.159], [1200, 0.176], [1333, 0.186], [1467, 0.189], [1533, 0.187], [1600, 0.18], [1667, 0.17], [1733, 0.16], [1800, 0.152], [1867, 0.145], [1933, 0.13]],
  gilt: [[0, 0], [1520, 0], [1567, 0.35], [1600, 0.68], [1633, 1]],
  discShade: [[0, 1], [2867, 1], [3000, 0.4], [3133, 0]],
  ring: [[0, 0], [1580, 0], [1633, 0.12], [1667, 0.35], [1700, 0.6], [1733, 0.8], [1800, 1], [2600, 1], [2667, 0.9], [2733, 0.75], [2800, 0.6], [2867, 0.45], [2933, 0.25], [3000, 0.1], [3067, 0.03], [3133, 0]],
  glow: [[0, 0], [1600, 0], [1867, 0.6], [2000, 0.7], [2133, 0.85], [2300, 0.75], [2600, 0.7], [2867, 0.35], [3067, 0]],
  glint: [[0, 0], [1833, 0], [1900, 0.15], [1967, 0.4], [2067, 0.95], [2133, 1], [2167, 0.98], [2233, 0.75], [2300, 0.5], [2433, 0.22], [2600, 0]],
  glintAngle: [[0, 18], [1867, 18], [2000, 23], [2133, 28], [2300, 31], [2600, 39]],
  moon: [[0, 0], [2600, 0], [2667, 1]],
  moonWarmth: [[0, 1], [2667, 1], [2867, 0.5], [3033, 0]],
  occluderOffset: [[0, 0], [2600, 0], [2667, 0.006], [2800, 0.03], [2867, 0.041], [2933, 0.052], [3000, 0.062], [3067, 0.072], [3133, 0.081], [3267, 0.096], [3400, 0.106], [3533, 0.11]],
  occluderRadius: [[0, 0.141], [2600, 0.141], [2667, 0.136], [2800, 0.137], [2867, 0.136], [2933, 0.134], [3000, 0.131], [3067, 0.129], [3133, 0.127], [3267, 0.123], [3400, 0.12], [3533, 0.119]],
  shimmer: still(0),
  shimmerAngle: still(110),
  rimFlash: [[0, 0], [4000, 0], [4150, 1], [4300, 0]],
  idleMoon: [[0, 1], [600, 1], [733, 0.8], [867, 0.62], [1000, 0.45], [1133, 0.27], [1267, 0.1], [1400, 0]],
  idleMoonScale: [[0, 1], [600, 1], [867, 0.92], [1133, 0.84], [1400, 0.78]],
  idleSun: [[0, 0], [2930, 0], [3000, 0.07], [3133, 0.28], [3267, 0.45], [3467, 0.75], [3800, 1]],
  idleSunScale: [[0, 0.78], [2930, 0.78], [3267, 0.87], [3467, 0.94], [3800, 1]],
  reach: [[0, 1.32], [733, 1.32], [800, 1.199], [933, 0.959], [1067, 0.768], [1200, 0.573], [1333, 0.365], [1467, 0.144], [1600, -0.087], [1733, -0.301], [1800, -0.41], [1867, -0.51], [1933, -0.59], [2000, -0.66]],
  dim: [[0, 0.4], [2430, 0.4], [2533, 0.36], [2633, 0.31], [2733, 0.27], [2833, 0.233], [2933, 0.19], [3033, 0.144], [3133, 0.105], [3233, 0.07], [3333, 0.044], [3433, 0.017], [3533, 0]],
};

const toLight: Tracks = {
  travel: [[0, 1], [67, 1], [133, 0.998], [233, 0.989], [333, 0.973], [433, 0.951], [533, 0.924], [633, 0.893], [733, 0.861], [833, 0.826], [933, 0.79], [1033, 0.754], [1133, 0.719], [1233, 0.686], [1333, 0.653], [1433, 0.62], [1533, 0.59], [1633, 0.563], [1733, 0.541], [1833, 0.524], [1933, 0.512], [2033, 0.506], [2133, 0.502], [2233, 0.5], [2333, 0.499], [2433, 0.496], [2533, 0.494], [2633, 0.488], [2700, 0.481], [2767, 0.469], [2833, 0.454], [2933, 0.43], [3033, 0.397], [3133, 0.361], [3233, 0.321], [3333, 0.282], [3433, 0.24], [3533, 0.201], [3633, 0.162], [3733, 0.125], [3833, 0.092], [3933, 0.064], [4033, 0.04], [4133, 0.022], [4233, 0.006], [4300, -0.004], [4367, -0.009], [4433, -0.006], [4500, -0.002], [4567, 0]],
  thumbWidth: [[0, 1], [100, 0.98], [150, 0.985], [233, 1.01], [333, 1.028], [533, 1.044], [1033, 1.05], [1633, 1.057], [2600, 1.057], [2833, 1.06], [3233, 1.046], [3833, 1.03], [4233, 1.018], [4333, 1.003], [4433, 0.998], [4533, 1]],
  iconScale: [[0, 1], [100, 0.975], [280, 1]],
  disc: [[0, 0.141], [2700, 0.141], [2833, 0.139], [2900, 0.134], [3000, 0.13], [3067, 0.126], [3167, 0.12], [3300, 0.11], [3433, 0.099], [3567, 0.09], [3700, 0.083], [3900, 0.078]],
  rayInner: [[0, 0.126], [3000, 0.126], [3067, 0.13], [3100, 0.133], [3167, 0.135], [3300, 0.13], [3433, 0.122], [3567, 0.114], [3700, 0.109], [3900, 0.105]],
  rayOuter: [[0, 0.13], [2733, 0.13], [2767, 0.146], [2800, 0.15], [2833, 0.153], [2867, 0.158], [2900, 0.166], [2933, 0.172], [2967, 0.18], [3000, 0.185], [3067, 0.19], [3167, 0.191], [3300, 0.186], [3433, 0.177], [3567, 0.169], [3700, 0.163], [3900, 0.159]],
  gilt: [[0, 1], [2967, 1], [3000, 0.85], [3033, 0.5], [3067, 0.12], [3090, 0]],
  discShade: [[0, 0], [1433, 0], [1567, 0.6], [1700, 1]],
  ring: [[0, 0], [1433, 0], [1500, 0.06], [1567, 0.3], [1633, 0.45], [1700, 0.6], [1767, 0.8], [1867, 1], [2833, 1], [2867, 0.95], [2900, 0.75], [2933, 0.5], [2967, 0.3], [3000, 0.15], [3033, 0.05], [3067, 0]],
  glow: [[0, 0], [1500, 0], [1700, 0.45], [1900, 0.7], [2300, 0.8], [2500, 1], [2633, 0.8], [2867, 0.55], [3033, 0]],
  glint: [[0, 0], [1750, 0], [1867, 0.15], [1967, 0.28], [2100, 0.4], [2300, 0.55], [2433, 0.95], [2500, 1], [2567, 0.92], [2633, 0.5], [2733, 0.3], [2867, 0]],
  glintAngle: [[0, 41], [1767, 41], [2100, 38], [2300, 33], [2500, 29], [2633, 22], [2767, 17], [2867, 14]],
  moon: [[0, 1], [1833, 1], [1967, 0]],
  moonWarmth: [[0, 0], [1500, 0], [1733, 0.6], [1833, 1]],
  occluderOffset: [[0, 0.11], [900, 0.11], [1167, 0.098], [1300, 0.086], [1433, 0.07], [1500, 0.06], [1567, 0.05], [1633, 0.04], [1700, 0.029], [1800, 0.012], [1900, 0]],
  occluderRadius: [[0, 0.119], [900, 0.12], [1167, 0.122], [1300, 0.125], [1433, 0.13], [1500, 0.132], [1567, 0.134], [1633, 0.136], [1800, 0.137], [1900, 0.141]],
  shimmer: [[0, 0], [67, 0.8], [133, 1], [333, 1], [400, 0.8], [433, 0.5], [480, 0]],
  shimmerAngle: [[0, 110], [67, 145], [133, 175], [200, 200], [267, 232], [333, 265], [400, 300], [467, 340]],
  rimFlash: [[0, 0], [4300, 0], [4450, 1], [4600, 0]],
  idleMoon: [[0, 0], [3300, 0], [3367, 0.04], [3433, 0.15], [3567, 0.4], [3767, 0.7], [4033, 1]],
  idleMoonScale: [[0, 0.78], [3300, 0.78], [3567, 0.87], [3767, 0.94], [4033, 1]],
  idleSun: [[0, 1], [370, 1], [500, 0.9], [767, 0.55], [967, 0.25], [1100, 0.1], [1230, 0]],
  idleSunScale: [[0, 1], [370, 1], [767, 0.9], [1230, 0.78]],
  reach: [[0, -0.66], [2600, -0.66], [2700, -0.525], [2767, -0.443], [2833, -0.373], [2900, -0.283], [2967, -0.189], [3033, -0.084], [3100, 0.02], [3167, 0.121], [3300, 0.31], [3433, 0.48], [3567, 0.638], [3700, 0.791], [3833, 0.947], [3967, 1.123], [4033, 1.241], [4080, 1.32]],
  dim: [[0, 0], [500, 0], [733, 0.05], [933, 0.11], [1133, 0.17], [1333, 0.26], [1533, 0.34], [1733, 0.41], [1933, 0.48], [2033, 0.52], [2133, 0.56]],
};

const tracks: Record<Theme, Tracks> = { space: toSpace, light: toLight };

/** When the eclipse that switches to each mode is over, in the keyframes' milliseconds. */
export const eclipseEnd: Record<Theme, number> = { space: 4300, light: 4600 };

/**
 * When the page's light changes, in the keyframes' milliseconds: somewhat
 * longer than `reach` moves it, at both ends, so that the picture of the old
 * mode (pagelight.ts) is taken by then, whichever way the clock runs.
 */
export const lightChange: Record<Theme, { start: number; end: number }> = { space: { start: 480, end: 2100 }, light: { start: 2500, end: 4180 } };

/**
 * When the cards that float in Space mode start for their anchors on the way
 * to Corpo mode: at the near-stop of the eclipse, where nothing else moves,
 * and in time to be there for the picture of the page.
 */
export const cardsHome = 1900;

/** The value of `keyframes` at `ms`, on a smooth curve that never swings past a keyframe (monotone cubic interpolation, Fritsch and Carlson). */
function sample(keyframes: Keyframes, ms: number): number {
  const next = keyframes.findIndex(([at]) => at > ms);
  if (next === 0) return keyframes[0]![1];
  if (next === -1) return keyframes.at(-1)![1];
  const [from, a] = keyframes[next - 1]!, [until, b] = keyframes[next]!;
  const slope = (index: number) => {
    const before = keyframes[index - 1], at = keyframes[index]!, after = keyframes[index + 1];
    if (!before || !after) return 0;
    const left = (at[1] - before[1]) / (at[0] - before[0]), right = (after[1] - at[1]) / (after[0] - at[0]);
    return left * right <= 0 ? 0 : 2 * left * right / (left + right);
  };
  const span = until - from, x = (ms - from) / span;
  return a + (b - a) * x * x * (3 - 2 * x) + span * x * (1 - x) * (slope(next - 1) * (1 - x) - slope(next) * x);
}

/** How everything looks `ms` after the press that switches to `to`. Before 0 and past the end it is at rest. */
export function eclipseAt(to: Theme, ms: number): Eclipse {
  return Object.fromEntries(Object.entries(tracks[to]).map(([name, keyframes]) => [name, sample(keyframes, ms)])) as Eclipse;
}

/**
 * How light the page is (1 Corpo mode, 0 Space mode) at `distance` from the
 * switch while its light reaches `reach`. A distance of 0.64 is the corner of
 * the page farthest from the switch. The light falls off over twice that, so
 * the whole page is one gradient and no edge ever shows.
 */
export function lightAt(reach: number, distance: number): number {
  const t = Math.min(1, Math.max(0, (reach + 0.65 - distance) / 1.3));
  return t * t * (3 - 2 * t);
}

/** An eclipse under way: the mode it was started for, how far it is, and how fast and which way its clock runs (1 forwards, -1 back). */
export type Flight = { to: Theme; ms: number; speed: number };

/** How long the clock takes to turn round, so a press in mid-flight bends the motion instead of bouncing it. */
const turnMs = 240;

/** The flight `elapsed` real milliseconds later, on its way to `target`: forwards if it was started for it, else back to where it came from. */
export function advance(flight: Flight, target: Theme, elapsed: number): Flight {
  const wanted = flight.to === target ? 1 : -1;
  const change = 2 * elapsed / turnMs;
  const speed = flight.speed < wanted ? Math.min(wanted, flight.speed + change) : Math.max(wanted, flight.speed - change);
  const ms = flight.ms + speed * elapsed / eclipseTimeScale;
  return { to: flight.to, ms: Math.min(eclipseEnd[flight.to], Math.max(0, ms)), speed };
}

/** Whether the flight has reached the rest of `target`. */
export function landed(flight: Flight, target: Theme): boolean {
  return flight.ms === (flight.to === target ? eclipseEnd[flight.to] : 0);
}
