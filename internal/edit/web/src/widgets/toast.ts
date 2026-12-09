// The toast: `state.notice` at the bottom centre of the window, one at a time.
// main.ts mounts it once into #toast-host. A receipt shows its label with Undo
// or Redo, a refusal and an error show their message with a warning or error
// look, an info notice shows its message and its optional action, and the
// confirmation of Edit shows only the file and line it opened. It leaves after
// 6 s (the Edit confirmation after 2 s), when the next notice replaces it, or
// when its button is used. The same Edit confirmation again only restarts its
// timer. The timer pauses while the pointer or keyboard focus is on it. It
// never takes focus, and it is not a live region: main.ts announces notices
// itself.
import { h, holdsFocus, setText } from '../dom';
import { icon, type IconName } from '../icons';
import { canUndo, type Notice, type Store } from '../store';

const lifetime = 6000;
const openedLifetime = 2000;

type Shown = { kind: string; icon: IconName; text: string; tip?: string; action?: { label: string; run: () => void } };

export function mountToast(host: HTMLElement, store: Store) {
  const glyph = h('span', { class: 'toast-icon' });
  const message = h('span', { class: 'toast-message' });
  const action = h('button', { type: 'button', class: 'btn btn-sm btn-ghost toast-action', 'data-action': 'toast-action', hidden: true });
  const toast = h('div', { class: 'toast', id: 'toast', hidden: true }, glyph, message, action);
  host.append(toast);

  let run: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shownIcon: IconName | undefined;
  let shownLifetime = lifetime;
  // The timer waits while the pointer rests on the toast or keyboard focus is in it.
  let hovered = false;
  let keyboard = false;
  // The notice is gone but keyboard focus is still on the button: hide once focus leaves.
  let lingering = false;

  const arm = () => {
    clearTimeout(timer);
    if (!hovered && !keyboard && !toast.hidden) timer = setTimeout(() => store.dismissNotice(), shownLifetime);
  };
  const hide = () => {
    clearTimeout(timer);
    lingering = false;
    // A button focused by a press would leave focus on nothing; give it to the canvas.
    if (holdsFocus(toast)) document.getElementById('graph-root')?.focus({ preventScroll: true });
    toast.hidden = true;
  };
  toast.addEventListener('pointerenter', () => { hovered = true; clearTimeout(timer); });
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

  store.watch(s => [s.notice], () => {
    const shown = describe(store);
    if (!shown) {
      clearTimeout(timer);
      // A keyboard user's focused button stays, inert, so focus is not dropped
      // on the page; the receipt of what it did usually replaces it at once.
      if (keyboard && holdsFocus(toast)) { action.setAttribute('aria-disabled', 'true'); run = undefined; lingering = true; return; }
      hide();
      return;
    }
    lingering = false;
    const repeat = !toast.hidden && toast.dataset.kind === shown.kind && message.textContent === shown.text;
    shownLifetime = shown.kind === 'opened' ? openedLifetime : lifetime;
    toast.dataset.kind = shown.kind;
    toast.className = `toast toast-${shown.kind === 'refusal' ? 'warning' : shown.kind === 'error' ? 'error' : 'neutral'}`;
    if (shownIcon !== shown.icon) { glyph.replaceChildren(icon(shown.icon)); shownIcon = shown.icon; }
    if (shown.tip) glyph.dataset.tip = shown.tip;
    else delete glyph.dataset.tip;
    setText(message, shown.text);
    run = shown.action?.run;
    action.removeAttribute('aria-disabled');
    if (shown.action) setText(action, shown.action.label);
    action.hidden = !shown.action && !holdsFocus(action);
    if (!shown.action && !action.hidden) action.setAttribute('aria-disabled', 'true');
    // Restart the entrance so a replacement reads as new, but not for the same notice again.
    if (!repeat) {
      if (!toast.hidden) { toast.classList.remove('toast-enter'); void toast.offsetWidth; }
      toast.classList.add('toast-enter');
    }
    toast.hidden = false;
    arm();
  });
}

// What the toast shows for the current notice. A receipt offers Undo while it
// is the newest applied entry, and Redo after it was just undone.
function describe(store: Store): Shown | undefined {
  const state = store.state;
  const notice: Notice | undefined = state.notice;
  if (!notice) return undefined;
  switch (notice.kind) {
    case 'receipt': {
      const { receipt } = notice;
      const verb = notice.action === 'undo' ? 'Undid: ' : notice.action === 'redo' ? 'Redid: ' : '';
      const { entries, cursor } = state.history;
      let action: Shown['action'];
      if (notice.action !== 'undo' && entries[cursor - 1]?.id === receipt.id && canUndo(state)) action = { label: 'Undo', run: () => void store.undo() };
      else if (notice.action === 'undo' && entries[cursor]?.id === receipt.id) action = { label: 'Redo', run: () => void store.redo() };
      return { kind: 'receipt', icon: 'circle-check', text: `${verb}${receipt.label}`, ...(action ? { action } : {}) };
    }
    case 'refusal': return { kind: 'refusal', icon: 'triangle-alert', text: notice.refusal.message };
    case 'error': return { kind: 'error', icon: 'circle-alert', text: notice.message };
    case 'info': return { kind: 'info', icon: 'info', text: notice.message, ...(notice.action ? { action: notice.action } : {}) };
    case 'opened': return { kind: 'opened', icon: 'square-arrow-out-up-right', text: `${notice.file}:${notice.line}`, tip: 'Opened in the code editor' };
  }
}

