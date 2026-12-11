// The page shell. start() loads the model through the given Api, mounts the
// graph, the inspector, and history, and owns what sits outside them: the top
// bar with its popovers, tooltips, the toast, the live region, the keys
// dialog, and the global keys. boot.ts calls it with the server Api, dev.ts
// with the mock.
import type { Api } from './api';
import { h, reconcile, setText } from './dom';
import { installPointerWiring } from './drag';
import { mount as mountGraph } from './graph/index';
import { mount as mountHistory } from './history/index';
import { icon, type IconName } from './icons';
import { mount as mountInspector } from './inspector/index';
import type { Diagnostic, SourceFile } from './protocol';
import type { Shell } from './region';
import { canRedo, canUndo, checkPending, hasSelection, problemCounts, validTargets, Store, type State } from './store';
import { bindSettings } from './settings';
import { bindThemeButton, installTheme } from './theme';
import { fixButton } from './widgets/actions';
import { closeMenu } from './widgets/menu';
import { popover, type Popover } from './widgets/popover';
import { mountToast } from './widgets/toast';
import { installTooltips } from './widgets/tooltip';

/** Whether shortcuts read Cmd rather than Ctrl. */
const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const mod = mac ? '⌘' : 'Ctrl';

function required<T extends Element>(selector: string, type: { new(...args: never[]): T }): T {
  const node = document.querySelector(selector);
  if (!(node instanceof type)) throw new Error(`Missing editor element: ${selector}`);
  return node;
}

/** Puts the named icon into every element with `data-icon`, before its text. */
function drawIcons(root: ParentNode) {
  for (const element of root.querySelectorAll<HTMLElement>('[data-icon]')) {
    element.prepend(icon(element.dataset.icon as IconName));
    delete element.dataset.icon;
  }
}

export async function start(api: Api): Promise<Store | undefined> {
  const boot = required('#boot', HTMLElement);
  // The mode is set first, so the loading state and every region start in it.
  installTheme();
  installTooltips();
  const connected = await Store.connect(api);
  if (connected.kind !== 'ok') {
    const reason = connected.kind === 'refused' ? connected.refusal.message : connected.error;
    const retry = h('button', { type: 'button', class: 'btn btn-outline' }, 'Retry');
    retry.addEventListener('click', () => location.reload());
    boot.classList.add('boot-failed');
    boot.replaceChildren(
      h('span', { class: 'boot-icon' }, icon('circle-alert')),
      h('span', { class: 'boot-message' }, h('strong', {}, 'The ruleset could not be loaded'), h('span', {}, reason)),
      retry);
    return undefined;
  }
  const store = connected.value;
  const app = required('#app', HTMLElement);
  const announcer = required('#announcer', HTMLElement);
  drawIcons(document);
  for (const key of document.querySelectorAll('[data-mod]')) key.textContent = mod;

  const shell: Shell = {
    announce(text) {
      // Clearing first makes a repeated message be spoken again.
      announcer.textContent = '';
      requestAnimationFrame(() => { announcer.textContent = text; });
    },
  };

  // The app is shown before the regions mount, so the canvas measures a real box.
  boot.hidden = true;
  app.hidden = false;
  mountGraph(required('#graph-root', HTMLElement), store, shell);
  mountInspector(required('#inspector', HTMLElement), store, shell);
  mountHistory(required('#history-popover', HTMLElement), store, shell);
  installPointerWiring(store);

  renderTitle(store);
  const find = bindFind(store);
  renderConnection(store);
  renderProblems(store);
  renderEvaluator(store);
  renderUndoRedo(store);
  bindThemeButton(required('[data-action="theme"]', HTMLButtonElement));
  bindSettings(required('[data-action="settings"]', HTMLButtonElement), required('#settings-popover', HTMLElement));
  popover(required('[data-action="history"]', HTMLButtonElement), required('#history-popover', HTMLElement), {
    focus: () => document.querySelector<HTMLElement>('#history-popover .history-action:not([hidden])') ?? undefined,
  });
  const keys = bindKeysDialog();
  const toastHost = required('#toast-host', HTMLElement);
  mountToast(toastHost, store);
  liftToastAboveSheet(toastHost, required('#inspector', HTMLElement));
  announceChanges(store, shell);
  closeMenuOnChange(store);
  bindKeys(store, find, keys);
  return store;
}

// ---- Top bar ----------------------------------------------------------------

