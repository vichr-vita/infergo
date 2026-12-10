// The rows of the canvas's context menus: the empty canvas, a rule, a fact,
// and a wire. Pure: each function reads the state and returns MenuItem rows
// whose `run` calls one of the CanvasCommands the canvas implements, so Node
// tests them (menu.test.ts). index.ts resolves the target and opens the menu
// through provideMenu.
import { factKey, factKind, ruleKey, verdicts, type Edge, type FactInfo } from '../derive';
import type { IconName } from '../icons';
import type { OpenRequest, Point } from '../protocol';
import type { Selection, State } from '../store';
import { tidy, type MenuItem } from '../widgets/menu';

/** What the menus can ask of the canvas. Canvas implements each with the code its key or button already runs. */
export type CanvasCommands = {
  /** A naming form for a new node: at `at` (a client point) as a dropped tile, else at the centre as N and I do. */
  newNode(kind: 'rule' | 'input', at?: Point): void;
  organize(): void;
  fit(): void;
  edit(target: OpenRequest): void;
  addRead(rule: string): void;
  addResult(rule: string): void;
  hold(fact: string): void;
  setRequested(fact: string, requested: boolean): void;
  rename(key: string): void;
  remove(key: string): void;
  removeEdge(edge: Edge): void;
  select(selection: Selection): void;
  copy(text: string): void;
};

const separator: MenuItem = { kind: 'separator' };

/** The kind icon a fact node shows: an input, a requested output, a derived fact, or one nobody produces. */
export function factGlyph(info: FactInfo): IconName {
  if (!info.input && !info.producers.length) return 'circle-alert';
  const kind = factKind(info);
  return kind === 'input' ? 'log-in' : kind === 'output' ? 'flag' : 'circle-dot';
}

/** Why a contract's fields cannot be changed here, or undefined when they can. */
function locked(contract: { type: string; editable: boolean }): string | undefined {
  return contract.editable ? undefined : `${contract.type} is declared outside this package`;
}

/** The empty canvas: new nodes at `at` (a client point), Organize, and Fit. */
export function canvasItems(state: State, commands: CanvasCommands, at?: Point): MenuItem[] {
  const empty = state.graph.rules.size + state.graph.facts.size === 0 ? 'The canvas is empty' : undefined;
  return tidy([
    { kind: 'item', id: 'new-rule', label: 'New rule', icon: 'square-function', keys: 'N', run: () => commands.newNode('rule', at) },
    { kind: 'item', id: 'new-input', label: 'New input', icon: 'log-in', keys: 'I', disabled: locked(state.model.inputs), run: () => commands.newNode('input', at) },
    separator,
    { kind: 'item', id: 'organize', label: 'Organize', icon: 'workflow', disabled: empty, run: () => commands.organize() },
    { kind: 'item', id: 'fit', label: 'Fit', icon: 'maximize', keys: '0', disabled: empty, run: () => commands.fit() },
  ]);
}

/** A rule: Edit, its wiring, Rename and Copy name, and Delete. Empty for a rule the graph does not have. */
export function ruleItems(state: State, rule: string, commands: CanvasCommands): MenuItem[] {
  const info = state.graph.rules.get(rule);
  if (!info) return [];
  const key = ruleKey(rule);
  return tidy([
    { kind: 'item', id: 'edit', label: 'Edit', icon: 'code', keys: 'Enter', run: () => commands.edit({ rule }) },
    separator,
    // A read is a wire into the rule, drawn as Wire to rule draws it; a result is a derived fact, with that kind's icon.
    { kind: 'item', id: 'add-read', label: 'Add read', icon: 'arrow-right', keys: 'A', disabled: info.unsupported, run: () => commands.addRead(rule) },
    { kind: 'item', id: 'add-result', label: 'Add result', icon: 'circle-dot', disabled: info.unsupported, run: () => commands.addResult(rule) },
    separator,
    { kind: 'item', id: 'rename', label: 'Rename', icon: 'pencil', keys: 'F2', run: () => commands.rename(key) },
    { kind: 'item', id: 'copy-name', label: 'Copy name', icon: 'copy', run: () => commands.copy(rule) },
    separator,
    { kind: 'item', id: 'delete', label: 'Delete', icon: 'trash', keys: 'Delete', danger: true, run: () => commands.remove(key) },
  ]);
}

/**
 * A fact: Edit, Select its producer when it has one, Wire to rule, Request
 * output, Rename and Copy name, and Remove input or Remove result, disabled
 * with the reason Delete gives, shortened as the menu names the fact.
 * Empty for a fact the graph does not have.
 */
export function factItems(state: State, fact: string, commands: CanvasCommands): MenuItem[] {
  const info = state.graph.facts.get(fact);
  if (!info) return [];
  const key = factKey(fact);
  const takers = [...verdicts(state.graph, fact).values()].some(verdict => verdict.ok);
  const requestable = info.producers.length > 0 || info.requested;
  const removal = info.input ? locked(state.model.inputs)
    : info.producers.length === 1 ? undefined
    : info.producers.length ? `Has ${info.producers.length} producers. Remove one wire instead.`
    : 'No producer. Remove its reads instead.';
  // The rule that produces it, when there is exactly one: with several, none is the obvious one to go to.
  const producer = info.producers.length === 1 ? info.producers[0] : undefined;
  return tidy([
    { kind: 'item', id: 'edit', label: 'Edit', icon: 'code', run: () => commands.edit({ fact }) },
    ...producer ? [{
      kind: 'item', id: 'select-producer', label: `Select ${producer}`, icon: 'square-function', run: () => commands.select({ rule: producer }),
    } satisfies MenuItem] : [],
    separator,
    { kind: 'item', id: 'wire', label: 'Wire to rule', icon: 'arrow-right', keys: 'W', disabled: takers ? undefined : 'No rule can take it', run: () => commands.hold(fact) },
    ...requestable ? [{
      kind: 'item', id: 'request-output', label: info.requested ? 'Stop requesting' : 'Request output', icon: 'flag',
      disabled: locked(state.model.outputs), run: () => commands.setRequested(fact, !info.requested),
    } satisfies MenuItem] : [],
    separator,
    { kind: 'item', id: 'rename', label: 'Rename', icon: 'pencil', keys: 'F2', run: () => commands.rename(key) },
    { kind: 'item', id: 'copy-name', label: 'Copy name', icon: 'copy', run: () => commands.copy(fact) },
    separator,
    {
      kind: 'item', id: 'remove', label: info.input ? 'Remove input' : 'Remove result', icon: 'trash', keys: 'Delete', danger: true,
      disabled: removal, run: () => commands.remove(key),
    },
  ]);
}

/** A wire: select either end, in flow order, and Remove wire. */
export function edgeItems(state: State, edge: Edge, commands: CanvasCommands): MenuItem[] {
  const rule = state.graph.rules.get(edge.rule);
  const info = state.graph.facts.get(edge.fact);
  const selectRule: MenuItem = { kind: 'item', id: 'select-rule', label: `Select ${edge.rule}`, icon: 'square-function', run: () => commands.select({ rule: edge.rule }) };
  const selectFact: MenuItem = {
    kind: 'item', id: 'select-fact', label: `Select ${edge.fact}`, icon: info ? factGlyph(info) : 'circle-dot', run: () => commands.select({ fact: edge.fact }),
  };
  return tidy([
    ...edge.kind === 'read' ? [selectFact, selectRule] : [selectRule, selectFact],
    separator,
    { kind: 'item', id: 'remove', label: 'Remove wire', icon: 'trash', keys: 'Delete', danger: true, disabled: rule?.unsupported, run: () => commands.removeEdge(edge) },
  ]);
}
