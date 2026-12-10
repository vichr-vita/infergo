// The toast: `state.notice` at the bottom centre of the canvas, one at a time.
// main.ts mounts it once into #toast-host. A receipt shows its label with Undo
// or Redo; a receipt with a note has the warning look, shows the note as a
// second, quieter line, offers Edit at the rule it changed, and stays until it
// is dismissed or the next notice replaces it. A refusal and an error show
// their message with a warning or error look, an info notice shows its message
// and its optional action, and the confirmation of Edit shows only the file
// and line it opened. A label too long for the toast is cut with an ellipsis
// and whole in its tooltip. Any other toast leaves after 6 s (the Edit
// confirmation after 2 s), when the next notice replaces it, or when its button
// is used. The same notice again only restarts its timer. The toast stays
// while the pointer or keyboard focus is on it. It never takes focus, and it is
// not a live region: main.ts announces notices itself.
import { h, holdsFocus, setText } from '../dom';
import { icon, type IconName } from '../icons';
import { canUndo, type Notice, type State, type Store } from '../store';

const lifetime = 6000;
const openedLifetime = 2000;
/** A toast whose time is up while the pointer is on it looks again this often. */
const recheck = 500;

/** What the toast's one button does: undo or redo the receipt, or the info notice's own action. */
export type ToastAction = { label: 'Undo' } | { label: 'Redo' } | { label: string; run: () => void };

/**
 * What the toast shows for a notice. `note` is a receipt's remark, on a second line; such a toast stays until
 * dismissed. `edit` is the rule its Edit button opens in the code editor.
 */
export type ToastView = { kind: string; icon: IconName; text: string; note?: string; edit?: string; tip?: string; action?: ToastAction };

/**
 * The slices of state the toast draws from. A receipt's Undo depends on the
 * history as well as the notice, and the history can arrive after the notice,
 * so the toast redraws when either changes.
 */
export const toastSlices = (state: State) => [state.notice, state.history, state.graph] as const;