function renderTitle(store: Store) {
  const title = required('.topbar-title', HTMLElement);
  const name = required('#package', HTMLElement);
  const files = required('#files', HTMLElement);
  const picker = required('[data-action="files"]', HTMLButtonElement);
  const panel = required('#files-popover', HTMLElement);
  const mock = required('#mock', HTMLElement);

  const heading = h('h2', { class: 'popover-heading' }, 'Files');
  const clearRow = h('button', { type: 'button', class: 'menu-row files-clear', hidden: true }, 'Show all files');
  const menuList = h('ul', { class: 'files-list' });
  panel.append(heading, menuList, clearRow);
  clearRow.addEventListener('click', () => {
    store.clearFileFilter();
    pop?.close(true);
  });

  const pop = popover(picker, panel, {
    focus: () => panel.querySelector<HTMLElement>('.files-list button') ?? undefined,
  });

  const fitFile = (path: string) => {
    store.setFileFilter([path]);
    document.dispatchEvent(new CustomEvent('infergo:fit-file', { detail: { file: path } }));
  };

  let chipsWidth = 0;
  let lastPaths = '';

  const measureChips = () => {
    if (files.childElementCount === 0) { chipsWidth = 0; return; }
    const wasCollapsed = title.classList.contains('files-collapsed');
    if (wasCollapsed) title.classList.remove('files-collapsed');
    chipsWidth = Math.ceil(files.scrollWidth);
    if (wasCollapsed) title.classList.add('files-collapsed');
  };

  const syncCollapse = () => {
    const multi = store.state.model.files.length > 1;
    if (!multi) {
      title.classList.remove('files-collapsed');
      picker.hidden = true;
      return;
    }
    const narrow = window.innerWidth <= 720;
    const mockWidth = mock.hidden ? 0 : mock.offsetWidth + 8;
    const available = title.clientWidth - name.scrollWidth - mockWidth - 16;
    const collapse = narrow || (chipsWidth > 0 && chipsWidth > available);
    title.classList.toggle('files-collapsed', collapse);
    picker.hidden = !collapse;
    if (!collapse && picker.getAttribute('aria-expanded') === 'true') pop.close(false);
  };

  // Collapsing changes the title's own height, so the observer defers it to the
  // next frame: a size change made inside its callback is one it cannot report
  // in the same frame, and the browser raises a ResizeObserver loop error. The
  // observer is still needed, because WebKit can fire the window's resize event
  // frames after the layout changed.
  let collapseFrame = 0;
  new ResizeObserver(() => {
    collapseFrame ||= requestAnimationFrame(() => { collapseFrame = 0; syncCollapse(); });
  }).observe(title);
  addEventListener('resize', syncCollapse);

  store.watch(s => [s.model.package, s.model.files, s.backend, s.fileFilter], () => {
    const { model, backend, fileFilter } = store.state;
    const paths = model.files.map(file => file.path);
    const list = paths.join(', ');
    setText(name, model.package);
    // The file names hide on narrow screens; the package name then carries them.
    name.dataset.tip = list;
    mock.hidden = backend !== 'mock';
    document.title = `${model.package} | Infergo editor`;

    const multi = model.files.length > 1;
    if (!multi) {
      files.removeAttribute('role');
      files.removeAttribute('aria-label');
      setText(files, list);
      menuList.replaceChildren();
      lastPaths = list;
      chipsWidth = 0;
      syncCollapse();
      return;
    }

    files.setAttribute('role', 'group');
    files.setAttribute('aria-label', 'Filter by file');
    const pathsKey = paths.join('\0');
    if (pathsKey !== lastPaths) {
      lastPaths = pathsKey;
      reconcile(files, paths, path => path, path => {
        const chip = h('button', {
          type: 'button', class: 'file-chip mono', 'data-file': path, 'aria-pressed': 'false',
          'data-tip': 'Click to filter, double-click to fit',
        }, path);
        chip.addEventListener('click', event => store.toggleFileFilter(path, event.shiftKey || event.metaKey || event.ctrlKey));
        chip.addEventListener('dblclick', () => fitFile(path));
        return chip;
      }, () => undefined);
      reconcile(menuList, paths, path => path, path => {
        const row = h('button', { type: 'button', class: 'menu-row file-menu-row mono', 'data-file': path, 'aria-pressed': 'false' },
          h('span', { class: 'file-menu-name' }, path));
        row.addEventListener('click', event => store.toggleFileFilter(path, event.shiftKey || event.metaKey || event.ctrlKey));
        row.addEventListener('dblclick', () => { fitFile(path); pop.close(true); });
        return h('li', {}, row);
      }, () => undefined);
      measureChips();
    }

    for (const chip of files.querySelectorAll<HTMLButtonElement>('[data-file]')) {
      chip.setAttribute('aria-pressed', String(fileFilter.has(chip.dataset.file!)));
    }
    for (const row of menuList.querySelectorAll<HTMLButtonElement>('[data-file]')) {
      row.setAttribute('aria-pressed', String(fileFilter.has(row.dataset.file!)));
    }
    clearRow.hidden = fileFilter.size === 0;
    const activeCount = fileFilter.size;
    picker.setAttribute('aria-pressed', String(activeCount > 0));
    const pickerLabel = activeCount > 0 ? `Filter by file (${activeCount} active)` : 'Filter by file';
    picker.setAttribute('aria-label', pickerLabel);
    picker.dataset.tip = pickerLabel;
    picker.replaceChildren(icon('files', 14), ...(activeCount > 0 ? [h('span', { class: 'badge badge-info files-badge' }, String(activeCount))] : []));
    picker.classList.toggle('btn-icon', activeCount === 0);
    syncCollapse();
  });
}

