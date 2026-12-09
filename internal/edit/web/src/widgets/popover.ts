// A popover anchored under the button that opens it, for the top bar's
// Problems and History. `element` is a `.popover` that already sits in the
// page, hidden. The button toggles it; a press outside both, Esc, or Tab out
// of it closes it. Esc and the button return focus to the button, and the
// button's aria-expanded follows the state. Only one popover is open at once.
export type Popover = {
  readonly isOpen: boolean;
  open(): void;
  /** Closes; `focusButton` moves focus back to the opener. */
  close(focusButton?: boolean): void;
  /** Places it again, after its content changed size. */
  place(): void;
};

export type PopoverOptions = {
  /** Called after it opened, before focus moves in. Render here if the content is lazy. */
  opened?(): void;
  /** Where focus lands on open. The popover itself when absent. */
  focus?(): HTMLElement | undefined;
};

const margin = 8;
let current: Popover | undefined;

export function popover(button: HTMLButtonElement, element: HTMLElement, options: PopoverOptions = {}): Popover {
  let open = false;

  function place() {
    if (!open) return;
    const anchor = button.getBoundingClientRect();
    const width = element.offsetWidth;
    // Right edge under the button's right edge, kept inside the viewport.
    const left = Math.min(Math.max(margin, anchor.right - width), innerWidth - margin - width);
    element.style.left = `${Math.round(Math.max(margin, left))}px`;
    element.style.top = `${Math.round(anchor.bottom + 4)}px`;
    element.style.maxHeight = `${Math.max(120, innerHeight - anchor.bottom - 4 - margin)}px`;
  }

  const onPress = (event: PointerEvent) => {
    const node = event.target;
    if (node instanceof Node && (element.contains(node) || button.contains(node))) return;
    api.close(false);
  };
  const onResize = () => place();

  const api: Popover = {
    get isOpen() { return open; },
    open() {
      if (open) return;
      current?.close(false);
      open = true;
      current = api;
      element.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      options.opened?.();
      place();
      document.addEventListener('pointerdown', onPress, true);
      addEventListener('resize', onResize);
      (options.focus?.() ?? element).focus({ preventScroll: true });
    },
    close(focusButton = false) {
      if (!open) return;
      open = false;
      if (current === api) current = undefined;
      element.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', onPress, true);
      removeEventListener('resize', onResize);
      if (focusButton) button.focus();
    },
    place,
  };

  button.addEventListener('click', () => (open ? api.close(true) : api.open()));
  element.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    api.close(true);
  });
  element.addEventListener('focusout', event => {
    const next = event.relatedTarget;
    // Focus that moved to nothing (a row removed under it) keeps the popover open.
    if (!(next instanceof Node) || element.contains(next) || next === button) return;
    api.close(false);
  });
  return api;
}
