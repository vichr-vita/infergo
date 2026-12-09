// The inspector's edge view: one line, "fact → rule" for a read or
// "rule → fact" for a result, each end a chip that selects it, and Remove above it in the action row.
import { h, setText } from '../dom';
import type { Edge, State, Store } from '../store';
import { applyAndSettle } from '../widgets/actions';
import { icon } from '../icons';
import { factGlyph, header, iconButton, renderChips, ruleChips, selectFact, selectRule, setGlyph, type ChipItem } from './parts';

export type EdgeView = { element: HTMLElement; title: HTMLElement; render(state: State, edge: Edge): void };

export function edgeView(store: Store): EdgeView {
  const head = header(store);
  setGlyph(head.glyph, 'arrow-right');
  const from = h('ul', { class: 'chips', 'aria-label': 'From' });
  const to = h('ul', { class: 'chips', 'aria-label': 'To' });
  const line = h('div', { class: 'inspector-edge' }, from, h('span', { class: 'inspector-edge-arrow', 'aria-hidden': 'true' }, icon('arrow-right', 14)), to);
  const remove = iconButton('trash', 'Remove wire', 'delete', { danger: true, kbd: 'Delete' });
  const element = h('div', { class: 'inspector-view inspector-edge-view' }, head.element,
    h('div', { class: 'inspector-about' }, h('div', { class: 'inspector-actions' }, remove), line));

  let current: Edge | undefined;
  remove.addEventListener('click', async () => {
    if (!current || remove.getAttribute('aria-disabled') === 'true') return;
    const { kind, rule, fact } = current;
    const result = await applyAndSettle(store, kind === 'read' ? { op: 'remove_read', rule, fact } : { op: 'remove_produce', rule, fact });
    if (result.kind === 'ok') store.select({ rule: undefined, fact: undefined, edge: undefined });
  });

  const choose = (item: ChipItem) => (item.kind === 'rule' ? selectRule(store, item.name) : selectFact(store, item.name));

  function render(state: State, edge: Edge) {
    current = edge;
    setText(head.title, edge.kind === 'read' ? 'Read' : 'Result');
    head.title.classList.remove('mono');
    const info = state.graph.facts.get(edge.fact);
    const factChip: ChipItem = { key: `fact:${edge.fact}`, kind: 'fact', name: edge.fact, tip: info?.type ?? '', glyph: factGlyph(info), label: `Fact ${edge.fact}` };
    const ruleChip = ruleChips(state.graph, [edge.rule], 'Rule')[0]!;
    renderChips(from, [edge.kind === 'read' ? factChip : ruleChip], choose);
    renderChips(to, [edge.kind === 'read' ? ruleChip : factChip], choose);
    remove.setAttribute('aria-label', edge.kind === 'read' ? `Remove read ${edge.fact} from ${edge.rule}` : `Remove result ${edge.fact} from ${edge.rule}`);
    const unsupported = state.graph.rules.get(edge.rule)?.unsupported;
    remove.setAttribute('aria-disabled', String(!!unsupported));
    remove.dataset.tip = unsupported ?? 'Remove wire';
  }

  return { element, title: head.title, render };
}