type Find = { open(): void };

// Find is an icon button that opens a field in place. Typing filters and the
// count shows the current match, Enter and Shift Enter step through the
// matches (the canvas reveals each), Esc clears, closes, and focuses the
// current match, and leaving an empty field closes it.
function bindFind(store: Store): Find {
  const topbar = required('#topbar', HTMLElement);
  const button = required('[data-action="find"]', HTMLButtonElement);
  const field = required('.find-field', HTMLElement);
  const input = required('#find', HTMLInputElement);
  const count = required('#find-count', HTMLElement);
  document.addEventListener('infergo:find-count', event => setText(count, (event as CustomEvent<{ count: string }>).detail.count));
  const setOpen = (open: boolean) => {
    field.hidden = !open;
    button.hidden = open;
    topbar.toggleAttribute('data-find-open', open);
  };
  const open = () => {
    setOpen(true);
    input.focus();
    input.select();
  };
  button.addEventListener('click', open);
  input.addEventListener('input', () => store.setQuery(input.value));
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      document.dispatchEvent(new CustomEvent('infergo:find-step', { detail: { delta: event.shiftKey ? -1 : 1 } }));
      return;
    }
    if (event.key !== 'Escape') return;
    event.preventDefault();
    // The canvas takes focus to the current match, if there is one.
    const focused = !document.dispatchEvent(new CustomEvent('infergo:find-close', { cancelable: true }));
    input.value = '';
    store.setQuery('');
    setOpen(false);
    if (!focused) button.focus();
  });
  input.addEventListener('blur', () => { if (!input.value.trim()) setOpen(false); });
  return { open };
}

function renderConnection(store: Store) {
  const indicator = required('#connection', HTMLElement);
  store.watch(s => s.connection, connection => { indicator.hidden = connection !== 'lost'; });
}

/** A diagnostic, or a file that does not parse, as one row of the problems popover. */
type Problem = { key: string; severity: 'error' | 'warning'; message: string; subject?: string; select?: { rule?: string; fact?: string }; diagnostic?: Diagnostic };

function problemsOf(state: State): Problem[] {
  const files = state.model.files.filter((file): file is SourceFile & { state: 'syntax_error' } => file.state === 'syntax_error');
  return [
    ...files.map((file): Problem => ({
      key: `file|${file.path}`, severity: 'error', message: file.problem?.message ?? 'Does not parse',
      subject: `${file.path}${file.problem ? `:${file.problem.line}` : ''}`,
    })),
    ...(state.check?.diagnostics ?? []).map((diagnostic): Problem => ({
      key: [diagnostic.kind, diagnostic.rule ?? '', diagnostic.fact ?? '', diagnostic.line ?? '', diagnostic.message].join('|'),
      severity: diagnostic.severity, message: diagnostic.message, subject: diagnostic.rule ?? diagnostic.fact,
      select: diagnostic.rule ? { rule: diagnostic.rule } : diagnostic.fact ? { fact: diagnostic.fact } : undefined,
      diagnostic,
    })),
  ].sort((a, b) => Number(a.severity === 'warning') - Number(b.severity === 'warning'));
}

