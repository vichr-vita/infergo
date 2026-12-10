// The page's single source of truth. Regions turn input into the actions below
// and turn State into pixels; they never call each other or the Api. The store
// owns the pick up, aim, drop machine for all three input routes (pointer,
// click, keyboard) and every server call. README.md has a worked example.
import type { Api, Connection, Result } from './api';
import {
  addReadOp, clusterForNode, deriveGraph, edgeKey, factKey, isFoldableHub, renamedFact, renamedRule, ruleFiles, ruleKey, sameOp, verdict, verdictMessage, verdicts,
  type Edge, type FactInfo, type Graph, type Verdict,
} from './derive';
import type {
  ApplyReply, Change, Check, Diagnostic, Fact, History, Layout, Model, Op, OpenReply, OpenRequest, Receipt, Refusal, Rule, Values,
} from './protocol';

export type { CompactMap, Edge, FileScope, Graph, Lineage, Verdict, Wire } from './derive';

/**
 * The diff shown before anything is written. `loading` until the server
 * answers; `ready` with one Change per touched declaration; `refused` when the
 * server declined the op (for example a file that does not parse); `failed`
 * when the request itself failed.
 */
export type Preview =
  | { op: Op; state: 'loading' }
  | { op: Op; state: 'ready'; changes: Change[] }
  | { op: Op; state: 'refused'; refusal: Refusal }
  | { op: Op; state: 'failed'; error: string };

/**
 * A fact that has been picked up. `verdicts` holds the answer for every rule,
 * computed once on hold, so regions can outline valid targets and dim the rest
 * without asking. `over` is the rule being aimed at and `verdict` its entry.
 */
export type Held = {
  fact: Fact;
  verdicts: ReadonlyMap<string, Verdict>;
  over?: string;
  verdict?: Verdict;
};

/** What the toast reports: the newest receipt, a refusal, a failed request, an info notice, or where Edit opened. */
export type Notice =
  /** `about` names the rules and facts the write was about, nearest first; the toast's Edit opens the first rule of them that exists. */
  | { kind: 'receipt'; action: 'apply' | 'undo' | 'redo'; receipt: Receipt; about?: readonly Selection[] }
  | { kind: 'refusal'; refusal: Refusal }
  | { kind: 'error'; message: string }
  /** Something that changed no Go file, such as Organize. `action` is its one button. */
  | { kind: 'info'; message: string; action?: { label: string; run: () => void } }
  /** The code editor was asked to show `file` at `line`: the quiet confirmation of Edit. */
  | { kind: 'opened'; file: string; line: number };

/**
 * What the user selected: a rule node, a fact node, or an edge. Callers pass
 * the whole selection, with at most one of `rule`, `fact`, and `edge` set.
 */
export type Selection = { rule?: string; fact?: string; edge?: Edge };

export type State = {
  /** The newest model from the server, replaced whole on every model event. */
  model: Model;
  /** Derived from `model` by deriveGraph; replaced together with it. */
  graph: Graph;
  /** The newest compiler verdict. Its revision may trail `model.revision`; see checkPending. */
  check?: Check;
  /** Scenario snapshots, present only while values are enabled (stretch goal). */
  values?: Values;
  /** Whether scenario runs are on for the session. Off at start. */
  valuesEnabled: boolean;
  /** Case id picked in the header's Scenario select. */
  scenario?: string;
  /** The undo journal from the server. */
  history: History;
  selection: Selection;
  /** The fact lit everywhere: hovered or focused anywhere, cleared on leave. */
  highlight?: string;
  /** The fact being carried, while a pick up, aim, drop gesture is in progress. */
  held?: Held;
  /** The pending diff, for an aimed drop or an arbitrary op (remove button hover, fix link focus). */
  preview?: Preview;
  /** The newest receipt or refusal, for the toast and the live region. */
  notice?: Notice;
  /** Event stream state. */
  connection: Connection;
  /** Which Api backs the page. The page names the mock. */
  backend: Api['kind'];
  /** Number of apply, undo, and redo requests in flight. */
  writing: number;
  /** The header's Find text, trimmed and lower-cased. Regions filter with matchesQuery. */
  query: string;
  /** Whether the selected node's causal lineage is isolated on the canvas (F). Cleared when selection clears. */
  isolated: boolean;
  /** Active file scope paths selected in the top bar. Empty means all files. */
  fileFilter: ReadonlySet<string>;
  /** Foldable hub node keys (`fact:...` or `rule:...`) whose resting wires are hidden. */
  foldedHubs: ReadonlySet<string>;
  /** View-only Compact Results mode: 1:1 derived facts fold into their producer rule cards. */
  compactResults: boolean;
  /** View-only collapsed Go source files rendered as cluster meta-nodes (only active with >= 2 rule-bearing files). */
  collapsedFiles: ReadonlySet<string>;
};

