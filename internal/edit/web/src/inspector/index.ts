// The inspector: a panel at the right of the canvas (a sheet at the bottom on
// narrow screens) that shows the selected rule, fact, or edge, and is hidden
// while nothing is selected. `data-kind` on the root says which view is
// shown. Each view is built once and updated in place (see the focus rule in
// README.md). The graph's A key reaches it as the `infergo:add-read` event.
import type { FactInfo } from '../derive';
import { holdsFocus } from '../dom';
import type { Rule } from '../protocol';
import type { Region } from '../region';
import type { Edge, State } from '../store';
import { copyText, plainKey, typingTarget } from '../widgets/actions';
import { provideMenu } from '../widgets/menu';
import { focusQuietly } from '../widgets/tooltip';
import { edgeView } from './edge';
import { factView } from './fact';
import { chipItems } from './menu';
import { chipAt, closeInspector, selectFact, selectRule } from './parts';
import { ruleView } from './rule';

/** Detail of the 'infergo:add-read' event the graph dispatches for its A key. */
export type AddReadRequest = { rule: string };

type Subject = { kind: 'rule'; rule: Rule } | { kind: 'fact'; info: FactInfo } | { kind: 'edge'; edge: Edge };

/** What the inspector shows: the selected edge, else fact, else rule, if it still exists. */
function subjectOf(state: State): Subject | undefined {
  const { selection, graph } = state;
  const { edge } = selection;
  if (edge) {
    const rule = graph.rules.get(edge.rule);
    const facts = edge.kind === 'read' ? rule?.reads : rule?.produces;
    if (facts?.some(fact => fact.name === edge.fact)) return { kind: 'edge', edge };
  }
  const info = selection.fact ? graph.facts.get(selection.fact) : undefined;
  if (info) return { kind: 'fact', info };
  const rule = selection.rule ? graph.rules.get(selection.rule) : undefined;
  return rule ? { kind: 'rule', rule } : undefined;
}

export const mount: Region = (root, store, shell) => {
  const rule = ruleView(store, shell);
  const fact = factView(store, shell);
  const edge = edgeView(store);
  const views = { rule, fact, edge };
  root.append(rule.element, fact.element, edge.element);
  let shownKind: Subject['kind'] | undefined;

  store.watch(s => [s.selection, s.isolated, s.foldedHubs, s.graph, s.check, s.held, s.preview, s.model.outputs, s.model.inputs], () => {
    const state = store.state;
    const subject = subjectOf(state);
    rule.leave(subject?.kind === 'rule' ? subject.rule.id : undefined);
    fact.leave(subject?.kind === 'fact' ? subject.info.name : undefined);
    const hadFocus = holdsFocus(root);
    const previous = shownKind;
    shownKind = subject?.kind;
    root.hidden = !subject;
    if (!subject) {
      delete root.dataset.kind;
      if (hadFocus) document.getElementById('graph-root')?.focus({ preventScroll: true });
      return;
    }
    root.dataset.kind = subject.kind;
    for (const [kind, view] of Object.entries(views)) view.element.hidden = kind !== subject.kind;
    if (subject.kind === 'rule') rule.render(state, subject.rule);
    else if (subject.kind === 'fact') fact.render(state, subject.info);
    else edge.render(state, subject.edge);
    // Focus that was in a view that just hid moves to the new view's heading.
    // activeElement still names the hidden element until the next frame, so ask the shown view.
    if (hadFocus && previous !== subject.kind && !holdsFocus(views[subject.kind].element)) views[subject.kind].title.focus();
  });

  // A chip's menu acts on the chip's node without selecting it, because selecting replaces the view the chip is in.
  provideMenu(root, ({ target }) => {
    const chip = chipAt(target);
    if (!chip) return undefined;
    const { item, main } = chip;
    if (!item.pending) focusQuietly(main);
    const named = item.kind === 'rule' ? { rule: item.name } : { fact: item.name };
    return {
      label: item.name,
      focus: main,
      mark: main,
      items: chipItems(item, {
        select: chosen => (chosen.kind === 'rule' ? selectRule(store, chosen.name) : selectFact(store, chosen.name)),
        edit: () => void store.openInEditor(named),
        copy: name => void copyText(store, name),
      }),
    };
  });

  root.addEventListener('keydown', event => {
    if (event.defaultPrevented || !plainKey(event) || typingTarget(event.target)) return;
    if (event.key === 'F2' && (shownKind === 'rule' || shownKind === 'fact')) {
      event.preventDefault();
      views[shownKind].rename();
    } else if ((event.key === 'a' || event.key === 'A') && shownKind === 'rule') {
      event.preventDefault();
      rule.openAddRead(event.target instanceof HTMLElement ? event.target : undefined);
    } else if (event.key === 'f' || event.key === 'F') {
      event.preventDefault();
      store.toggleIsolate();
    } else if (event.key === 'Escape' && !store.state.held) {
      event.preventDefault();
      if (store.state.isolated) store.setIsolated(false);
      else if (store.state.fileFilter.size) store.clearFileFilter();
      else closeInspector(store);
    }
  });

  document.addEventListener('infergo:add-read', event => {
    const detail = (event as CustomEvent<AddReadRequest>).detail;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    const id = detail?.rule;
    if (id && store.state.graph.rules.has(id)) {
      const shown = subjectOf(store.state);
      if (shown?.kind !== 'rule' || shown.rule.id !== id) selectRule(store, id);
    }
    if (shownKind === 'rule') rule.openAddRead(opener);
  });
};
