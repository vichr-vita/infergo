// The inspector's rule view: the header, the action row (Edit, Rename, Delete,
// and the file and line), the requirement (edited in place), the rule's
// problems, and Reads and Results as chips with the Add read picker and the
// Add result form.
import { addReadOp, deleteNote, hubDegree, isFoldableHub, ruleKey } from '../derive';
import { h, holdsFocus, setText } from '../dom';
import { chipMark, typeGlyph } from '../glyphs';
import { icon } from '../icons';
import type { Diagnostic, Fix, Op, Rule } from '../protocol';
import type { Shell } from '../region';
import { diagnosticsFor, pendingRead, type State, type Store } from '../store';
import { declaredTypeKind, typeText } from '../typekind';
import { applyAndSettle, failureText } from '../widgets/actions';
import { combobox, type Combobox } from '../widgets/combobox';
import { inlineConfirm, inlineName, submitOnEnter, uniqueId } from '../widgets/inline';
import { factNameProblem, modelTypes, requirementIsEmpty, ruleNameProblem, typeProblem, withLeadingName } from '../widgets/names';
import { readOptions } from '../widgets/pickers';
import {
  actionBar, disable, header, iconButton, renderChips, renderProblems, section, selectFact, setGlyph, type ChipItem,
} from './parts';

type Kind = 'read' | 'produce';

export type RuleView = {
  element: HTMLElement;
  title: HTMLElement;
  render(state: State, rule: Rule): void;
  /** Closes open editors that belong to a rule other than `next`, unless they hold focus or are busy. */
  leave(next?: string): void;
  openAddRead(opener?: HTMLElement): void;
  rename(): void;
};

