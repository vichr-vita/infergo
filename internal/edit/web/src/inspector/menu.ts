// The rows of the menu a chip in the inspector opens. A pure function of the
// chip and a small commands object, so Node can test it; index.ts supplies the
// commands and the DOM.
import type { MenuItem } from '../widgets/menu';
import type { ChipItem } from './parts';

/** What the rows do. `select` and `edit` act on the chip's node, as a click on the chip and the Edit button do. */
export type ChipCommands = {
  select(item: ChipItem): void;
  edit(item: ChipItem): void;
  copy(name: string): void;
};

/**
 * Select, Edit, and Copy name for any chip, then Remove read or Remove result
 * when the chip has a remove, with its disabled reason passed through. A chip
 * that only previews a pending read has no rows.
 */
export function chipItems(item: ChipItem, commands: ChipCommands): MenuItem[] {
  if (item.pending) return [];
  const rows: MenuItem[] = [
    { kind: 'item', id: 'select', label: 'Select', icon: item.glyph, run: () => commands.select(item) },
    { kind: 'item', id: 'edit', label: 'Edit', icon: 'code', run: () => commands.edit(item) },
    { kind: 'item', id: 'copy', label: 'Copy name', icon: 'copy', run: () => commands.copy(item.name) },
  ];
  const { remove } = item;
  if (remove) {
    rows.push({ kind: 'separator' }, {
      kind: 'item', id: 'remove', label: removeLabel(item.name, remove.label), icon: 'trash', keys: 'Delete', danger: true,
      ...(remove.disabled ? { disabled: remove.disabled } : {}), run: remove.run,
    });
  }
  return rows;
}

/** "Remove read" or "Remove result": the remove button's label ("Remove read tenureMonths") without the fact's name. */
function removeLabel(name: string, label: string): string {
  const suffix = ` ${name}`;
  return label.endsWith(suffix) ? label.slice(0, -suffix.length) : label;
}
