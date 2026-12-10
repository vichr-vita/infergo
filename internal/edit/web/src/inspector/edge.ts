// The inspector's wire view: the header names the wire (Read or Result) and
// the fact's type, the action row holds Remove, and below it the two ends sit
// as chips in flow order with an arrow between them, "fact → rule" for a read
// and "rule → fact" for a result. A chip selects its node. The wire's
// findings follow, as in the rule and fact views.
import { h, setText } from '../dom';
import { chipMark, typeGlyph } from '../glyphs';
import { icon } from '../icons';
import { diagnosticsForEdge, type Edge, type State, type Store } from '../store';
import { factTypeKind, typeText } from '../typekind';
import { applyAndSettle } from '../widgets/actions';
import { header, iconButton, renderChips, renderProblems, ruleChips, section, selectFact, selectRule, setGlyph, type ChipItem } from './parts';

export type EdgeView = { element: HTMLElement; title: HTMLElement; render(state: State, edge: Edge): void };

export function edgeView(store: Store): EdgeView {
  const head = header(store);
  head.title.classList.remove('mono');
  setGlyph(head.glyph, 'arrow-right');
  const type = h('span', { class: 'inspector-type mono' });
  head.trailing.append(type);
  const from = h('ul', { class: 'chips', 'aria-label': 'From' });
  const to = h('ul', { class: 'chips', 'aria-label': 'To' });
  // The arrow belongs to the far end, so a wire too long for one line wraps as "from", then "→ to".
  const line = h('div', { class: 'inspector-edge' }, from,
    h('div', { class: 'inspector-edge-to' }, h('span', { class: 'inspector-edge-arrow', 'aria-hidden': 'true' }, icon('arrow-right', 14)), to));
  const remove = iconButton('trash', 'Remove wire', 'delete', { danger: true, kbd: 'Delete' });
  const problems = section('Problems');
  const problemList = h('ul', { class: 'inspector-problems' });
  problems.body.append(problemList);
  const element = h('div', { class: 'inspector-view inspector-edge-view' }, head.element,
    h('div', { class: 'inspector-about' }, h('div', { class: 'inspector-actions' }, remove), line), problems.element);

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
    head.setIsolated(state.isolated);
    setText(head.title, edge.kind === 'read' ? 'Read' : 'Result');
    const info = state.graph.facts.get(edge.fact);
    const typeKind = info && factTypeKind(info, state.model, state.check);
    setText(type, info?.type ?? '');
    const diagnostics = diagnosticsForEdge(state, edge);
    const mismatch = diagnostics.some(diagnostic => diagnostic.kind === 'type_mismatch');
    const factChip: ChipItem = {
      key: `fact:${edge.fact}`, kind: 'fact', name: edge.fact, label: `Fact ${edge.fact}`, error: mismatch,
      tip: info ? typeText(info.type, typeKind) : '', glyph: typeGlyph(typeKind), mark: chipMark(info),
    };
    const ruleChip = ruleChips(state.graph, [edge.rule], 'Rule')[0]!;
    renderChips(from, [edge.kind === 'read' ? factChip : ruleChip], choose);
    renderChips(to, [edge.kind === 'read' ? ruleChip : factChip], choose);
    remove.setAttribute('aria-label', edge.kind === 'read' ? `Remove read ${edge.fact} from ${edge.rule}` : `Remove result ${edge.fact} from ${edge.rule}`);
    const unsupported = state.graph.rules.get(edge.rule)?.unsupported;
    remove.setAttribute('aria-disabled', String(!!unsupported));
    remove.dataset.tip = unsupported ?? 'Remove wire';

    problems.element.hidden = !diagnostics.length;
    setText(problems.count, diagnostics.length ? String(diagnostics.length) : '');
    renderProblems(problemList, diagnostics, store, () => head.title.focus());
  }

  return { element, title: head.title, render };
}
