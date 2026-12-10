// The icons that stand for a fact, shared by the canvas, its menus, and the
// inspector. Pure, so the menu tests run it under Node.
import { factKind, type FactInfo } from './derive';
import type { IconName } from './icons';
import type { TypeKind } from './protocol';

/** The icon of a kind of Go value, which leads every fact pill and chip. An unresolved type gets `circle-dashed`. */
export function typeGlyph(kind: TypeKind | undefined): IconName {
  switch (kind) {
    case 'struct': return 'braces-dots';
    case 'string': return 'type';
    case 'number': return 'hash';
    case 'bool': return 'square-check';
    case 'time': return 'clock';
    case 'slice': return 'brackets-lines';
    case 'map': return 'key-round';
    case 'func': return 'lambda';
    case 'interface': return 'shapes';
    case undefined: return 'circle-dashed';
  }
}

/**
 * The icon of a fact's role, which the inspector's header shows: one nothing
 * produces (which wins, since it is an error), a requested output, an input,
 * or a derived fact.
 */
export function roleGlyph(info: FactInfo | undefined): IconName {
  if (!info || !info.input && !info.producers.length) return 'circle-alert';
  const kind = factKind(info);
  return kind === 'input' ? 'log-in' : kind === 'output' ? 'flag' : 'circle-dot';
}

/**
 * The small icon at the end of a fact pill that says its role without colour:
 * `flag` for a requested output, `log-in` for an input, none for a derived fact.
 */
export function roleMark(info: FactInfo): IconName | undefined {
  return info.requested ? 'flag' : info.input ? 'log-in' : undefined;
}

/**
 * The mark at the end of an inspector chip for a fact: the role icon, or none
 * for a derived fact.
 */
export function chipMark(info: FactInfo | undefined): IconName | undefined {
  const glyph = roleGlyph(info);
  return glyph === 'circle-dot' ? undefined : glyph;
}
