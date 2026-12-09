// The canvas's inline forms, one open at a time in the unscaled overlay so
// they stay readable at any zoom: the placeholder of a new rule, input, or
// result where it was dropped, the rename field over a node, and the one
// question before deleting a rule. Enter submits, Esc cancels, leaving the
// form cancels it, and a problem shows beside the field. index.ts sends the
// operation, so it can remember where the new node goes.
import { addRuleOp, factKey, ruleKey, suggestedResult, type Graph } from '../derive';
import { h } from '../dom';
import { icon } from '../icons';
import type { Fact, Op, Point } from '../protocol';
import type { Store } from '../store';
import { submitOnEnter, uniqueId } from '../widgets/inline';
import { factNameProblem, modelTypes, ruleNameProblem, typeProblem } from '../widgets/names';

/** What a placeholder creates: a rule, an input, or a new result of a rule. */
export type PlaceholderKind = 'rule' | 'input' | 'result';

/** Sends an operation that creates the node `key` at the placeholder's spot. Resolves undefined on success, else the reason. */
export type Create = (op: Op, key: string) => Promise<string | undefined>;

/** Why a rule placeholder's name cannot be used, or undefined. The rule produces `suggestedResult(name)` as a bool. */
export function newRuleProblem(name: string, graph: Graph, read?: Fact): string | undefined {
  const problem = ruleNameProblem(name, graph);
  if (problem) return problem;
  const result = suggestedResult(name);
  const fact = graph.facts.get(result);
  if (read?.name === result) return `It would read and produce ${result}.`;
  if (fact?.input) return `${result} is an input.`;
  if (fact?.producers.length) return `${fact.producers[0]} already produces ${result}.`;
  return undefined;
}

/** Why a fact name cannot be the new result of a rule, or undefined. A read with no producer may get one. */
export function newResultProblem(name: string, graph: Graph): string | undefined {
  const fact = graph.facts.get(name);
  if (fact?.input) return `${name} is an input.`;
  if (fact?.producers.length) return `${fact.producers[0]} already produces ${name}.`;
  return fact ? undefined : factNameProblem(name, graph);
}

/** The operation and node key a filled placeholder creates. */
export function placeholderOp(kind: PlaceholderKind, graph: Graph, name: string, type: string, context: { read?: Fact; rule?: string }): { op: Op; key: string } {
  if (kind === 'rule') return { op: addRuleOp(graph, name, [{ name: suggestedResult(name), type: 'bool' }], context.read), key: ruleKey(name) };
  if (kind === 'input') return { op: { op: 'add_input', fact: name, type }, key: factKey(name) };
  return { op: { op: 'add_produce', rule: context.rule ?? '', fact: name, type }, key: factKey(name) };
}

type Open = { element: HTMLElement; at: Point; close(returnFocus: boolean): void };

export class Forms {
  readonly layer: HTMLElement;
  #store: Store;
  #toScreen: (point: Point) => Point;
  #returnFocus: () => void;
  #open?: Open;

  /**
   * `toScreen` turns a canvas point into overlay pixels, so a form follows its
   * spot when the view pans. `returnFocus` puts focus back on the canvas when a
   * form that had it closes without creating anything.
   */
  constructor(layer: HTMLElement, store: Store, toScreen: (point: Point) => Point, returnFocus: () => void) {
    this.layer = layer;
    this.#store = store;
    this.#toScreen = toScreen;
    this.#returnFocus = returnFocus;
  }

