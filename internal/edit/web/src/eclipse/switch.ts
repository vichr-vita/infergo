// The switch between Corpo and Space mode, drawn in the button of the top bar:
// a glass track with a thumb that carries the sun or the moon, and the other
// one in outline at the far end. `drawSwitch(button)` puts the drawing into
// the button once and returns the function that shows one moment of the
// eclipse (timeline.ts), lit as the page is there. The colours are tokens
// (`--eclipse-*`), set by class in eclipse.css.
//
// The view box is 232 by 100: a hundred units are the switch's height. The
// icons are larger against the thumb than in the reference, `iconSize` times,
// because the switch is a fifteenth of its size on screen; all their
// proportions to each other are kept, except that eclipse.css keeps every line
// about a pixel wide on a screen that has no finer ones.
import { round, setAttributes, svg } from '../graph/paint';
import { occluderAngle, type Eclipse } from './timeline';

/** The switch's size in units of its view box. */
export const switchBox = { width: 232, height: 100 };

/** Where the thumb rests in Corpo mode, how far it is to its rest in Space mode, and its size. */
const thumb = { x: 60.3, travel: 111.4, width: 108, height: 89 };

/** Turns a length of the timeline, a share of the switch's height, into units of an icon. */
const iconSize = 160;

/** The width of the ring on a screen fine enough for it: 7% of its radius, as in the reference. */
const ringWidth = 1.7;

/** The moon's radius, and the ring's before the ring's own width. */
const moonSize = 0.141 * iconSize;

/** Where the light catches the rim of the thumb's glass at rest and in totality: where its straight edges meet the curves at the upper left and, brighter, at the lower right. */
const sparks = [{ x: -20, y: -41.6, size: 0.6 }, { x: 18, y: 41.6, size: 1 }];

/** How lit the page is at the track's left end, its middle, and its right end, and how lit the thumb's glass is: 1 in Corpo mode, 0 in Space mode. */
export type Light = { track: readonly [number, number, number]; thumb: number };

const radians = (degrees: number) => degrees * Math.PI / 180;

/** Eight rays from `inner` to `outer`, evenly spaced around the middle, as a path. */
function rays(inner: number, outer: number): string {
  if (outer <= inner) return '';
  return Array.from({ length: 8 }, (_, index) => {
    const x = Math.cos(index * Math.PI / 4), y = Math.sin(index * Math.PI / 4);
    return `M${round(x * inner)} ${round(y * inner)}L${round(x * outer)} ${round(y * outer)}`;
  }).join('');
}

/** A gradient whose stops eclipse.css colours: `.stop-0`, `.stop-1`, and so on, at `offsets`. */
function gradient(kind: 'linearGradient' | 'radialGradient', id: string, geometry: Record<string, string | number>, offsets: readonly number[]) {
  const element = svg(kind, { id, gradientUnits: 'userSpaceOnUse', ...geometry });
  element.append(...offsets.map((offset, index) => svg('stop', { offset, class: `stop-${index}` })));
  return element;
}

/** An SVG group with `children`. */
function group(className: string | undefined, ...children: SVGElement[]): SVGGElement {
  const element = svg('g', { class: className });
  element.append(...children);
  return element;
}

/** A pill `width` by `height` around the middle of its group, `inset` units smaller on every side. */
const pill = (className: string, width: number, height: number, inset = 0) => svg('rect', {
  class: className, x: inset - width / 2, y: inset - height / 2, width: width - 2 * inset, height: height - 2 * inset, rx: height / 2 - inset,
});

/** The sparks on the thumb's rim, flat along it. */
const sparkle = () => sparks.map(({ x, y, size }) => svg('circle', { class: 'eclipse-spark', r: 12, transform: `translate(${x} ${y}) rotate(-8) scale(${size} ${size * 0.24})` }));