// The problems button shows the error and warning counts, or a check at zero,
// and opens a popover with one row per problem. A row selects what it is about;
// its fix buttons apply the fix.
function renderProblems(store: Store) {
  const button = required('[data-action="problems"]', HTMLButtonElement);
  const panel = required('#problems-popover', HTMLElement);
  const checking = h('span', { class: 'popover-heading-note' }, 'Checking');
  const list = h('ul', { class: 'problems-list' });
  const empty = h('p', { class: 'problems-empty' }, icon('circle-check'), 'No problems');
  panel.append(h('h2', { class: 'popover-heading' }, 'Problems', checking), empty, list);
  const parts = new WeakMap<HTMLElement, { message: HTMLElement; subject: HTMLElement; fixes: HTMLElement; main: HTMLElement }>();
  let pop: Popover | undefined = undefined;

  const select = (target: { rule?: string; fact?: string }) => {
    store.select({ rule: target.rule, fact: target.fact, edge: undefined });
    pop?.close(true);
  };

  function create(problem: Problem): HTMLElement {
    const glyph = icon(problem.severity === 'error' ? 'circle-alert' : 'triangle-alert');
    const message = h('span', { class: 'problem-message' });
    const subject = h('span', { class: 'problem-subject mono' });
    const label = h('span', { class: 'sr-only' }, problem.severity === 'error' ? 'Error: ' : 'Warning: ');
    const text = h('span', { class: 'problem-text' }, message, subject);
    const main = problem.select
      ? h('button', { type: 'button', class: 'menu-row problem-main' }, glyph, label, text)
      : h('div', { class: 'menu-row problem-main' }, glyph, label, text);
    const fixes = h('div', { class: 'problem-fixes' });
    const li = h('li', { class: `problem-row problem-${problem.severity}` }, main, fixes);
    parts.set(li, { message, subject, fixes, main });
    if (problem.select) {
      const target = problem.select;
      main.addEventListener('click', () => select(target));
    }
    return li;
  }

  function update(li: HTMLElement, problem: Problem) {
    const p = parts.get(li)!;
    setText(p.message, problem.message);
    setText(p.subject, problem.subject ?? '');
    const fixes = problem.diagnostic?.fixes ?? [];
    p.fixes.hidden = !fixes.length;
    // Fix buttons are built once per row; the row's key changes when its diagnostic does.
    if (!p.fixes.childElementCount && fixes.length) {
      p.fixes.append(...fixes.map(fix => fixButton(store, fix, result => { if (result.kind === 'ok' && !li.isConnected) panel.focus(); })));
    }
  }

  store.watch(s => [s.check, s.model], () => {
    const state = store.state;
    const problems = problemsOf(state);
    const { errors: checked, warnings } = problemCounts(state);
    const errors = checked + state.model.files.filter(file => file.state === 'syntax_error').length;
    button.dataset.errors = String(errors);
    button.dataset.warnings = String(warnings);
    const badges: Node[] = [];
    if (errors) badges.push(h('span', { class: 'badge badge-error' }, icon('circle-alert'), String(errors)));
    if (warnings) badges.push(h('span', { class: 'badge badge-warning' }, icon('triangle-alert'), String(warnings)));
    if (!badges.length) badges.push(icon('circle-check'));
    button.replaceChildren(...badges);
    button.classList.toggle('btn-icon', !errors && !warnings);
    const counted = [errors && `${errors} ${errors === 1 ? 'error' : 'errors'}`, warnings && `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`].filter(Boolean).join(', ');
    button.setAttribute('aria-label', counted ? `Problems: ${counted}` : 'No problems');
    checking.hidden = !checkPending(state);
    empty.hidden = problems.length > 0;
    reconcile(list, problems, problem => problem.key, create, update);
    pop?.place();
  });

  pop = popover(button, panel, {
    focus: () => panel.querySelector<HTMLElement>('button.problem-main, .fix') ?? undefined,
  });
}

// The evaluator state as a small mark with a tooltip: a filled dot when the
// evaluator is current or was just updated, a warning triangle when the last
// valid one was kept, and a hollow ring while a check is behind. Nothing moves.
function renderEvaluator(store: Store) {
  const mark = required('#evaluator', HTMLElement);
  store.watch(s => [s.check, s.model.revision], () => {
    const state = store.state;
    const evaluator = state.check?.evaluator;
    const status: 'current' | 'updated' | 'kept' | 'checking' = checkPending(state) || !evaluator ? 'checking' : evaluator;
    if (mark.dataset.state === status) return;
    mark.dataset.state = status;
    const text = { current: 'Evaluator current', updated: 'Evaluator updated', kept: 'Evaluator kept: fix the errors', checking: 'Checking' }[status];
    mark.setAttribute('aria-label', text);
    mark.dataset.tip = text;
    mark.replaceChildren(status === 'kept' ? icon('triangle-alert', 14) : h('span', { class: 'evaluator-dot' }));
  });
}