  get isOpen(): boolean { return !!this.#open; }

  close(returnFocus = true) {
    this.#open?.close(returnFocus);
  }

  /** Moves the open form to its spot after the view moved. */
  reposition() {
    const open = this.#open;
    if (!open) return;
    const at = this.#toScreen(open.at);
    open.element.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`;
  }

  #mount(element: HTMLElement, at: Point, focus: HTMLElement, closed?: () => void) {
    this.close(false);
    let open = true;
    const entry: Open = {
      element, at,
      close: returnFocus => {
        if (!open) return;
        open = false;
        if (this.#open === entry) this.#open = undefined;
        const hadFocus = element.contains(document.activeElement);
        element.remove();
        closed?.();
        if (hadFocus && returnFocus) this.#returnFocus();
      },
    };
    this.#open = entry;
    element.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      entry.close(true);
    });
    // Leaving the form (a click on the canvas, Tab away) cancels it.
    element.addEventListener('focusout', event => {
      if (event.relatedTarget instanceof Node && element.contains(event.relatedTarget)) return;
      setTimeout(() => { if (!element.contains(document.activeElement) && element.getAttribute('aria-busy') !== 'true') entry.close(false); }, 0);
    });
    this.layer.append(element);
    this.reposition();
    focus.focus({ preventScroll: true });
    if (focus instanceof HTMLInputElement) focus.select();
  }

  /**
   * A placeholder node at `at` (canvas units) holding the name field, and the
   * type field for a fact. `read` is the fact a new rule will read (a wire
   * dropped on empty canvas); `rule` is the rule a new result belongs to.
   */
  placeholder(kind: PlaceholderKind, at: Point, context: { read?: Fact; rule?: string }, create: Create, closed?: () => void) {
    const store = this.#store;
    const id = uniqueId('graph-new');
    const label = kind === 'rule' ? 'New rule name' : kind === 'input' ? 'New input name' : `New result of ${context.rule}`;
    const name = h('input', {
      id: `${id}-name`, class: 'placeholder-field mono', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off',
      enterkeyhint: 'done', 'aria-label': label, 'aria-describedby': `${id}-problem`,
      placeholder: kind === 'rule' ? 'RuleName' : 'factName',
    });
    const problem = h('span', { id: `${id}-problem`, class: 'placeholder-problem', role: 'status', hidden: true });
    const form = h('form', { class: `placeholder placeholder-${kind === 'rule' ? 'rule' : 'fact'}`, 'aria-label': label, novalidate: true });
    let type: HTMLInputElement | undefined;
    if (kind === 'rule') {
      form.append(h('span', { class: 'node-tile', 'aria-hidden': 'true' }, icon('square-function', 14)), name);
    } else {
      const types = modelTypes(store.state.model);
      const list = h('datalist', { id: `${id}-types` }, ...types.map(value => h('option', { value })));
      type = h('input', {
        id: `${id}-type`, class: 'placeholder-field placeholder-type mono', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off',
        list: list.id, value: 'bool', 'aria-label': 'Type', 'aria-describedby': `${id}-problem`, enterkeyhint: 'done',
      });
      form.append(h('span', { class: 'node-icon', 'aria-hidden': 'true' }, icon(kind === 'input' ? 'log-in' : 'circle-dot', 14)), name, type, list);
      submitOnEnter(type, form);
      // A dangling read that gets a producer keeps its type.
      name.addEventListener('input', () => {
        const known = store.state.graph.facts.get(name.value.trim());
        if (known && kind === 'result' && type) type.value = known.type;
      });
    }
    submitOnEnter(name, form);
    form.append(problem);

    const check = (): string | undefined => {
      const graph = store.state.graph;
      const value = name.value.trim();
      if (kind === 'rule') return newRuleProblem(value, graph, context.read);
      const why = kind === 'input' ? factNameProblem(value, graph) : newResultProblem(value, graph);
      return why ?? typeProblem(type?.value.trim() ?? '');
    };
    const show = (text: string | undefined) => {
      problem.textContent = text ?? '';
      problem.hidden = !text;
      name.setAttribute('aria-invalid', String(!!text));
    };
    name.addEventListener('input', () => show(name.value.trim() ? check() : undefined));
    type?.addEventListener('input', () => show(name.value.trim() ? check() : undefined));
    let busy = false;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      const why = check();
      if (why) { show(why); name.focus(); return; }
      const { op, key } = placeholderOp(kind, store.state.graph, name.value.trim(), type?.value.trim() ?? '', context);
      busy = true;
      form.setAttribute('aria-busy', 'true');
      const refusal = await create(op, key);
      busy = false;
      form.removeAttribute('aria-busy');
      if (refusal) { show(refusal); name.focus(); return; }
      if (this.#open?.element === form) this.close(false);
    });
    this.#mount(form, at, name, closed);
  }

  /** The rename field over a node whose top-left is `at`, at least `width` screen pixels wide. Enter applies rename_rule or rename_fact. */
  rename(kind: 'rule' | 'fact', current: string, at: Point, width: number, renamed: (name: string) => void) {
    const store = this.#store;
    const id = uniqueId('graph-rename');
    const input = h('input', {
      id, class: 'placeholder-field mono', value: current, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', enterkeyhint: 'done',
      'aria-label': `Rename ${current}`, 'aria-describedby': `${id}-problem`,
    });
    const problem = h('span', { id: `${id}-problem`, class: 'placeholder-problem', role: 'status', hidden: true });
    const form = h('form', { class: `placeholder placeholder-${kind}`, 'aria-label': `Rename ${current}`, novalidate: true },
      h('span', { class: kind === 'rule' ? 'node-tile' : 'node-icon', 'aria-hidden': 'true' }, icon(kind === 'rule' ? 'square-function' : 'pencil', 14)),
      input, problem);
    form.style.minWidth = `${Math.round(width)}px`;
    const show = (text: string | undefined) => {
      problem.textContent = text ?? '';
      problem.hidden = !text;
      input.setAttribute('aria-invalid', String(!!text));
    };
    input.addEventListener('input', () => show(undefined));
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const to = input.value.trim();
      if (to === current) { this.close(); return; }
      const graph = store.state.graph;
      const why = kind === 'rule' ? ruleNameProblem(to, graph, current) : factNameProblem(to, graph, current);
      if (why) { show(why); return; }
      form.setAttribute('aria-busy', 'true');
      const outcome = await store.apply(kind === 'rule' ? { op: 'rename_rule', rule: current, to } : { op: 'rename_fact', fact: current, to });
      form.removeAttribute('aria-busy');
      if (outcome.kind === 'ok') { this.close(false); renamed(to); return; }
      show(outcome.kind === 'refused' ? outcome.refusal.message : outcome.error);
      input.focus({ preventScroll: true });
    });
    this.#mount(form, at, input);
  }

  /** Asks once before delete_rule, in a popover below the node at `at`. Focus starts on Delete, so Delete then Enter removes it. */
  confirmDelete(rule: string, at: Point, deleted: () => void) {
    const store = this.#store;
    const remove = h('button', { type: 'submit', class: 'btn btn-sm btn-danger' }, icon('trash'), 'Delete');
    const keep = h('button', { type: 'button', class: 'btn btn-sm btn-ghost' }, 'Keep');
    const problem = h('span', { class: 'placeholder-problem', role: 'status', hidden: true });
    const form = h('form', { class: 'popover graph-confirm', role: 'alertdialog', 'aria-label': `Delete ${rule}` },
      h('span', { class: 'graph-confirm-question' }, 'Delete ', h('span', { class: 'mono' }, rule), '?'), remove, keep, problem);
    keep.addEventListener('click', () => this.close());
    form.addEventListener('submit', async event => {
      event.preventDefault();
      form.setAttribute('aria-busy', 'true');
      const outcome = await store.apply({ op: 'delete_rule', rule });
      form.removeAttribute('aria-busy');
      if (outcome.kind === 'ok') { this.close(); deleted(); return; }
      problem.textContent = outcome.kind === 'refused' ? outcome.refusal.message : outcome.error;
      problem.hidden = false;
    });
    this.#mount(form, at, remove);
  }
}
