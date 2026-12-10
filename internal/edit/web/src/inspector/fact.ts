// The inspector's fact view: the role icon and name, the type, the Requested
// output switch, the rules that produce and read the fact, its problems, and
// Edit, Rename, and (for an input) Delete in the action row at the top.
import { deleteNote, factKey, hubDegree, isFoldableHub, type FactInfo } from '../derive';
import { h, holdsFocus, setText } from '../dom';
import { roleGlyph } from '../glyphs';
import type { Shell } from '../region';
import { diagnosticsFor, type State, type Store } from '../store';
import { factTypeKind, typeText } from '../typekind';
import { applyAndSettle, failureText } from '../widgets/actions';
import { inlineConfirm, inlineName, uniqueId } from '../widgets/inline';
import { factNameProblem } from '../widgets/names';
import {
  actionBar, factKindLabel, header, renderChips, renderProblems, ruleChips, section, selectRule, setGlyph, type ChipItem,
} from './parts';

export type FactView = {
  element: HTMLElement;
  title: HTMLElement;
  render(state: State, info: FactInfo): void;
  leave(next?: string): void;
  rename(): void;
};

export function factView(store: Store, shell: Shell): FactView {
  const head = header(store);
  head.glyph.setAttribute('role', 'img');
  head.glyph.tabIndex = 0;
  const type = h('span', { class: 'inspector-type mono' });
  head.trailing.append(type);
  const titleHost = h('div', { class: 'inspector-title-host' });

  const requested = h('button', { type: 'button', role: 'switch', class: 'switch', 'data-action': 'request-output', 'aria-checked': 'false', id: uniqueId('request-output') });
  const requestedRow = h('div', { class: 'inspector-switch-row' }, h('label', { for: requested.id }, 'Requested output'), requested);

  const produced = section('Produced by');
  const producedChips = h('ul', { class: 'chips', 'aria-label': 'Produced by' });
  produced.body.append(producedChips);
  const read = section('Read by');
  const readChips = h('ul', { class: 'chips', 'aria-label': 'Read by' });
  read.body.append(readChips);
  const problems = section('Problems');
  const problemList = h('ul', { class: 'inspector-problems' });
  problems.body.append(problemList);

  const bar = actionBar('Remove input');
  const { edit, rename: renameButton, remove: deleteButton } = bar;

  const about = h('div', { class: 'inspector-about' }, bar.element, requestedRow);
  const element = h('div', { class: 'inspector-view inspector-fact' },
    head.element, titleHost, about, problems.element, produced.element, read.element);

  let current: FactInfo | undefined;
  let open: { fact: string; close(): void; element: HTMLElement; busy?: boolean } | undefined;
  const focusTitle = () => head.title.focus();

  edit.addEventListener('click', () => { if (current) void store.openInEditor({ fact: current.name }); });

  requested.addEventListener('click', async () => {
    if (!current || requested.getAttribute('aria-disabled') === 'true') return;
    const on = requested.getAttribute('aria-checked') !== 'true';
    await applyAndSettle(store, { op: 'set_requested', fact: current.name, requested: on });
  });

  function rename() {
    if (!current || open) return;
    const fact = current.name;
    let renamedTo = fact;
    const form = inlineName({
      label: `Rename fact ${fact}`,
      value: fact,
      action: 'Rename',
      validate: value => factNameProblem(value, store.state.graph, fact),
      submit: async value => {
        renamedTo = value;
        if (open) open.busy = true;
        const refusal = failureText(await applyAndSettle(store, { op: 'rename_fact', fact, to: value }));
        if (open) open.busy = false;
        // The store keeps a fact selection only while the name exists, so follow the rename.
        if (!refusal) store.select({ fact: renamedTo, rule: undefined, edge: undefined });
        return refusal;
      },
      announce: text => shell.announce(text),
      closed: how => {
        open = undefined;
        head.element.hidden = false;
        if (how === 'applied') focusTitle();
        else if (how !== 'left') renameButton.focus();
      },
    });
    head.element.hidden = true;
    titleHost.append(form.element);
    open = { fact, element: form.element, close: form.close };
    form.input.focus();
    form.input.select();
  }
  renameButton.addEventListener('click', rename);

  // Removes at once when no rule reads the input, else asks (deleteNote).
  deleteButton.addEventListener('click', () => {
    if (!current?.input || open) return;
    const fact = current.name;
    const op = { op: 'remove_input', fact } as const;
    const note = deleteNote(store.state.graph, { input: fact });
    if (!note) { void applyAndSettle(store, op); return; }
    const confirm = inlineConfirm({
      question: `Remove input ${fact}? ${note}`,
      confirm: 'Remove',
      submit: async () => failureText(await applyAndSettle(store, op)),
      announce: text => shell.announce(text),
      closed: how => {
        open = undefined;
        bar.actions.hidden = false;
        if (how !== 'applied') deleteButton.focus();
      },
    });
    bar.actions.hidden = true;
    bar.host.append(confirm.element);
    open = { fact, element: confirm.element, close: confirm.close };
    confirm.keep.focus();
  });

  const choose = (item: ChipItem) => selectRule(store, item.name);

  function render(state: State, info: FactInfo) {
    current = info;
    head.setIsolated(state.isolated);
    const key = factKey(info.name);
    head.setFoldHub(isFoldableHub(state.graph, key) ? { key, degree: hubDegree(state.graph, key), folded: state.foldedHubs.has(key) } : undefined);
    const glyph = roleGlyph(info);
    setGlyph(head.glyph, glyph);
    head.glyph.dataset.tone = glyph === 'flag' ? 'primary' : glyph === 'circle-alert' ? 'error' : '';
    const kind = factKindLabel(info);
    head.glyph.setAttribute('aria-label', kind);
    head.glyph.dataset.tip = kind;
    setText(head.title, info.name);
    setText(type, info.type);
    // The tooltip adds the kind where the spelling does not say it, as for a named type.
    type.dataset.tip = typeText(info.type, factTypeKind(info, state.model, state.check));

    const contract = state.model.outputs;
    requestedRow.hidden = !info.producers.length && !info.requested;
    requested.setAttribute('aria-checked', String(info.requested));
    const locked = contract.editable ? undefined : `${contract.type} is declared outside this package`;
    requested.setAttribute('aria-disabled', String(!!locked));
    if (locked) requested.dataset.tip = locked;
    else delete requested.dataset.tip;

    produced.element.hidden = !info.producers.length;
    read.element.hidden = !info.readers.length;
    setText(produced.count, String(info.producers.length));
    setText(read.count, String(info.readers.length));
    renderChips(producedChips, ruleChips(state.graph, info.producers, 'Produced by'), choose);
    renderChips(readChips, ruleChips(state.graph, info.readers, 'Read by'), choose);

    const diagnostics = diagnosticsFor(state, { fact: info.name });
    problems.element.hidden = !diagnostics.length;
    setText(problems.count, diagnostics.length ? String(diagnostics.length) : '');
    renderProblems(problemList, diagnostics, store, focusTitle);

    deleteButton.hidden = !info.input;
    const inputsLocked = !state.model.inputs.editable;
    deleteButton.setAttribute('aria-disabled', String(inputsLocked));
    deleteButton.dataset.tip = inputsLocked ? `${state.model.inputs.type} is declared outside this package` : 'Remove input';
  }

  function leave(next?: string) {
    if (open && open.fact !== next && !open.busy && !holdsFocus(open.element)) open.close();
  }

  return { element, title: head.title, render, leave, rename };
}
