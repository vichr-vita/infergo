// History: every write as a compact row, newest first, inside the top bar's
// History popover. A row shows the change, its files with line counts and the
// time, and marks for the current entry, undone entries, outside edits, and
// entries that can no longer be undone. A dashed line marks the undo cursor.
// Each row's button steps store.undo() or store.redo() until that entry flips
// ("Undo to here", "Redo to here"), stopping at the first refusal.
import { h, reconcile, setText } from '../dom';
import { icon } from '../icons';
import type { Region } from '../region';
import { failureText, stepAndSettle } from '../widgets/actions';
import { clockTime, historyRows, type HistoryRow } from './steps';

type Item = { kind: 'entry'; row: HistoryRow } | { kind: 'cursor' };
type Parts = { label: HTMLElement; meta: HTMLElement; state: HTMLElement; outside: HTMLElement; locked: HTMLElement; action: HTMLButtonElement };

export const mount: Region = (root, store, shell) => {
  const empty = h('p', { class: 'history-empty' }, 'No changes yet');
  const list = h('ol', { class: 'history-list', 'aria-label': 'History, newest first' });
  root.append(h('h2', { class: 'popover-heading' }, 'History'), empty, list);
  const parts = new WeakMap<HTMLElement, Parts>();
  let busy = false;

  async function step(row: HistoryRow) {
    if (busy || !row.action) return;
    busy = true;
    list.setAttribute('aria-busy', 'true');
    const { direction, steps } = row.action;
    let done = 0;
    let refusal: string | undefined;
    for (; done < steps; done++) {
      refusal = failureText(await stepAndSettle(store, direction));
      if (refusal) break;
    }
    busy = false;
    list.removeAttribute('aria-busy');
    if (steps > 1) shell.announce(`${direction === 'undo' ? 'Undid' : 'Redid'} ${done} of ${steps} changes${refusal ? `. Stopped: ${refusal}` : ''}`);
  }

  function create(item: Item): HTMLElement {
    if (item.kind === 'cursor') return h('li', { class: 'history-cursor' }, h('span', { class: 'sr-only' }, 'Entries above this line are undone'));
    const label = h('span', { class: 'history-label' });
    const state = h('span', { class: 'sr-only' });
    const meta = h('span', { class: 'history-meta mono' });
    const outside = h('span', { class: 'badge badge-warning', tabindex: '0', 'data-tip': 'Changed outside the editor. Undo stops here for older entries in its files' }, 'Outside');
    const locked = h('span', { class: 'history-locked', role: 'img', tabindex: '0', 'aria-label': 'Can no longer be undone here', 'data-tip': 'Its file changed outside the editor later. Your IDE or git still has it' }, icon('lock', 14));
    const action = h('button', { type: 'button', class: 'btn btn-sm btn-ghost btn-icon history-action' });
    const li = h('li', { class: 'history-row' },
      h('span', { class: 'history-dot', 'aria-hidden': 'true' }),
      h('span', { class: 'history-text' }, h('span', { class: 'history-line' }, label, state, outside, locked), meta),
      action);
    parts.set(li, { label, meta, state, outside, locked, action });
    const id = item.row.entry.id;
    action.addEventListener('click', () => {
      const row = historyRows(store.state.history).find(candidate => candidate.entry.id === id);
      if (row) void step(row);
    });
    return li;
  }

  function update(li: HTMLElement, item: Item) {
    if (item.kind === 'cursor') return;
    const { row } = item;
    const { entry } = row;
    const p = parts.get(li)!;
    const blocked = entry.undoable === false;
    li.classList.toggle('current', row.current);
    li.classList.toggle('undone', row.undone);
    li.classList.toggle('blocked', blocked);
    setText(p.label, entry.label);
    setText(p.state, [row.current ? 'Current' : '', row.undone ? 'Undone' : '', entry.note ?? ''].filter(Boolean).map(text => `. ${text}`).join(''));
    const files = entry.files.map(file => `${file.path} +${file.added} −${file.removed}`).join(', ');
    setText(p.meta, [files, clockTime(entry.time)].filter(Boolean).join(' · '));
    p.outside.hidden = entry.source !== 'disk';
    p.locked.hidden = !blocked;
    p.action.hidden = !row.action;
    if (row.action) {
      const { direction, steps } = row.action;
      const glyph = direction === 'undo' ? 'undo-2' : 'redo-2';
      if (p.action.dataset.glyph !== glyph) { p.action.replaceChildren(icon(glyph)); p.action.dataset.glyph = glyph; }
      p.action.dataset.tip = direction === 'undo' ? 'Undo to here' : 'Redo to here';
      p.action.setAttribute('aria-label', direction === 'undo'
        ? `Undo ${entry.label}${steps > 1 ? ` and ${steps - 1} newer ${steps === 2 ? 'change' : 'changes'}` : ''}`
        : `Redo up to ${entry.label}${steps > 1 ? `, ${steps} changes` : ''}`);
    }
  }

  store.watch(s => s.history, history => {
    empty.hidden = history.entries.length > 0;
    const rows = historyRows(history);
    const items: Item[] = [];
    for (const row of rows) {
      // The cursor line sits between the oldest undone entry and the newest applied one.
      if (row.current && rows.some(other => other.undone)) items.push({ kind: 'cursor' });
      items.push({ kind: 'entry', row });
    }
    if (history.cursor === 0 && history.entries.length) items.push({ kind: 'cursor' });
    reconcile(list, items, item => (item.kind === 'cursor' ? 'cursor' : String(item.row.entry.id)), create, update);
  });
};