function renderUndoRedo(store: Store) {
  const undo = required('#undo', HTMLButtonElement);
  const redo = required('#redo', HTMLButtonElement);
  undo.dataset.tipKbd = `${mod} Z`;
  redo.dataset.tipKbd = `${mod} Shift Z`;
  undo.addEventListener('click', () => void store.undo());
  redo.addEventListener('click', () => void store.redo());
  store.watch(s => [s.history, s.writing], () => {
    const state = store.state;
    const { entries, cursor } = state.history;
    undo.disabled = !canUndo(state);
    redo.disabled = !canRedo(state);
    const undoLabel = canUndo(state) ? `Undo: ${entries[cursor - 1]!.label}` : 'Nothing to undo';
    const redoLabel = canRedo(state) ? `Redo: ${entries[cursor]!.label}` : 'Nothing to redo';
    undo.setAttribute('aria-label', undoLabel);
    redo.setAttribute('aria-label', redoLabel);
    undo.dataset.tip = undoLabel;
    redo.dataset.tip = redoLabel;
  });
}

function bindKeysDialog(): HTMLDialogElement {
  const keys = required('#keys', HTMLDialogElement);
  const button = required('[data-action="keys"]', HTMLButtonElement);
  button.addEventListener('click', () => keys.showModal());
  required('#keys-close', HTMLButtonElement).addEventListener('click', () => keys.close());
  // A press on the backdrop lands on the dialog element itself.
  keys.addEventListener('click', event => { if (event.target === keys) keys.close(); });
  return keys;
}

// While the inspector is a sheet at the bottom of the window, the toast sits
// above it rather than over it; while it is a panel at the right, the toast
// centres on the canvas beside it. The canvas reads what the inspector covers of
// it from --canvas-cover-right and --canvas-cover-bottom on #app, to reveal a
// node where it can be seen.
function liftToastAboveSheet(host: HTMLElement, inspector: HTMLElement) {
  const app = required('#app', HTMLElement);
  const canvas = required('#graph-root', HTMLElement);
  const sync = () => {
    const sheet = !inspector.hidden && getComputedStyle(inspector).position !== 'static';
    host.style.setProperty('--toast-lift', sheet ? `${inspector.offsetHeight}px` : '0px');
    host.style.setProperty('--toast-right', !inspector.hidden && !sheet ? `${inspector.offsetWidth}px` : '0px');
    const over = sheet ? inspector.getBoundingClientRect() : undefined;
    const box = canvas.getBoundingClientRect();
    // A sheet spanning the canvas covers its bottom; a panel beside the bottom covers its right.
    const bottom = over && over.left <= box.left + 1 ? Math.max(0, box.bottom - over.top) : 0;
    const right = over && !bottom ? Math.max(0, box.right - over.left) : 0;
    app.style.setProperty('--canvas-cover-bottom', `${Math.round(bottom)}px`);
    app.style.setProperty('--canvas-cover-right', `${Math.round(right)}px`);
  };
  new ResizeObserver(sync).observe(inspector);
  new MutationObserver(sync).observe(inspector, { attributes: true, attributeFilter: ['hidden'] });
  addEventListener('resize', sync);
}

// Speaks receipts, refusals, a new hold, and changes in the error count.
function announceChanges(store: Store, shell: Shell) {
  store.watch(s => s.notice, notice => {
    if (!notice) return;
    if (notice.kind === 'receipt') {
      const { label } = notice.receipt;
      // An undone change leaves nothing to finish, so its note no longer holds.
      const note = notice.action === 'undo' ? undefined : notice.receipt.note;
      shell.announce(`${notice.action === 'undo' ? 'Undid: ' : notice.action === 'redo' ? 'Redid: ' : ''}${label}${note ? `. ${note}` : ''}`);
    }
    else if (notice.kind === 'opened') shell.announce(`Opened ${notice.file}:${notice.line} in the code editor`);
    else shell.announce(notice.kind === 'refusal' ? notice.refusal.message : notice.message);
  }, { immediate: false });
  store.watch(s => s.held?.fact.name, name => {
    if (!name) return;
    const targets = validTargets(store.state).length;
    shell.announce(`Holding ${name}. ${targets} ${targets === 1 ? 'rule' : 'rules'} can take it. Esc cancels.`);
  }, { immediate: false });
  let spoken = '';
  store.watch(s => s.check && problemCounts(s), counts => {
    if (!counts) return;
    const text = `${counts.errors} ${counts.errors === 1 ? 'error' : 'errors'}, ${counts.warnings} ${counts.warnings === 1 ? 'warning' : 'warnings'}`;
    if (spoken && text !== spoken) shell.announce(text);
    spoken = text;
  }, { equals: (a, b) => a?.errors === b?.errors && a?.warnings === b?.warnings });
}