export function ruleView(store: Store, shell: Shell): RuleView {
  const head = header(store);
  setGlyph(head.glyph, 'square-function');
  head.glyph.classList.add('inspector-tile');
  // A rule's name is set in the interface font, as on the canvas; fact names stay mono.
  head.title.classList.remove('mono');
  const readOnly = h('span', { class: 'badge badge-warning', tabindex: '0' }, icon('lock'), 'Read-only');
  head.trailing.append(readOnly);
  const titleHost = h('div', { class: 'inspector-title-host' });

  const bar = actionBar('Delete rule');
  const { edit, where, rename: renameButton, remove: deleteButton } = bar;

  const typesId = uniqueId('inspector-types');
  const types = h('datalist', { id: typesId });
  const requirementHint = h('span', { class: 'sr-only', id: uniqueId('requirement-hint') }, 'Enter saves, Shift Enter adds a line, Esc cancels.');
  const requirement = h('div', { class: 'inspector-requirement', role: 'button', tabindex: '0' });
  const requirementHost = h('div', { class: 'inspector-requirement-host' });
  const about = h('div', { class: 'inspector-about' }, bar.element, requirement, requirementHost, requirementHint, types);

  const problems = section('Problems');
  const problemList = h('ul', { class: 'inspector-problems' });
  problems.body.append(problemList);

  const addRead = iconButton('plus', 'Add read', 'add-read', { kbd: 'A', small: true });
  addRead.setAttribute('aria-expanded', 'false');
  const reads = section('Reads', addRead);
  const readChips = h('ul', { class: 'chips', 'aria-label': 'Reads' });
  const readHost = h('div', { class: 'inspector-host' });
  reads.body.append(readHost, readChips);

  const addResult = iconButton('plus', 'Add result', 'add-result', { small: true });
  addResult.setAttribute('aria-expanded', 'false');
  const results = section('Results', addResult);
  const resultChips = h('ul', { class: 'chips', 'aria-label': 'Results' });
  const resultHost = h('div', { class: 'inspector-host' });
  results.body.append(resultHost, resultChips);


  const element = h('div', { class: 'inspector-view inspector-rule' },
    head.element, titleHost, about, problems.element, reads.element, results.element);

  // The rule shown. Open editors belong to the rule they were opened for.
  let current: Rule | undefined;
  let picker: { rule: string; box: Combobox; opener?: HTMLElement } | undefined;
  // `busy` while its operation is in flight: a rename changes the rule's id, and that must not close it.
  let open: { rule: string; close(): void; element: HTMLElement; busy?: boolean } | undefined;

  const structuralOff = () => !!current?.unsupported;
  const focusTitle = () => head.title.focus();
  const chipButton = (list: HTMLElement, fact: string) =>
    list.querySelector<HTMLElement>(`:scope > li[data-key="${CSS.escape(fact)}"] > .chip-main`) ?? undefined;

  // The chip to focus after `fact` leaves `list`: the next one, else the previous, else the section's + button.
  const neighbourAfterRemoval = (list: HTMLElement, fact: string, fallback: HTMLElement) => {
    const keys = [...list.children].map(li => (li as HTMLElement).dataset.key!).filter(key => !key.startsWith('+'));
    const at = keys.indexOf(fact);
    const next = keys[at + 1] ?? keys[at - 1];
    return () => (next && chipButton(list, next) ? chipButton(list, next)!.focus() : fallback.focus());
  };

  async function removeFact(kind: Kind, fact: string) {
    if (!current || structuralOff()) return;
    const op: Op = kind === 'read' ? { op: 'remove_read', rule: current.id, fact } : { op: 'remove_produce', rule: current.id, fact };
    const list = kind === 'read' ? readChips : resultChips;
    const refocus = neighbourAfterRemoval(list, fact, kind === 'read' ? addRead : addResult);
    const result = await applyAndSettle(store, op);
    if (result.kind === 'ok') refocus();
  }

  edit.addEventListener('click', () => { if (current) void store.openInEditor({ rule: current.id }); });

  // ---- Requirement ----------------------------------------------------------

  function editRequirement() {
    if (!current || open) return;
    const rule = current;
    const textarea = h('textarea', {
      class: 'field inspector-requirement-edit', rows: '2', 'aria-label': `Requirement of ${rule.id}`,
      'aria-describedby': requirementHint.id, enterkeyhint: 'done',
    });
    const message = h('p', { class: 'inline-message' });
    const form = h('div', { class: 'inspector-requirement-form' }, textarea, message);
    textarea.value = rule.requirement;
    const grow = () => { textarea.style.height = 'auto'; textarea.style.height = `${textarea.scrollHeight + 2}px`; };
    let done = false;
    const close = (focusBack: boolean) => {
      if (done) return;
      done = true;
      form.remove();
      open = undefined;
      requirement.hidden = false;
      if (focusBack) requirement.focus();
    };
    const save = async (focusBack: boolean) => {
      if (done) return;
      const text = withLeadingName(textarea.value, rule.id);
      if (text === withLeadingName(rule.requirement, rule.id)) { close(focusBack); return; }
      if (requirementIsEmpty(text, rule.id)) {
        message.textContent = `Write what ${rule.id} does after its name.`;
        shell.announce(message.textContent);
        if (!focusBack) close(false);
        return;
      }
      const refusal = failureText(await applyAndSettle(store, { op: 'set_requirement', rule: rule.id, text }));
      if (refusal && focusBack) { message.textContent = refusal; textarea.focus(); return; }
      close(focusBack);
    };
    textarea.addEventListener('input', () => { grow(); message.textContent = ''; });
    textarea.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void save(true); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
    });
    textarea.addEventListener('blur', () => { if (!done) void save(false); });
    requirement.hidden = true;
    requirementHost.append(form);
    open = { rule: rule.id, element: form, close: () => close(false) };
    grow();
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }
  requirement.addEventListener('click', editRequirement);
  requirement.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    editRequirement();
  });

  // ---- Rename and delete ----------------------------------------------------

  function rename() {
    if (!current || open) return;
    const rule = current;
    const form = inlineName({
      label: `Rename rule ${rule.id}`,
      value: rule.id,
      action: 'Rename',
      validate: value => ruleNameProblem(value, store.state.graph, rule.id),
      submit: async value => {
        if (open) open.busy = true;
        const refusal = failureText(await applyAndSettle(store, { op: 'rename_rule', rule: rule.id, to: value }));
        if (open) open.busy = false;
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
    form.input.classList.replace('mono', 'rule-name');
    head.element.hidden = true;
    titleHost.append(form.element);
    open = { rule: rule.id, element: form.element, close: form.close };
    form.input.focus();
    form.input.select();
  }
  renameButton.addEventListener('click', rename);

  // Deletes at once when nothing else goes with the rule, else asks (deleteNote).
  function deleteRule() {
    if (!current || open) return;
    const rule = current;
    const op: Op = { op: 'delete_rule', rule: rule.id };
    const note = deleteNote(store.state.graph, { rule: rule.id });
    if (!note) { void applyAndSettle(store, op); return; }
    const confirm = inlineConfirm({
      question: `Delete ${rule.id}? ${note}`,
      confirm: 'Delete',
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
    open = { rule: rule.id, element: confirm.element, close: confirm.close };
    confirm.keep.focus();
  }
  deleteButton.addEventListener('click', deleteRule);

  // ---- Add read -------------------------------------------------------------

  function openAddRead(opener?: HTMLElement) {
    if (!current || structuralOff()) {
      if (current?.unsupported) shell.announce(current.unsupported);
      return;
    }
    if (picker) { picker.box.input.focus(); return; }
    const rule = current.id;
    let previewed: Op | undefined;
    let added: string | undefined;
    const box = combobox({
      label: `Add read to ${rule}`,
      placeholder: 'Add read',
      empty: 'No fact matches',
      options: query => readOptions(store.state.graph, rule, query)
        .map(option => ({ key: option.fact, name: option.fact, type: option.type, note: option.reason ?? option.origin, disabled: !!option.reason })),
      active: option => {
        if (option) { previewed = addReadOp(store.state.graph, option.key, rule); store.previewOp(previewed); }
        else if (previewed) { store.clearPreview(previewed); previewed = undefined; }
      },
      choose: async option => {
        added = option.key;
        return failureText(await applyAndSettle(store, addReadOp(store.state.graph, option.key, rule)));
      },
      announce: text => shell.announce(text),
      closed: how => {
        const back = picker?.opener;
        picker = undefined;
        addRead.setAttribute('aria-expanded', 'false');
        if (how === 'chosen' && added && chipButton(readChips, added)) { chipButton(readChips, added)!.focus(); return; }
        if (how === 'left') return;
        (back?.isConnected && !back.hidden ? back : addRead).focus();
      },
    });
    picker = { rule, box, opener };
    addRead.setAttribute('aria-expanded', 'true');
    readHost.append(box.element);
    box.input.focus();
  }
  addRead.addEventListener('click', () => (picker ? picker.box.close() : openAddRead(addRead)));

  // ---- Add result -----------------------------------------------------------

  function openAddResult() {
    if (current?.unsupported) { shell.announce(current.unsupported); return; }
    if (!current || open) return;
    const rule = current.id;
    const name = h('input', { type: 'text', class: 'field mono', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', placeholder: 'name', 'aria-label': 'Result name' });
    const type = h('input', { type: 'text', class: 'field mono', list: typesId, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', placeholder: 'type', 'aria-label': 'Go type' });
    const message = h('p', { class: 'inline-message', id: uniqueId('result-message') });
    name.setAttribute('aria-describedby', message.id);
    type.setAttribute('aria-describedby', message.id);
    const cancel = h('button', { type: 'button', class: 'btn btn-sm btn-ghost' }, 'Cancel');
    const form = h('form', { class: 'inspector-form', novalidate: true, 'aria-label': `Add a result to ${rule}` },
      h('div', { class: 'inspector-pair' }, name, type),
      h('span', { class: 'inline-actions' }, h('button', { type: 'submit', class: 'btn btn-sm btn-primary' }, 'Add'), cancel), message);
    submitOnEnter(type, form);
    const close = (focus: HTMLElement | undefined) => {
      form.remove();
      open = undefined;
      addResult.setAttribute('aria-expanded', 'false');
      focus?.focus();
    };
    for (const field of [name, type]) field.addEventListener('input', () => { message.textContent = ''; field.removeAttribute('aria-invalid'); });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const fact = name.value.trim();
      const goType = type.value.trim();
      const nameProblem = factNameProblem(fact, store.state.graph);
      const problem = nameProblem ?? typeProblem(goType);
      if (problem) {
        message.textContent = problem;
        (nameProblem ? name : type).setAttribute('aria-invalid', 'true');
        shell.announce(problem);
        return;
      }
      const refusal = failureText(await applyAndSettle(store, { op: 'add_produce', rule, fact, type: goType }));
      if (refusal) { message.textContent = refusal; return; }
      close(undefined);
      (chipButton(resultChips, fact) ?? addResult).focus();
    });
    form.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close(addResult);
    });
    cancel.addEventListener('click', () => close(addResult));
    addResult.setAttribute('aria-expanded', 'true');
    resultHost.append(form);
    open = { rule, element: form, close: () => close(undefined) };
    name.focus();
  }
  addResult.addEventListener('click', () => (open?.element.matches('.inspector-form') ? open.close() : openAddResult()));

  // ---- Render ---------------------------------------------------------------

  const light = (item: ChipItem | undefined) => {
    if (item) store.highlight(item.name);
    else if (store.state.highlight) store.highlight(undefined);
  };
  const choose = (item: ChipItem) => {
    selectFact(store, item.name);
  };

  function chips(state: State, rule: Rule, kind: Kind): ChipItem[] {
    const facts = kind === 'read' ? rule.reads : rule.produces;
    const items: ChipItem[] = facts.map(fact => {
      const errors = diagnosticsFor(state, { rule: rule.id, fact: fact.name }).some(diagnostic => diagnostic.severity === 'error');
      const typeKind = declaredTypeKind(fact, state.model, state.check);
      return {
        key: fact.name, kind: 'fact', name: fact.name, tip: typeText(fact.type, typeKind), glyph: typeGlyph(typeKind), error: errors,
        mark: chipMark(state.graph.facts.get(fact.name)),
        label: `${kind === 'read' ? 'Reads' : 'Produces'} ${fact.name} ${fact.type}`,
        remove: {
          label: `${kind === 'read' ? 'Remove read' : 'Remove result'} ${fact.name}`,
          run: () => void removeFact(kind, fact.name),
          ...(rule.unsupported ? { disabled: rule.unsupported } : {}),
        },
      } satisfies ChipItem;
    });
    const pending = kind === 'read' ? pendingRead(state, rule.id) : undefined;
    if (pending) items.push({ key: `+${pending.name}`, kind: 'fact', name: pending.name, tip: pending.type, glyph: 'plus', pending: true, label: `${pending.name}, would be added` });
    return items;
  }

  function render(state: State, rule: Rule) {
    current = rule;
    head.setIsolated(state.isolated);
    const key = ruleKey(rule.id);
    head.setFoldHub(isFoldableHub(state.graph, key) ? { key, degree: hubDegree(state.graph, key), folded: state.foldedHubs.has(key) } : undefined);
    types.replaceChildren(...modelTypes(state.model).map(type => h('option', { value: type })));
    setText(head.title, rule.id);
    setText(where, `${rule.file}:${rule.line}`);
    readOnly.hidden = !rule.unsupported;
    readOnly.dataset.tip = rule.unsupported ? `Structural edits are off: ${rule.unsupported}` : '';
    disable(addRead, rule.unsupported, 'Add read');
    disable(addResult, rule.unsupported, 'Add result');

    if (!open || open.element.parentElement !== requirementHost) {
      setText(requirement, rule.requirement || 'Add a requirement');
      requirement.classList.toggle('inspector-placeholder', !rule.requirement);
      requirement.setAttribute('aria-label', `Requirement: ${rule.requirement || 'none written'}. Press Enter to edit.`);
    }

    const diagnostics = ruleDiagnostics(state, rule);
    problems.element.hidden = !diagnostics.length;
    setText(problems.count, diagnostics.length ? String(diagnostics.length) : '');
    renderProblems(problemList, diagnostics, store, focusTitle);

    setText(reads.count, rule.reads.length ? String(rule.reads.length) : '');
    setText(results.count, rule.produces.length ? String(rule.produces.length) : '');
    renderChips(readChips, chips(state, rule, 'read'), choose, light);
    renderChips(resultChips, chips(state, rule, 'produce'), choose, light);
    picker?.box.refresh();
  }

  function leave(next?: string) {
    if (open && open.rule !== next && !open.busy && !holdsFocus(open.element)) open.close();
    if (picker && picker.rule !== next && !holdsFocus(picker.box.element)) picker.box.close();
  }

  return { element, title: head.title, render, rename, openAddRead, leave };
}

/** Every diagnostic about the rule, with the pruned note when no output needs it. */
function ruleDiagnostics(state: State, rule: Rule): Diagnostic[] {
  const list = diagnosticsFor(state, { rule: rule.id }).filter(diagnostic => diagnostic.kind !== 'unused_rule');
  if (state.check?.pruned.includes(rule.id)) {
    const reported = diagnosticsFor(state, { rule: rule.id }).find(diagnostic => diagnostic.kind === 'unused_rule');
    const output = rule.produces[0];
    const fixes: Fix[] = reported?.fixes ?? [
      ...(output ? [{ label: `Request ${output.name}`, op: { op: 'set_requested', fact: output.name, requested: true } } satisfies Fix] : []),
      { label: `Delete ${rule.id}`, op: { op: 'delete_rule', rule: rule.id } },
    ];
    list.push({ severity: 'warning', kind: 'unused_rule', rule: rule.id, message: reported?.message ?? 'Not needed by any requested output.', fixes });
  }
  return list;
}