type Watcher = { run(state: State): void };

export type WatchOptions<T> = {
  /** Defaults to Object.is, or element-wise Object.is when both values are arrays. */
  equals?: (a: T, b: T) => boolean;
  /** Call the listener once right away. Default true, so a mount renders immediately. */
  immediate?: boolean;
};

/** Object.is, extended element-wise to arrays, so a selector can return a tuple of slices. */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((value, index) => Object.is(value, b[index]));
}

export class Store {
  #api: Api;
  #state: State;
  #watchers = new Set<Watcher>();
  #notifying = false;
  #dirty = false;
  #previewSeq = 0;
  #unsubscribe?: () => void;
  #contexts = new Map<number, WriteContext>();
  #restoring?: { revision: number; selection: Selection; about: readonly Selection[] };
  #restoreListeners = new Set<(focus: Selection) => void>();

  private constructor(api: Api, model: Model) {
    this.#api = api;
    const graph = deriveGraph(model);
    this.#state = {
      model, graph, valuesEnabled: false, history: { entries: [], cursor: 0 },
      selection: {}, connection: 'connecting', backend: api.kind, writing: 0,
      query: '', isolated: false, fileFilter: new Set(), foldedHubs: new Set(),
      compactResults: false, collapsedFiles: new Set(),
    };
  }

  /** Loads the model, then opens the event stream. Fails as a value when the model cannot be loaded. */
  static async connect(api: Api): Promise<Result<Store>> {
    const first = await api.model();
    if (first.kind !== 'ok') return first;
    const store = new Store(api, first.value);
    store.#listen();
    return { kind: 'ok', value: store };
  }

  get state(): State {
    return this.#state;
  }

  /**
   * Calls `listener` whenever `selector(state)` changes. Return a tuple of the
   * slices a region reads, and it rerenders only when one of them changes:
   * `store.watch(s => [s.model, s.selection.rule], ([model, rule]) => ...)`.
   * State is replaced immutably, so reference comparison is exact. Returns the
   * unsubscribe function.
   */
  watch<T>(selector: (state: State) => T, listener: (value: T, state: State) => void, options: WatchOptions<T> = {}): () => void {
    const equals = options.equals ?? shallowEqual;
    let previous = selector(this.#state);
    const watcher: Watcher = {
      run(state) {
        const next = selector(state);
        if (equals(previous, next)) return;
        previous = next;
        try {
          listener(next, state);
        } catch (error) {
          console.error('A store listener failed', error);
        }
      },
    };
    this.#watchers.add(watcher);
    if (options.immediate ?? true) listener(previous, this.#state);
    return () => { this.#watchers.delete(watcher); };
  }

  /** Stops the event stream and drops every watcher. */
  dispose() {
    this.#unsubscribe?.();
    this.#watchers.clear();
  }

  // ---- Selection and highlight ------------------------------------------

  /** Replaces the selection: `{ rule }`, `{ fact }`, `{ edge }`, or `{}` for nothing. */
  select(selection: Selection) {
    const current = this.#state.selection;
    const same = current.rule === selection.rule && current.fact === selection.fact
      && (current.edge && selection.edge ? edgeKey(current.edge) === edgeKey(selection.edge) : current.edge === selection.edge);
    const nextIsolated = hasSelection(selection) ? this.#state.isolated : false;
    const nextCollapsed = this.#expandForKeys(selectionKeys(selection));
    if (!same || nextIsolated !== this.#state.isolated || nextCollapsed) {
      this.#set({
        selection: same ? current : { ...selection },
        isolated: nextIsolated,
        ...(nextCollapsed ? { collapsedFiles: nextCollapsed } : {}),
      });
    }
  }

  /** Turns lineage isolation on or off. Has no effect when nothing is selected. */
  setIsolated(isolated: boolean) {
    const next = isolated && hasSelection(this.#state.selection);
    if (next !== this.#state.isolated) this.#set({ isolated: next });
  }

  /** Toggles lineage isolation for the current selection. */
  toggleIsolate() {
    this.setIsolated(!this.#state.isolated);
  }

  /** Lights one fact everywhere, or clears the light. */
  highlight(fact?: string) {
    if (this.#state.highlight !== fact) this.#set({ highlight: fact });
  }

  // ---- Pick up, aim, drop -------------------------------------------------

  /** Picks a fact up and computes a verdict for every rule. Replaces a fact already held. */
  hold(fact: string) {
    const info = this.#state.graph.facts.get(fact);
    if (!info) return;
    this.#previewSeq++;
    const nextCollapsed = this.#expandForKeys([factKey(fact)]);
    this.#set({
      held: { fact: { name: info.name, type: info.type }, verdicts: verdicts(this.#state.graph, fact) },
      preview: undefined,
      ...(nextCollapsed ? { collapsedFiles: nextCollapsed } : {}),
    });
  }

  /** Aims the held fact at a rule, or at nothing. A valid target gets a preview; an invalid one only its verdict. */
  aim(rule?: string) {
    const held = this.#state.held;
    if (!held || held.over === rule) return;
    if (!rule) {
      this.#previewSeq++;
      this.#set({ held: { fact: held.fact, verdicts: held.verdicts }, preview: undefined });
      return;
    }
    const result = held.verdicts.get(rule) ?? verdict(this.#state.graph, held.fact.name, rule);
    const nextCollapsed = this.#expandForKeys([ruleKey(rule)]);
    this.#set({ held: { ...held, over: rule, verdict: result }, ...(nextCollapsed ? { collapsedFiles: nextCollapsed } : {}) });
    if (result.ok) void this.#requestPreview(addReadOp(this.#state.graph, held.fact.name, rule));
    else { this.#previewSeq++; this.#set({ preview: undefined }); }
  }

  /**
   * Applies exactly the previewed op. With no target it cancels. On an invalid
   * target, or a preview the server refused, it reports why and writes nothing.
   * The target becomes the selected rule, so the inspector keeps showing it.
   */
  async drop(): Promise<void> {
    const { held, preview, graph } = this.#state;
    if (!held) return;
    if (!held.over) { this.cancel(); return; }
    const target = held.over;
    const result = held.verdict ?? verdict(graph, held.fact.name, target);
    if (!result.ok) {
      const message = `No drop here. ${verdictMessage(result, held.fact.name, target, graph)}.`;
      const reason: Refusal['reason'] = result.reason === 'cycle' ? 'cycle' : result.reason === 'unsupported' ? 'unsupported' : 'exists';
      this.cancel();
      this.#set({ notice: { kind: 'refusal', refusal: { reason, message, ...(result.reason === 'cycle' ? { related: result.path } : {}) } } });
      return;
    }
    const expected = addReadOp(graph, held.fact.name, target);
    if (preview && sameOp(preview.op, expected) && preview.state === 'refused') {
      this.cancel();
      this.#set({ notice: { kind: 'refusal', refusal: preview.refusal } });
      return;
    }
    const op = preview && sameOp(preview.op, expected) ? preview.op : expected;
    this.#previewSeq++;
    this.#set({ held: undefined, preview: undefined, selection: { rule: target } });
    await this.apply(op);
  }

  /** Puts the held fact down and clears its preview. Nothing is written. */
  cancel() {
    if (!this.#state.held) return;
    this.#previewSeq++;
    this.#set({ held: undefined, preview: undefined });
  }

  // ---- Previews of arbitrary ops ------------------------------------------

  /** Shows what an op would change, for a remove button under the pointer or a focused fix link. */
  previewOp(op: Op) {
    void this.#requestPreview(op);
  }

  /** Clears the preview. With an op, clears it only if it is still that op's, so a late leave cannot clear a newer preview. */
  clearPreview(op?: Op) {
    const preview = this.#state.preview;
    if (!preview || (op && !sameOp(op, preview.op))) return;
    this.#previewSeq++;
    this.#set({ preview: undefined });
  }

  // ---- Writes -------------------------------------------------------------

  /** Applies an op. The new model arrives on the event stream; the receipt or refusal lands in `notice`. */
  apply(op: Op): Promise<Result<ApplyReply>> {
    return this.#write('apply', () => this.#api.apply(op), op);
  }

  undo(): Promise<Result<ApplyReply>> {
    return this.#write('undo', () => this.#api.undo());
  }

  redo(): Promise<Result<ApplyReply>> {
    return this.#write('redo', () => this.#api.redo());
  }

  /** Shows a rule or a fact in the code editor. The place it opened, or the failure, lands in `notice`. */
  async openInEditor(target: OpenRequest): Promise<Result<OpenReply>> {
    const result = await this.#api.open(target);
    this.#set({ notice: result.kind === 'ok' ? { kind: 'opened', file: result.value.file, line: result.value.line } : noticeFor(result) });
    return result;
  }

  /** The saved node positions. */
  loadLayout(): Promise<Result<Layout>> {
    return this.#api.layout();
  }

  /** Replaces the saved node positions. A failure lands in `notice`. */
  async saveLayout(layout: Layout): Promise<Result<void>> {
    const result = await this.#api.saveLayout(layout);
    if (result.kind !== 'ok') this.#set({ notice: noticeFor(result) });
    return result;
  }

  /** Shows a notice that no request produced, such as the receipt of Organize with its Undo. */
  notify(notice: Notice) {
    this.#set({ notice });
  }

  /** Turns scenario runs on or off. Values clear when turned off. */
  async setValues(enabled: boolean): Promise<Result<void>> {
    const result = await this.#api.setValues(enabled);
    if (result.kind === 'ok') this.#set({ valuesEnabled: enabled, ...(enabled ? {} : { values: undefined }) });
    else this.#set({ notice: noticeFor(result) });
    return result;
  }

  /**
   * Calls `listener` once an undo or redo has landed in the model, with the node
   * to focus: the rule or fact of the selection it gave back, else the nearest
   * node the undone write was about. The canvas moves focus there.
   */
  onRestore(listener: (focus: Selection) => void): () => void {
    this.#restoreListeners.add(listener);
    return () => this.#restoreListeners.delete(listener);
  }

  /** Clears the notice. */
  dismissNotice() {
    if (this.#state.notice) this.#set({ notice: undefined });
  }

  // ---- Shell state ---------------------------------------------------------

  setQuery(text: string) {
    const query = text.trim().toLocaleLowerCase();
    if (query !== this.#state.query) this.#set({ query });
  }

  /**
   * Toggles `file` in the top-bar file scope. Single click (`multi = false`)
   * selects just that file, or clears the filter when it is already the only
   * active file. Multi-select (`multi = true`, Shift/Cmd/Ctrl-click) adds or
   * removes `file` without disturbing other active files.
   */
  toggleFileFilter(file: string, multi = false) {
    if (!this.#state.model.files.some(entry => entry.path === file)) return;
    const current = this.#state.fileFilter;
    const next = new Set<string>(multi ? current : []);
    if (multi) {
      if (next.has(file)) next.delete(file);
      else next.add(file);
    } else if (!(current.size === 1 && current.has(file))) {
      next.add(file);
    }
    this.#set({ fileFilter: next });
  }

  /** Replaces the active file scope with `files` (keeping only files present in the model). */
  setFileFilter(files: Iterable<string>) {
    const known = new Set(this.#state.model.files.map(entry => entry.path));
    const next = new Set<string>();
    for (const file of files) if (known.has(file)) next.add(file);
    const current = this.#state.fileFilter;
    if (next.size === current.size && [...next].every(file => current.has(file))) return;
    this.#set({ fileFilter: next });
  }

  /** Clears the active file scope. */
  clearFileFilter() {
    if (this.#state.fileFilter.size) this.#set({ fileFilter: new Set() });
  }

  /** Toggles resting-wire folding for hub node `key` (`fact:...` or `rule:...`). */
  toggleFoldHub(key: string) {
    const current = this.#state.foldedHubs;
    if (!current.has(key) && !isFoldableHub(this.#state.graph, key)) return;
    const next = new Set(current);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    this.#set({ foldedHubs: next });
  }

  /** Replaces folded hubs with `keys`, keeping only keys that are foldable hubs in the current graph. */
  setFoldedHubs(keys: Iterable<string>) {
    const next = new Set<string>();
    for (const key of keys) if (isFoldableHub(this.#state.graph, key)) next.add(key);
    const current = this.#state.foldedHubs;
    if (next.size === current.size && [...next].every(key => current.has(key))) return;
    this.#set({ foldedHubs: next });
  }

  /** Unfolds all folded hub nodes. */
  unfoldAllHubs() {
    if (this.#state.foldedHubs.size) this.#set({ foldedHubs: new Set() });
  }

  /** Toggles view-only Compact Results mode. */
  toggleCompactResults() {
    this.setCompactResults(!this.#state.compactResults);
  }

  /** Sets view-only Compact Results mode on or off. */
  setCompactResults(on: boolean) {
    if (this.#state.compactResults !== on) this.#set({ compactResults: on });
  }

  /** Toggles collapsed file cluster state for `file` (requires >= 2 rule-bearing files to collapse). */
  toggleCollapseFile(file: string) {
    const current = this.#state.collapsedFiles;
    if (current.has(file)) {
      this.expandFile(file);
      return;
    }
    const activeFiles = ruleFiles(this.#state.graph);
    if (activeFiles.size < 2 || !activeFiles.has(file)) return;
    const next = new Set(current);
    next.add(file);
    const clearSelection = selectionKeys(this.#state.selection).some(key => clusterForNode(this.#state.graph, key, next) === file);
    this.#set({
      collapsedFiles: next,
      ...(clearSelection ? { selection: {}, isolated: false } : {}),
    });
  }

  /** Replaces collapsed files with `files`, keeping only rule-bearing files when >= 2 rule-bearing files exist. */
  setCollapsedFiles(files: Iterable<string>) {
    const activeFiles = ruleFiles(this.#state.graph);
    const next = new Set<string>();
    if (activeFiles.size >= 2) {
      for (const file of files) if (activeFiles.has(file)) next.add(file);
    }
    const current = this.#state.collapsedFiles;
    if (next.size === current.size && [...next].every(file => current.has(file))) return;
    this.#set({ collapsedFiles: next });
  }

  /** Expands one collapsed file cluster if currently collapsed. */
  expandFile(file: string) {
    if (!this.#state.collapsedFiles.has(file)) return;
    const next = new Set(this.#state.collapsedFiles);
    next.delete(file);
    this.#set({ collapsedFiles: next });
  }

  /** Expands all collapsed file clusters. */
  expandAllFiles() {
    if (this.#state.collapsedFiles.size) this.#set({ collapsedFiles: new Set() });
  }

  setScenario(scenario?: string) {
    this.#set({ scenario });
  }

  // ---- Internals -----------------------------------------------------------

  /** Returns an updated `collapsedFiles` set with any file containing `keys` expanded, or undefined if none needed expanding. */
  #expandForKeys(keys: Iterable<string>): ReadonlySet<string> | undefined {
    const current = this.#state.collapsedFiles;
    if (!current.size) return undefined;
    let next: Set<string> | undefined;
    for (const key of keys) {
      const file = clusterForNode(this.#state.graph, key, current);
      if (file) {
        next ??= new Set(current);
        next.delete(file);
      }
    }
    return next;
  }

  #set(patch: Partial<State>) {
    this.#state = { ...this.#state, ...patch };
    this.#notify();
  }

  // Listeners may dispatch actions; those changes are delivered after the
  // current pass, so every watcher sees states in order and none is skipped.
  #notify() {
    if (this.#notifying) { this.#dirty = true; return; }
    this.#notifying = true;
    try {
      do {
        this.#dirty = false;
        for (const watcher of [...this.#watchers]) watcher.run(this.#state);
      } while (this.#dirty);
    } finally {
      this.#notifying = false;
    }
  }

  async #requestPreview(op: Op) {
    const seq = ++this.#previewSeq;
    // Re-requesting the shown op keeps the old diff on screen until the reply.
    if (!this.#state.preview || !sameOp(this.#state.preview.op, op)) this.#set({ preview: { op, state: 'loading' } });
    const result = await this.#api.preview(op);
    if (seq !== this.#previewSeq) return; // a newer aim, cancel, or clear superseded this reply
    switch (result.kind) {
      case 'ok': this.#set({ preview: { op, state: 'ready', changes: result.value.changes } }); break;
      case 'refused': this.#set({ preview: { op, state: 'refused', refusal: result.refusal } }); break;
      case 'failed': this.#set({ preview: { op, state: 'failed', error: result.error } }); break;
    }
  }

  // An apply records what it was about and the selection before it; an undo gives that selection back,
  // and a redo the one the undo took away, once the model has caught up with the reply.
  async #write(action: 'apply' | 'undo' | 'redo', send: () => Promise<Result<ApplyReply>>, op?: Op): Promise<Result<ApplyReply>> {
    const selection = this.#state.selection;
    const opKeys = op ? [
      ...aboutOf(op).flatMap(selectionKeys),
      ...(op.op === 'add_rule' && op.after ? [ruleKey(op.after)] : []),
    ] : [];
    const nextCollapsed = opKeys.length ? this.#expandForKeys(opKeys) : undefined;
    this.#set({ writing: this.#state.writing + 1, ...(nextCollapsed ? { collapsedFiles: nextCollapsed } : {}) });
    const result = await send();
    if (result.kind !== 'ok') {
      this.#set({ writing: this.#state.writing - 1, notice: noticeFor(result) });
      return result;
    }
    const { receipt, revision } = result.value;
    let context = this.#contexts.get(receipt.id);
    if (action === 'apply' && op) this.#contexts.set(receipt.id, context = { before: selection, about: aboutOf(op) });
    else if (context && action === 'undo') context.after = selection;
    if (context && action !== 'apply') this.#restoring = { revision, selection: action === 'undo' ? context.before : context.after ?? {}, about: context.about };
    this.#set({ writing: this.#state.writing - 1, notice: { kind: 'receipt', action, receipt, ...(context ? { about: context.about } : {}) } });
    this.#restore();
    return result;
  }

  // Gives back the selection an undo or redo is due to restore once the model has its revision, and tells the
  // listeners which node to focus: that selection's, else the nearest one the write was about that still exists.
  #restore() {
    const pending = this.#restoring;
    if (!pending || this.#state.model.revision < pending.revision) return;
    this.#restoring = undefined;
    const { graph } = this.#state;
    const exists = (selection: Selection) => selection.rule ? graph.rules.has(selection.rule)
      : selection.fact ? graph.facts.has(selection.fact)
      : selection.edge ? graph.edges.some(edge => edgeKey(edge) === edgeKey(selection.edge!)) : false;
    let focus: Selection | undefined;
    if (exists(pending.selection)) {
      this.select(pending.selection);
      focus = pending.selection.edge ? { rule: pending.selection.edge.rule } : pending.selection;
    } else focus = pending.about.find(exists);
    if (focus) for (const listener of [...this.#restoreListeners]) listener(focus);
  }

  #listen() {
    let lost = false;
    this.#unsubscribe = this.#api.subscribe({
      model: model => this.#onModel(model),
      history: history => this.#set({ history }),
      check: check => {
        const current = this.#state.check;
        if (!current || check.revision >= current.revision) this.#set({ check });
      },
      values: values => { if (this.#state.valuesEnabled) this.#set({ values }); },
      connection: connection => {
        // After a gap the stream may have missed events, so reload the model.
        if (connection === 'open' && lost) void this.#api.model().then(result => {
          if (result.kind === 'ok') this.#onModel(result.value);
          else this.#set({ notice: noticeFor(result) });
        });
        lost = connection === 'lost' || (lost && connection !== 'open');
        if (connection !== this.#state.connection) this.#set({ connection });
      },
    });
  }

  // A new model replaces the graph, then every piece of state that names a rule
  // or fact is checked against it, so no region ever sees a dangling name.
  #onModel(model: Model) {
    const graph = deriveGraph(model);
    const { selection, highlight, held, preview, isolated, fileFilter, foldedHubs, collapsedFiles } = this.#state;
    const nextSelection = followSelection(selection, this.#state.graph, graph);
    const knownFiles = new Set(model.files.map(entry => entry.path));
    const activeRuleFiles = ruleFiles(graph);
    const prunedFiles = [...fileFilter].filter(file => knownFiles.has(file));
    const prunedHubs = [...foldedHubs].filter(key => isFoldableHub(graph, key));
    const prunedCollapsed = activeRuleFiles.size >= 2
      ? [...collapsedFiles].filter(file => activeRuleFiles.has(file))
      : [];
    const next: Partial<State> = {
      model, graph,
      selection: nextSelection,
      isolated: hasSelection(nextSelection) ? isolated : false,
      highlight: highlight && graph.facts.has(highlight) ? highlight : undefined,
      ...(prunedFiles.length !== fileFilter.size ? { fileFilter: new Set(prunedFiles) } : {}),
      ...(prunedHubs.length !== foldedHubs.size ? { foldedHubs: new Set(prunedHubs) } : {}),
      ...(prunedCollapsed.length !== collapsedFiles.size ? { collapsedFiles: new Set(prunedCollapsed) } : {}),
    };
    let previewOp = preview?.op;
    if (held) {
      const info = graph.facts.get(held.fact.name);
      if (!info) {
        next.held = undefined;
        previewOp = undefined;
      } else {
        const all = verdicts(graph, info.name);
        const over = held.over && graph.rules.has(held.over) ? held.over : undefined;
        const result = over ? all.get(over) : undefined;
        next.held = { fact: { name: info.name, type: info.type }, verdicts: all, ...(over ? { over, verdict: result } : {}) };
        previewOp = over && result?.ok ? addReadOp(graph, info.name, over) : undefined;
      }
    }
    if (!previewOp) { this.#previewSeq++; next.preview = undefined; }
    this.#set(next);
    if (previewOp) void this.#requestPreview(previewOp);
    this.#restore();
  }
}

/** What a write took away, kept by receipt id so its Undo and Redo can give it back. */
type WriteContext = {
  /** The selection before the write: what its Undo gives back. */
  before: Selection;
  /** The selection before its last Undo: what Redo gives back. */
  after?: Selection;
  /** The rules and facts the op named, nearest first. */
  about: readonly Selection[];
};

/** Canvas node keys referenced by a selection. */
function selectionKeys(selection: Selection): string[] {
  if (selection.rule) return [ruleKey(selection.rule)];
  if (selection.fact) return [factKey(selection.fact)];
  if (selection.edge) return [ruleKey(selection.edge.rule), factKey(selection.edge.fact)];
  return [];
}

/** The rules and facts an op is about, nearest first: a renamed thing by its new name, then its old one. */
function aboutOf(op: Op): Selection[] {
  switch (op.op) {
    case 'add_rule': return [{ rule: op.name }];
    case 'rename_rule': return [{ rule: op.to }, { rule: op.rule }];
    case 'rename_fact': return [{ fact: op.to }, { fact: op.fact }, ...(op.rule ? [{ rule: op.rule }] : [])];
    case 'add_input': case 'remove_input': case 'set_requested': return [{ fact: op.fact }];
    case 'delete_rule': case 'set_requirement': return [{ rule: op.rule }];
    default: return [{ rule: op.rule }, { fact: op.fact }];
  }
}

function noticeFor(result: Exclude<Result<unknown>, { kind: 'ok' }>): Notice {
  return result.kind === 'refused' ? { kind: 'refusal', refusal: result.refusal } : { kind: 'error', message: result.error };
}

/**
 * The selection after a model change: a renamed rule or fact stays selected,
 * an edge stays selected while it exists, and anything that went away leaves
 * nothing selected. Returns the same object when nothing changed.
 */
function followSelection(selection: Selection, before: Graph, after: Graph): Selection {
  if (selection.rule) {
    const rule = renamedRule(before, after, selection.rule);
    return rule === selection.rule ? selection : rule ? { rule } : {};
  }
  if (selection.fact) {
    const fact = renamedFact(before, after, selection.fact);
    return fact === selection.fact ? selection : fact ? { fact } : {};
  }
  if (selection.edge) {
    const key = edgeKey(selection.edge);
    return after.edges.some(edge => edgeKey(edge) === key) ? selection : {};
  }
  return selection;
}

// ---- Selectors. Pure functions of State that several regions need. ---------

/** The read a pending add_read would give `rule`, for drawing the teal plus row. */
export function pendingRead(state: State, rule: string): Fact | undefined {
  const op = state.preview?.op;
  return op?.op === 'add_read' && op.rule === rule ? { name: op.fact, type: op.type } : undefined;
}

/** True while the compiler has not reported on the current revision. The top bar shows "Checking". */
export function checkPending(state: State): boolean {
  return !state.check || state.check.revision < state.model.revision;
}

export function problemCounts(state: State): { errors: number; warnings: number } {
  const diagnostics = state.check?.diagnostics ?? [];
  return {
    errors: diagnostics.filter(diagnostic => diagnostic.severity === 'error').length,
    warnings: diagnostics.filter(diagnostic => diagnostic.severity === 'warning').length,
  };
}

/** Diagnostics about a rule, a fact, or both (both must match when both are given). */
export function diagnosticsFor(state: State, about: { rule?: string; fact?: string }): Diagnostic[] {
  return (state.check?.diagnostics ?? []).filter(diagnostic =>
    (about.rule === undefined || diagnostic.rule === about.rule || diagnostic.related?.includes(about.rule))
    && (about.fact === undefined || diagnostic.fact === about.fact));
}

/**
 * The findings the inspector shows on a wire: a type mismatch on a read, a
 * second producer on a result, a read of a fact nothing produces, and a cycle
 * the wire's rule is on when another rule of that cycle sits at the wire's
 * other end. The canvas paints the same cycle and mismatch wires in --error.
 */
export function diagnosticsForEdge(state: State, edge: Edge): Diagnostic[] {
  const { rules } = state.graph;
  const joins = (other: string) => {
    const rule = rules.get(other);
    return edge.kind === 'read'
      ? !!rule?.produces.some(fact => fact.name === edge.fact)
      : !!rule?.reads.some(fact => fact.name === edge.fact);
  };
  return (state.check?.diagnostics ?? []).filter(diagnostic => {
    if (diagnostic.kind === 'cycle') {
      const members = diagnostic.related?.length ? diagnostic.related : diagnostic.rule ? [diagnostic.rule] : [];
      return members.includes(edge.rule) && members.some(joins);
    }
    if (diagnostic.fact !== edge.fact || diagnostic.rule !== edge.rule) return false;
    if (edge.kind === 'read') return diagnostic.kind === 'type_mismatch' || diagnostic.kind === 'missing_producer';
    return diagnostic.kind === 'duplicate_producer';
  });
}

export function canUndo(state: State): boolean {
  const entry = state.history.entries[state.history.cursor - 1];
  return !!entry && entry.undoable !== false;
}

export function canRedo(state: State): boolean {
  return state.history.cursor < state.history.entries.length;
}

/** True when any rule, fact, or edge is selected. */
export function hasSelection(selection: Selection): boolean {
  return !!(selection.rule || selection.fact || selection.edge);
}

/** Whether a name or any of the given texts contains the Find query. Empty query matches everything. */
export function matchesQuery(state: State, ...texts: (string | undefined)[]): boolean {
  return !state.query || texts.some(text => !!text && text.toLocaleLowerCase().includes(state.query));
}

/** Whether a rule matches the Find query by name, source file, or requirement. */
export function matchesRule(state: State, rule: Rule): boolean {
  return matchesQuery(state, rule.id, rule.file, rule.requirement);
}

/** Whether a fact matches the Find query by name or Go type. */
export function matchesFact(state: State, info: FactInfo): boolean {
  return matchesQuery(state, info.name, info.type);
}

/** Whether a canvas node key (`rule:...` or `fact:...`) matches the Find query. */
export function matchesNode(state: State, key: string): boolean {
  if (!state.query) return true;
  if (key.startsWith('rule:')) {
    const rule = state.graph.rules.get(key.slice('rule:'.length));
    return rule ? matchesRule(state, rule) : false;
  }
  if (key.startsWith('fact:')) {
    const info = state.graph.facts.get(key.slice('fact:'.length));
    return info ? matchesFact(state, info) : false;
  }
  return matchesQuery(state, key);
}

/** Rules that can take the held fact, in source order. Keyboard aim steps through these. */
export function validTargets(state: State): string[] {
  return state.held ? [...state.held.verdicts].filter(([, result]) => result.ok).map(([id]) => id) : [];
}