// A context menu acts on the model it was opened for, so it closes when the
// model changes or a fact is picked up. A glide of the view does not close it.
function closeMenuOnChange(store: Store) {
  store.watch(s => s.model.revision, () => closeMenu(), { immediate: false });
  store.watch(s => s.held?.fact.name, name => { if (name) closeMenu(); }, { immediate: false });
}

// Elements where a key belongs to the text under the caret, not to the page.
function editable(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) return !['button', 'checkbox', 'radio', 'submit', 'reset'].includes(target.type);
  return target instanceof HTMLElement && target.isContentEditable;
}

/** The canvas keys that also work while nothing has focus: new rule, new input, zoom, Fit, and the arrows. */
const canvasKeys = new Set(['n', 'N', 'i', 'I', '+', '=', '-', '_', '0', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

// Whether a key landed on the page itself with nothing focused, or on a top
// bar button, where focus returns when a popover closes and no canvas key
// means anything; and no dialog or popover is open that it could belong to.
function unfocused(target: EventTarget | null): boolean {
  const onPage = target === document.body || target === document.documentElement;
  if (!onPage && !(target instanceof HTMLButtonElement && target.closest('#topbar'))) return false;
  return !document.querySelector('dialog[open], [aria-expanded="true"]');
}

// Global keys run in the bubbling phase and skip any event a region already
// handled with preventDefault, so a region's own Esc or arrow keys win. A
// canvas key pressed while nothing has focus goes to the canvas.
function bindKeys(store: Store, find: Find, keys: HTMLDialogElement) {
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing) return;
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (command && !event.altKey && (key === 'z' || key === 'y')) {
      if (editable(event.target)) return; // text fields undo their own text
      event.preventDefault();
      if (key === 'y' || event.shiftKey) void store.redo();
      else void store.undo();
      return;
    }
    if (command && !event.altKey && !event.shiftKey && key === 'f') {
      event.preventDefault();
      find.open();
      return;
    }
    if (event.key === 'Escape') {
      if (store.state.held) {
        event.preventDefault();
        store.cancel();
        return;
      }
      if (!editable(event.target) && !document.querySelector('dialog[open], [aria-expanded="true"]')) {
        if (store.state.isolated) {
          event.preventDefault();
          store.setIsolated(false);
          return;
        }
        if (store.state.fileFilter.size) {
          event.preventDefault();
          store.clearFileFilter();
          return;
        }
        if (hasSelection(store.state.selection)) {
          event.preventDefault();
          store.select({});
          return;
        }
      }
    }
    if (command || event.altKey || editable(event.target)) return;
    if ((key === 'f') && hasSelection(store.state.selection) && !document.querySelector('dialog[open], [aria-expanded="true"]')) {
      event.preventDefault();
      store.toggleIsolate();
      return;
    }
    if ((key === 'c') && !document.querySelector('dialog[open], [aria-expanded="true"]')) {
      event.preventDefault();
      store.toggleCompactResults();
      return;
    }
    if (canvasKeys.has(event.key) && unfocused(event.target)) {
      // Nothing has focus, as on a fresh load: the canvas takes focus and the key.
      const canvas = required('#graph-root', HTMLElement);
      canvas.focus({ preventScroll: true });
      const forwarded = new KeyboardEvent('keydown', {
        key: event.key, code: event.code, shiftKey: event.shiftKey, repeat: event.repeat, bubbles: true, cancelable: true,
      });
      if (!canvas.dispatchEvent(forwarded)) event.preventDefault();
      return;
    }
    if (event.key === '?') {
      event.preventDefault();
      if (keys.open) keys.close();
      else keys.showModal();
    } else if (event.key === '/') {
      event.preventDefault();
      find.open();
    }
  });
}