export function mountToast(host: HTMLElement, store: Store) {
  const glyph = h('span', { class: 'toast-icon' });
  const message = h('span', { class: 'toast-message' });
  const note = h('span', { class: 'toast-note', id: 'toast-note', hidden: true });
  const text = h('span', { class: 'toast-text' }, message, note);
  // A hidden button carries no label, so the toast's text is only what it shows (the Edit confirmation: file:line).
  const edit = h('button', { type: 'button', class: 'btn btn-sm btn-ghost toast-edit', 'data-action': 'toast-edit', hidden: true });
  const action = h('button', { type: 'button', class: 'btn btn-sm btn-ghost toast-action', 'data-action': 'toast-action', hidden: true });
  const dismiss = h('button', { type: 'button', class: 'btn btn-sm btn-ghost btn-icon toast-dismiss', 'data-action': 'toast-dismiss', 'aria-label': 'Dismiss', 'data-tip': 'Dismiss', hidden: true }, icon('x'));
  const toast = h('div', { class: 'toast', id: 'toast', hidden: true }, glyph, text, edit, action, dismiss);
  host.append(toast);

  let run: (() => void) | undefined;
  let editing: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shownIcon: IconName | undefined;
  let shownNotice: Notice | undefined;
  let shownLifetime = lifetime;
  // The toast stays while the pointer rests on it or keyboard focus is in it.
  let hovered = false;
  let keyboard = false;
  // The notice is gone but keyboard focus is still on the button: hide once focus leaves.
  let lingering = false;

  // `hovered` alone is not proof that the pointer is on the toast. The toast slides up as it enters and moves with
  // the sheet under it, and a browser need not send pointerleave when it moves out from under a still pointer: one
  // let go just below an entering toast then held it, and every toast after it, until the page was reloaded.
  const held = () => (hovered && toast.matches(':hover')) || keyboard;
  const expire = () => {
    if (held()) timer = setTimeout(expire, recheck);
    else store.dismissNotice();
  };
  const arm = () => {
    clearTimeout(timer);
    if (!keyboard && !toast.hidden && shownLifetime !== Infinity) timer = setTimeout(expire, shownLifetime);
  };
  const hide = () => {
    clearTimeout(timer);
    lingering = false;
    // A button focused by a press would leave focus on nothing; give it to the canvas.
    if (holdsFocus(toast)) document.getElementById('graph-root')?.focus({ preventScroll: true });
    toast.hidden = true;
  };
  // Leaving gives the toast its whole time again, as a reader who came back to it expects.
  toast.addEventListener('pointerenter', () => { hovered = true; });
  toast.addEventListener('pointerleave', () => { hovered = false; arm(); });
  toast.addEventListener('focusin', () => {
    keyboard = !!toast.querySelector(':focus-visible');
    if (keyboard) clearTimeout(timer);
  });
  toast.addEventListener('focusout', event => {
    if (event.relatedTarget instanceof Node && toast.contains(event.relatedTarget)) return;
    keyboard = false;
    if (lingering) hide();
    else arm();
  });

  action.addEventListener('click', () => {
    const go = run;
    store.dismissNotice();
    go?.();
  });

  edit.addEventListener('click', () => {
    const rule = editing;
    store.dismissNotice();
    if (rule) void store.openInEditor({ rule });
  });
  dismiss.addEventListener('click', () => store.dismissNotice());

  const runOf = (chosen: ToastAction | undefined): (() => void) | undefined => {
    if (!chosen) return undefined;
    if ('run' in chosen) return chosen.run;
    return chosen.label === 'Undo' ? () => void store.undo() : () => void store.redo();
  };

  store.watch(toastSlices, ([notice]) => {
    const shown = toastView(store.state);
    if (!shown) {
      clearTimeout(timer);
      shownNotice = undefined;
      // A keyboard user's focused button stays, inert, so focus is not dropped
      // on the page; the receipt of what it did usually replaces it at once.
      if (keyboard && holdsFocus(toast)) { action.setAttribute('aria-disabled', 'true'); run = undefined; lingering = true; return; }
      hide();
      return;
    }
    // A history change under the same notice only updates the button: no new entrance, no new timer.
    const sameNotice = notice === shownNotice && !toast.hidden;
    shownNotice = notice;
    lingering = false;
    const repeat = !toast.hidden && toast.dataset.kind === shown.kind && message.textContent === shown.text;
    shownLifetime = shown.note ? Infinity : shown.kind === 'opened' ? openedLifetime : lifetime;
    toast.dataset.kind = shown.kind;
    toast.className = `toast toast-${shown.kind === 'refusal' || shown.note ? 'warning' : shown.kind === 'error' ? 'error' : 'neutral'}`;
    if (shownIcon !== shown.icon) { glyph.replaceChildren(icon(shown.icon)); shownIcon = shown.icon; }
    if (shown.tip) glyph.dataset.tip = shown.tip;
    else delete glyph.dataset.tip;
    setText(message, shown.text);
    note.hidden = !shown.note;
    setText(note, shown.note ?? '');
    if (shown.note) toast.setAttribute('aria-describedby', note.id);
    else toast.removeAttribute('aria-describedby');
    editing = shown.edit;
    edit.hidden = !shown.edit && !holdsFocus(edit);
    setText(edit, edit.hidden ? '' : 'Edit');
    dismiss.hidden = !shown.note && !holdsFocus(dismiss);
    run = runOf(shown.action);
    action.removeAttribute('aria-disabled');
    action.hidden = !shown.action && !holdsFocus(action);
    if (shown.action) setText(action, shown.action.label);
    else if (action.hidden) setText(action, '');
    if (!shown.action && !action.hidden) action.setAttribute('aria-disabled', 'true');
    if (sameNotice) return;
    // Restart the entrance so a replacement reads as new, but not for the same notice again.
    if (!repeat) {
      if (!toast.hidden) { toast.classList.remove('toast-enter'); void toast.offsetWidth; }
      toast.classList.add('toast-enter');
    }
    toast.hidden = false;
    // A label cut short by the toast's width is whole in its tooltip.
    if (message.scrollWidth > message.clientWidth) message.dataset.tip = shown.text;
    else delete message.dataset.tip;
    arm();
  });
}

/**
 * What the toast shows for the current notice, or undefined for none. A
 * receipt offers Undo while it is the newest applied entry, and Redo after it
 * was just undone.
 */
export function toastView(state: State): ToastView | undefined {
  const notice: Notice | undefined = state.notice;
  if (!notice) return undefined;
  switch (notice.kind) {
    case 'receipt': {
      const { receipt } = notice;
      const verb = notice.action === 'undo' ? 'Undid: ' : notice.action === 'redo' ? 'Redid: ' : '';
      const { entries, cursor } = state.history;
      let action: ToastAction | undefined;
      if (notice.action !== 'undo' && entries[cursor - 1]?.id === receipt.id && canUndo(state)) action = { label: 'Undo' };
      else if (notice.action === 'undo' && entries[cursor]?.id === receipt.id) action = { label: 'Redo' };
      // The note says what the change left to finish; once the change is undone, nothing is.
      const note = notice.action === 'undo' ? undefined : receipt.note;
      if (!note) return { kind: 'receipt', icon: 'circle-check', text: `${verb}${receipt.label}`, ...(action ? { action } : {}) };
      const edit = notice.about?.map(about => about.rule).find(rule => rule !== undefined && state.graph.rules.has(rule));
      return { kind: 'receipt', icon: 'triangle-alert', text: `${verb}${receipt.label}`, note, ...(edit ? { edit } : {}), ...(action ? { action } : {}) };
    }
    case 'refusal': return { kind: 'refusal', icon: 'triangle-alert', text: notice.refusal.message };
    case 'error': return { kind: 'error', icon: 'circle-alert', text: notice.message };
    case 'info': return { kind: 'info', icon: 'info', text: notice.message, ...(notice.action ? { action: notice.action } : {}) };
    case 'opened': return { kind: 'opened', icon: 'square-arrow-out-up-right', text: `${notice.file}:${notice.line}`, tip: 'Opened in the code editor' };
  }
}
