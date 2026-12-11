// What kind of Go value each fact holds, for the icon its pill leads with. The
// compiler's answer (Check.typeKinds) is authoritative; until it arrives, or
// while the package does not type-check, the spelling of the fact's type and
// the kinds of the package's own named types (Model.namedTypes) stand in. Pure,
// so typekind.test.ts runs it under Node.
import type { Check, Model, TypeKind } from './protocol';

const basicKinds: Readonly<Record<string, TypeKind>> = {
  bool: 'bool', string: 'string', any: 'interface',
  int: 'number', int8: 'number', int16: 'number', int32: 'number', int64: 'number',
  uint: 'number', uint8: 'number', uint16: 'number', uint32: 'number', uint64: 'number', uintptr: 'number',
  byte: 'number', rune: 'number', float32: 'number', float64: 'number', complex64: 'number', complex128: 'number',
};

const own = <V>(record: Readonly<Record<string, V>> | undefined, key: string): V | undefined =>
  record && Object.hasOwn(record, key) ? record[key] : undefined;

/**
 * The kind of a Go type as spelled in the source, such as `*uint64`, `[]Check`,
 * or `Sourced[string]`, looking up the package's own type names in `named`.
 * Undefined when the spelling cannot tell, such as another package's type.
 */
export function spelledKind(type: string, named?: Readonly<Record<string, TypeKind>>): TypeKind | undefined {
  let spelled = type.trim();
  for (;;) {
    if (spelled.startsWith('*')) spelled = spelled.slice(1).trimStart();
    else if (spelled.startsWith('(') && spelled.endsWith(')')) spelled = spelled.slice(1, -1).trim();
    else break;
  }
  if (spelled.startsWith('[')) return 'slice';
  if (/^map\s*\[/.test(spelled)) return 'map';
  if (/^func\s*\(/.test(spelled)) return 'func';
  if (/^struct\s*\{/.test(spelled)) return 'struct';
  if (/^interface\s*\{/.test(spelled)) return 'interface';
  if (spelled === 'time.Time' || spelled === 'time.Duration') return 'time';
  const name = spelled.replace(/\s*\[.*$/s, '');
  return own(named, name) ?? own(basicKinds, name);
}

/**
 * The kind of a fact's type: the check's when it is about this revision, else
 * the spelling's, falling back on each other. Undefined when neither knows.
 */
export function factTypeKind(fact: { name: string; type: string }, model: Model, check: Check | undefined): TypeKind | undefined {
  const compiled = own(check?.typeKinds, fact.name);
  const spelled = spelledKind(fact.type, model.namedTypes);
  return check?.revision === model.revision ? compiled ?? spelled : spelled ?? compiled;
}

/**
 * The kind of one declaration of a fact whose own spelling is shown, such as a
 * rule's parameter: the spelling's where it tells, so a read spelled `string`
 * of a fact produced as a number stays `string`, else the check's.
 */
export function declaredTypeKind(fact: { name: string; type: string }, model: Model, check: Check | undefined): TypeKind | undefined {
  return spelledKind(fact.type, model.namedTypes) ?? own(check?.typeKinds, fact.name);
}

/**
 * A fact's type for a tooltip or label: its spelling, followed by its kind
 * where the spelling does not already say it, such as `Role (string)` or
 * `*model.Anna (struct)`, but `bool` and `[]string`.
 */
export function typeText(type: string, kind: TypeKind | undefined): string {
  return !kind || spelledKind(type) === kind ? type : `${type} (${kind})`;
}
