// The page's icons: Lucide (ISC), the set T3 Code uses, and two drawn here in
// its style for the struct and slice kinds. Each icon is imported by name so
// the bundle carries only the ones listed here. To use a new icon, add its
// import and its entry below; DESIGN.md says where each one belongs. The keys
// are the names this page uses; Lucide has renamed some of its own.
import {
  ArrowRight, Circle, CircleDashed, Clock, CodeXml, CircleCheck, Copy, CircleDot, CircleExclamationPoint, EyeOff, FileCode2, Files, Flag, Focus, FoldVertical, Hash, Info, Keyboard, KeyRound, Lambda, Lock, LogIn,
  Maximize, Maximize2, Minimize2, Minus, MoonStar, Pencil, SquareArrowOutUpRight, Plus, Redo2, RotateCcw, RotateCcwClock, Search, Settings, Shapes, SquareCheck, SquareFunction, SquarePen, Sun, Type, Trash, TriangleExclamationPoint, Undo2, WifiOff, Workflow, X,
} from 'lucide';

type IconNode = readonly (readonly [tag: string, attributes: Record<string, string | number | undefined>])[];

/** `{…}`: braces drawn narrower than Lucide's `braces`, with three dots spaced to stay apart at 14 px on a 1x screen. The struct icon. */
const BracesDots: IconNode = [
  ['path', { d: 'M6 3H5a1.5 1.5 0 0 0-1.5 1.5v5c0 1.2-.8 2.5-2 2.5 1.2 0 2 1.3 2 2.5v5A1.5 1.5 0 0 0 5 21h1' }],
  ['path', { d: 'M18 21h1a1.5 1.5 0 0 0 1.5-1.5v-5c0-1.2.8-2.5 2-2.5-1.2 0-2-1.3-2-2.5v-5A1.5 1.5 0 0 0 19 3h-1' }],
  ...[7.5, 12, 16.5].map(cx => ['circle', { cx, cy: 12, r: 1.4, fill: 'currentColor', stroke: 'none' }] as const),
];

/**
 * `[≡]`: square brackets with long arms and mitred corners, around three short
 * lines, so a list never reads as the dots of `{…}`. The slice icon.
 */
const BracketsLines: IconNode = [
  ['path', { d: 'M7 3H3v18h4', 'stroke-linejoin': 'miter' }],
  ['path', { d: 'M17 3h4v18h-4', 'stroke-linejoin': 'miter' }],
  ['path', { d: 'M9.5 7h5M9.5 12h5M9.5 17h5' }],
];

const icons = {
  'braces-dots': BracesDots, 'brackets-lines': BracketsLines, clock: Clock, hash: Hash, 'key-round': KeyRound, lambda: Lambda, shapes: Shapes, 'square-check': SquareCheck, type: Type,
  'arrow-right': ArrowRight, circle: Circle, code: CodeXml, copy: Copy, 'eye-off': EyeOff, 'file-code-2': FileCode2, files: Files, focus: Focus, 'fold-vertical': FoldVertical, info: Info, lock: Lock,
  'circle-alert': CircleExclamationPoint, 'circle-check': CircleCheck, 'circle-dashed': CircleDashed, 'circle-dot': CircleDot, flag: Flag,
  history: RotateCcwClock, keyboard: Keyboard, 'log-in': LogIn, maximize: Maximize, 'maximize-2': Maximize2, 'minimize-2': Minimize2, minus: Minus, 'moon-star': MoonStar, pencil: Pencil,
  plus: Plus, 'redo-2': Redo2, 'rotate-ccw': RotateCcw, settings: Settings, 'square-arrow-out-up-right': SquareArrowOutUpRight, search: Search, 'square-function': SquareFunction, 'square-pen': SquarePen,
  sun: Sun, trash: Trash, 'triangle-alert': TriangleExclamationPoint, 'undo-2': Undo2, 'wifi-off': WifiOff, workflow: Workflow, x: X,
} satisfies Record<string, IconNode>;

export type IconName = keyof typeof icons;

const svgNamespace = 'http://www.w3.org/2000/svg';

/**
 * Builds one icon as an inline SVG, 16 px unless `size` says otherwise. It is
 * drawn in currentColor and hidden from assistive technology, so the control
 * around it carries the accessible name.
 */
export function icon(name: IconName, size = 16): SVGSVGElement {
  const svg = document.createElementNS(svgNamespace, 'svg');
  const attributes = {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: `icon icon-${name}`,
  };
  for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, String(value));
  for (const [tag, nodeAttributes] of icons[name]) {
    const child = document.createElementNS(svgNamespace, tag);
    for (const [key, value] of Object.entries(nodeAttributes)) if (value !== undefined) child.setAttribute(key, String(value));
    svg.append(child);
  }
  return svg;
}
