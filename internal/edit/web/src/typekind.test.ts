import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtures } from './fixtures.check';
import { declaredTypeKind, factTypeKind, spelledKind, typeText } from './typekind';

test('a spelling tells the kinds Go spells with syntax, through pointers and type arguments', () => {
  const named = { Role: 'string', Validation: 'struct', Sourced: 'struct' } as const;
  const cases: [string, ReturnType<typeof spelledKind>][] = [
    ['bool', 'bool'], ['*string', 'string'], ['uint8', 'number'], ['*float64', 'number'], ['rune', 'number'],
    ['[]string', 'slice'], ['*[3]Check', 'slice'], ['map[string]int', 'map'], ['func() error', 'func'],
    ['struct{ A int }', 'struct'], ['interface{ M() }', 'interface'], ['any', 'interface'],
    ['time.Time', 'time'], ['*time.Duration', 'time'], ['Role', 'string'], ['*Validation', 'struct'], ['Sourced[string]', 'struct'],
    ['model.Anna', undefined], ['chan int', undefined], ['Unknown', undefined], ['constructor', undefined],
  ];
  for (const [type, kind] of cases) assert.equal(spelledKind(type, named), kind, type);
});

test("the check's kinds win for the revision they are about, and fill in what the spelling cannot tell", () => {
  const model = { ...fixtures.model, revision: 7, namedTypes: { Role: 'string' as const } };
  const check = { ...fixtures.check, revision: 7, typeKinds: { anna: 'struct' as const, role: 'struct' as const } };
  assert.equal(factTypeKind({ name: 'anna', type: 'model.Anna' }, model, check), 'struct');
  assert.equal(factTypeKind({ name: 'role', type: 'Role' }, model, check), 'struct');
  // A check about an older revision yields to the spelling, which may have changed since.
  const stale = { ...check, revision: 6 };
  assert.equal(factTypeKind({ name: 'role', type: 'Role' }, model, stale), 'string');
  assert.equal(factTypeKind({ name: 'anna', type: 'model.Anna' }, model, stale), 'struct');
  assert.equal(factTypeKind({ name: 'other', type: 'model.Other' }, model, undefined), undefined);
});

test("a declaration keeps the kind it spells, and takes the check's only where the spelling cannot tell", () => {
  const model = { ...fixtures.model, revision: 7, namedTypes: {} };
  const check = { ...fixtures.check, revision: 7, typeKinds: { bonus: 'number' as const, anna: 'struct' as const } };
  // A read that spells the producer's number as a string says string, not "string (number)".
  const read = { name: 'bonus', type: 'string' };
  assert.equal(declaredTypeKind(read, model, check), 'string');
  assert.equal(typeText(read.type, declaredTypeKind(read, model, check)), 'string');
  assert.equal(factTypeKind(read, model, check), 'number');
  assert.equal(declaredTypeKind({ name: 'anna', type: 'model.Anna' }, model, check), 'struct');
});

test('a type text adds the kind only where the spelling does not say it', () => {
  assert.equal(typeText('uint64', 'number'), 'uint64');
  assert.equal(typeText('*[]string', 'slice'), '*[]string');
  assert.equal(typeText('Role', 'string'), 'Role (string)');
  assert.equal(typeText('model.Anna', undefined), 'model.Anna');
});
