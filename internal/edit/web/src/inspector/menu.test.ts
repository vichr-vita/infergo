import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuItem } from '../widgets/menu';
import { chipItems, type ChipCommands } from './menu';
import type { ChipItem } from './parts';

const ids = (items: MenuItem[]) => items.map(item => (item.kind === 'separator' ? '-' : item.id));
const row = (items: MenuItem[], id: string) => items.find(item => item.kind === 'item' && item.id === id) as Extract<MenuItem, { kind: 'item' }>;

const read: ChipItem = {
  key: 'tenureMonths', kind: 'fact', name: 'tenureMonths', tip: 'uint16', label: 'Reads tenureMonths uint16', glyph: 'circle-dot',
  remove: { label: 'Remove read tenureMonths', run() {} },
};

function recorder() {
  const calls: string[] = [];
  const commands: ChipCommands = {
    select: item => calls.push(`select ${item.name}`),
    edit: item => calls.push(`edit ${item.name}`),
    copy: name => calls.push(`copy ${name}`),
  };
  return { calls, commands };
}

test('a chip with a remove ends in it, named for what it removes', () => {
  const { commands } = recorder();
  assert.deepEqual(ids(chipItems(read, commands)), ['select', 'edit', 'copy', '-', 'remove']);
  assert.equal(row(chipItems(read, commands), 'remove').label, 'Remove read');
  const result: ChipItem = { ...read, remove: { label: 'Remove result tenureMonths', run() {} } };
  assert.equal(row(chipItems(result, commands), 'remove').label, 'Remove result');
});

test('a chip without a remove has no separator and no remove row', () => {
  const { commands } = recorder();
  const { remove: _remove, ...produced } = read;
  assert.deepEqual(ids(chipItems(produced, commands)), ['select', 'edit', 'copy']);
});

test('a disabled remove keeps its reason, and a pending chip has no rows', () => {
  const { commands } = recorder();
  const locked: ChipItem = { ...read, remove: { label: 'Remove read tenureMonths', run() {}, disabled: 'unsupported shape' } };
  assert.equal(row(chipItems(locked, commands), 'remove').disabled, 'unsupported shape');
  assert.equal(row(chipItems(read, commands), 'remove').disabled, undefined);
  assert.deepEqual(chipItems({ ...read, pending: true }, commands), []);
});

test('each row runs its command once with the chip', () => {
  const { calls, commands } = recorder();
  let removed = 0;
  const items = chipItems({ ...read, remove: { label: 'Remove read tenureMonths', run: () => { removed++; } } }, commands);
  for (const id of ['select', 'edit', 'copy', 'remove']) row(items, id).run();
  assert.deepEqual(calls, ['select tenureMonths', 'edit tenureMonths', 'copy tenureMonths']);
  assert.equal(removed, 1);
  assert.equal(row(items, 'select').icon, 'circle-dot');
});