/** Draws the switch into `button` and returns the function that shows a moment of the eclipse in it. */
export function drawSwitch(button: HTMLButtonElement): (now: Eclipse, light: Light) => void {
  const { width, height } = switchBox;
  const trackLight = gradient('linearGradient', 'eclipse-track-day', { x1: -width / 2, y1: 0, x2: width / 2, y2: 0 }, [0, 0.5, 1]);
  const occluder = svg('circle', { fill: '#000' });
  const mask = svg('mask', { id: 'eclipse-crescent', maskUnits: 'userSpaceOnUse', x: -40, y: -40, width: 80, height: 80 });
  mask.append(svg('rect', { x: -40, y: -40, width: 80, height: 80, fill: '#fff' }), occluder);
  const defs = svg('defs');
  defs.append(
    trackLight, mask,
    gradient('linearGradient', 'eclipse-thumb-day', { x1: -20, y1: -44, x2: 20, y2: 44 }, [0, 1]),
    gradient('radialGradient', 'eclipse-thumb-night', { cx: 2, cy: 2, r: 62 }, [0.35, 0.72, 1]),
    gradient('linearGradient', 'eclipse-sheen', { x1: -30, y1: -40, x2: 34, y2: 40 }, [0, 0.32, 0.72, 1]),
    gradient('linearGradient', 'eclipse-rim', { x1: -25, y1: -44, x2: 25, y2: 44 }, [0, 0.13, 0.27, 0.42, 0.66, 0.82, 0.92, 1]),
    gradient('radialGradient', 'eclipse-bend', { cx: 34, cy: 33, r: 36 }, [0, 0.5, 1]),
    gradient('radialGradient', 'eclipse-spark', { cx: 0, cy: 0, r: 12 }, [0, 0.3, 1]),
    gradient('linearGradient', 'eclipse-ring', { x1: 24, y1: -10, x2: -24, y2: 10 }, [0, 0.35, 0.7, 1]),
    gradient('radialGradient', 'eclipse-glow', { cx: 0, cy: 0, r: 44 }, [0.5, 0.62, 0.8, 1]),
    gradient('radialGradient', 'eclipse-glint', { cx: 0, cy: 0, r: 18 }, [0, 0.15, 0.3, 0.55, 1]),
    gradient('radialGradient', 'eclipse-shimmer', { cx: 0, cy: 0, r: moonSize }, [0.48, 0.78, 0.9, 1]),
    gradient('radialGradient', 'eclipse-shimmer-ends', { cx: 0, cy: 0, r: 1, gradientTransform: `translate(${0.7 * moonSize} 0) scale(${0.6 * moonSize} ${1.1 * moonSize})` }, [0.35, 0.7, 1]),
  );

  // The outline icons at the two ends, in the reference's proportions: a ring with rays, and a moon cut by a smaller circle.
  const idleSun = group('eclipse-idle-sun', svg('circle', { r: 0.0455 * iconSize }), svg('path', { d: rays(0.078 * iconSize, 0.1 * iconSize) }));
  const idleMoon = group('eclipse-idle-moon', svg('path', { d: moonOutline(0.102 * iconSize, 0.0616 * iconSize, { x: 0.049 * iconSize, y: -0.0445 * iconSize }) }));

  const shadow = pill('eclipse-shadow', thumb.width + 5, thumb.height + 3);
  const day = group('eclipse-day', pill('eclipse-thumb', thumb.width, thumb.height, 1), pill('eclipse-bevel', thumb.width, thumb.height, 4), pill('eclipse-edge', thumb.width, thumb.height, 1));
  const flash = group('eclipse-flash', pill('eclipse-edge', thumb.width, thumb.height, 1.4), ...sparkle());
  const glass = group(undefined,
    group('eclipse-night', pill('eclipse-thumb', thumb.width, thumb.height, 1), pill('eclipse-sheen', thumb.width, thumb.height, 1), pill('eclipse-bend', thumb.width, thumb.height, 3), pill('eclipse-edge', thumb.width, thumb.height, 1.2), ...sparkle()), day, flash);

  const glow = svg('circle', { class: 'eclipse-glow', r: 44 });
  const darkRays = svg('path', { class: 'eclipse-rays' }), goldRays = svg('path', { class: 'eclipse-rays eclipse-gold' });
  const disc = svg('circle', { class: 'eclipse-disc' }), sunlitDisc = svg('circle', { class: 'eclipse-sunlit' });
  const moon = svg('circle', { class: 'eclipse-moon' }), warmth = svg('circle', { class: 'eclipse-warmth' });
  const crescent = group(undefined, moon, warmth);
  crescent.setAttribute('mask', 'url(#eclipse-crescent)');
  // The shimmer is a band just inside the moon's outer edge, drawn at the right of its circle, where its ends fade out, and turned to its place.
  const ends = svg('mask', { id: 'eclipse-shimmer-band', maskUnits: 'userSpaceOnUse', x: 0, y: -moonSize, width: moonSize, height: 2 * moonSize });
  ends.append(svg('rect', { x: 0, y: -moonSize, width: moonSize, height: 2 * moonSize, fill: 'url(#eclipse-shimmer-ends)' }));
  defs.append(ends);
  const shimmer = svg('circle', { class: 'eclipse-shimmer', r: moonSize, mask: 'url(#eclipse-shimmer-band)' });
  const shimmerCut = group(undefined, shimmer);
  shimmerCut.setAttribute('mask', 'url(#eclipse-crescent)');
  const ring = svg('circle', { class: 'eclipse-ring' }), glint = svg('circle', { class: 'eclipse-glint', r: 18 });
  const icon = group(undefined, glow, darkRays, goldRays, disc, sunlitDisc, crescent, shimmerCut, ring, glint);

  const track = group(undefined, pill('eclipse-track', width, height, 1.4), pill('eclipse-track-day', width, height, 1.4));
  const trackEdges = group(undefined, pill('eclipse-track-edge', width, height, 1.4), pill('eclipse-track-edge eclipse-track-edge-day', width, height, 1.4));
  for (const part of [track, trackEdges]) part.setAttribute('transform', `translate(${width / 2} ${height / 2})`);
  const moving = group(undefined, shadow, glass, icon);

  const drawing = svg('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true', focusable: 'false', class: 'eclipse-drawing' });
  drawing.append(defs, track, trackEdges, idleSun, idleMoon, moving);
  button.replaceChildren(drawing);

  const at = (x: number, scale: number) => `translate(${round(x)} ${height / 2}) scale(${Math.round(scale * 1000) / 1000})`;
  const opacity = (value: number) => Math.round(value * 1000) / 1000;

  return (now, light) => {
    const units = Object.fromEntries(Object.entries(now).map(([name, value]) => [name, value * iconSize])) as Eclipse;

    [...trackLight.children].forEach((stop, index) => setAttributes(stop, { 'stop-opacity': opacity(light.track[index] ?? 0) }));
    setAttributes(trackEdges.lastElementChild!, { opacity: opacity(light.track[1]) });
    setAttributes(idleSun, { transform: at(thumb.x, now.idleSunScale), opacity: opacity(now.idleSun) });
    setAttributes(idleMoon, { transform: at(thumb.x + thumb.travel, now.idleMoonScale), opacity: opacity(now.idleMoon) });

    // The thumb swells half as much in height as in width, and dips the same in both.
    const swell = now.thumbWidth - 1;
    setAttributes(moving, { transform: at(thumb.x + thumb.travel * now.travel, 1) });
    setAttributes(glass, { transform: `scale(${Math.round(now.thumbWidth * 1000) / 1000} ${Math.round((1 + (swell > 0 ? swell / 2 : swell)) * 1000) / 1000})` });
    setAttributes(day, { opacity: opacity(light.thumb) });
    setAttributes(shadow, { opacity: opacity(light.thumb) });
    setAttributes(flash, { opacity: opacity(now.rimFlash) });
    setAttributes(icon, { transform: `scale(${Math.round(now.iconScale * 1000) / 1000})` });

    // The sun and its rays. Round caps reach half a line's width past a ray's ends. Gold runs down each from its tip. It
    // shows in the dark only, and the dark ray in the light only, so the sun stands out also when the page changes early.
    const gilt = Math.min(Math.max(now.gilt, 1 - 4 * light.thumb), 4 * (1 - light.thumb));
    const cap = 0.011 * iconSize;
    const inner = units.rayInner + cap, outer = units.rayOuter - cap, front = outer - (outer - inner) * gilt;
    setAttributes(darkRays, { d: gilt < 1 ? rays(inner, outer) : '' });
    setAttributes(goldRays, { d: gilt > 0 ? rays(front, outer) : '' });
    setAttributes(disc, { r: round(units.disc), opacity: opacity(now.discShade) });
    setAttributes(sunlitDisc, { r: round(units.disc), opacity: opacity(now.discShade * light.thumb) });

    // Totality.
    const ringRadius = units.disc + 0.005 * iconSize;
    setAttributes(ring, { r: round(ringRadius), opacity: opacity(now.ring) });
    setAttributes(glow, { opacity: opacity(now.glow) });
    const place = (degrees: number, radius: number, scale: number) =>
      `translate(${round(radius * Math.cos(radians(degrees)))} ${round(-radius * Math.sin(radians(degrees)))}) scale(${round(scale)})`;
    setAttributes(glint, { transform: place(now.glintAngle, ringRadius, 0.45 + 0.3 * now.glint), opacity: opacity(now.glint) });

    // The moon: as wide as the ring while the ring shows, so the one grows out of the other.
    const moonRadius = moonSize + (0.005 * iconSize + ringWidth / 2) * now.ring;
    setAttributes(moon, { r: round(moonRadius), opacity: opacity(now.moon) });
    setAttributes(warmth, { r: round(moonRadius), opacity: opacity(now.moon * now.moonWarmth) });
    setAttributes(occluder, { r: round(units.occluderRadius), transform: place(occluderAngle, units.occluderOffset, 1) });
    setAttributes(shimmer, { transform: `rotate(${-round(now.shimmerAngle)})`, opacity: opacity(now.shimmer) });
  };
}

/** The outline of a moon: a circle of `radius` around the middle, cut by one of `cut` around `centre`. */
function moonOutline(radius: number, cut: number, centre: { x: number; y: number }): string {
  const distance = Math.hypot(centre.x, centre.y), along = (radius ** 2 - cut ** 2 + distance ** 2) / (2 * distance), half = Math.sqrt(radius ** 2 - along ** 2);
  const x = centre.x / distance, y = centre.y / distance;
  const upper = { x: round(x * along + y * half), y: round(y * along - x * half) }, lower = { x: round(x * along - y * half), y: round(y * along + x * half) };
  return `M${upper.x} ${upper.y}A${round(radius)} ${round(radius)} 0 1 0 ${lower.x} ${lower.y}A${round(cut)} ${round(cut)} 0 0 1 ${upper.x} ${upper.y}Z`;
}
