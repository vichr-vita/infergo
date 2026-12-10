// The page's icons: Lucide (ISC), the set T3 Code uses. Each icon is imported
// by name so the bundle carries only the ones listed here. To use a new icon,
// add its import and its entry below; DESIGN.md says where each one belongs.
// The keys are the names this page uses; Lucide has renamed some of its own.
import {
  ArrowRight, Circle, CodeXml, CircleCheck, Copy, CircleDot, CircleExclamationPoint, EyeOff, FileCode2, Files, Flag, Focus, FoldVertical, Info, Keyboard, Lock, LogIn, Maximize, Maximize2, Minimize2, Minus, MoonStar, Pencil, SquareArrowOutUpRight,
  Plus, Redo2, RotateCcwClock, Search, SquareFunction, SquarePen, Sun, Trash, TriangleExclamationPoint, Undo2, WifiOff, Workflow, X,
} from 'lucide';

type IconNode = readonly (readonly [tag: string, attributes: Record<string, string | number | undefined>])[];

const icons = {
  'arrow-right': ArrowRight, circle: Circle, code: CodeXml, copy: Copy, 'eye-off': EyeOff, 'file-code-2': FileCode2, files: Files, focus: Focus, 'fold-vertical': FoldVertical, info: Info, lock: Lock,
  'circle-alert': CircleExclamationPoint, 'circle-check': CircleCheck, 'circle-dot': CircleDot, flag: Flag,
  history: RotateCcwClock, keyboard: Keyboard, 'log-in': LogIn, maximize: Maximize, 'maximize-2': Maximize2, 'minimize-2': Minimize2, minus: Minus, 'moon-star': MoonStar, pencil: Pencil,
  plus: Plus, 'redo-2': Redo2, 'square-arrow-out-up-right': SquareArrowOutUpRight, search: Search, 'square-function': SquareFunction, 'square-pen': SquarePen,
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
