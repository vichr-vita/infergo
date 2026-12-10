# Context menu for the rule editor

A right-click in `infergen edit` shows the browser's own menu today. Nothing in
`internal/edit/web/src` listens for `contextmenu`, the ContextMenu key, or
Shift+F10. This plan adds one menu component and gives it to the five places
where a menu saves the author a trip: the empty canvas, a rule, a fact, a
wire, and a chip in the inspector. It adds no store action and no protocol
operation.

The mocks below are the proposed CSS drawn over the real dev build.

| Rule, Light | Fact, Space | Rule at 320 px |
| --- | --- | --- |
| ![Rule menu in Light mode](context-menu/rule-light.png) | ![Fact menu in Space mode](context-menu/fact-space.png) | ![Rule menu on a phone](context-menu/rule-phone.png) |

## 1. Targets

| Target | Element | Rendered by |
| --- | --- | --- |
| Empty canvas | `.graph-viewport`, outside every node, wire, and floating control | `src/graph/index.ts` (`#viewport`) |
| Rule | `.node-rule[data-node="rule:<id>"]`, its ports included | `src/graph/index.ts` (`#buildRule`, `#drawNodes`) |
| Fact | `.node-fact[data-node="fact:<name>"]`, its ports included | `src/graph/index.ts` (`#buildFact`, `#drawNodes`) |
| Wire | `.graph-wires [data-edge]`, through its 12 px `.wire-hit` | `src/graph/index.ts` (`#drawWires`) |
| Chip | `.chip` in Reads, Results, Produced by, Read by, and a wire's two ends | `src/inspector/parts.ts` (`renderChips`) |

Everything else keeps the browser's menu, and text fields keep it always, so
copy and paste still work in Find, the naming forms, and the requirement.

| Left out | Why |
| --- | --- |
| A selection of several nodes | It does not exist. `Selection` in `store.ts` holds one rule, one fact, or one edge. |
| Ports | A port's one action is pulling a wire. A right-click on a port opens its node's menu. |
| Toolbar tiles, zoom group, minimap | Each is already a one-press control. |
| Top bar and the Problems popover | Every control there is a single button, and a problem row already selects its subject and shows its fixes. |
| History rows | A row has one action, Undo to here or Redo to here, and it is already a button on the row. The menu would hold one item, or none for the current entry. |
| Inspector header and action row | Edit, Rename, and Delete are visible buttons there. |
| Toast, keys dialog | Nothing to act on. |

## 2. Items

Rows are in order, and a rule line between groups is a separator. "Key" is the
existing shortcut, shown at the right of the row. A disabled row stays in the
menu and gives its reason as a tooltip. A hidden row is not built.

### Empty canvas

| Row | Icon | Key | Calls | Disabled or hidden |
| --- | --- | --- | --- | --- |
| New rule | `square-function` | `N` | `Canvas.#openPlaceholder('rule', …)` at the pointer, as a dropped tile does. From the keyboard, `#createAtCentre('rule')`. The form sends `add_rule`. | |
| New input | `log-in` | `I` | The same with `'input'`. The form sends `add_input`. | Disabled when `model.inputs.editable` is false: "`Inputs` is declared outside this package". |
| separator | | | | |
| Organize | `workflow` | | `Canvas.#organize()` | Disabled when the graph has no node. |
| Fit | `maximize` | `0` | `View.fit(true)` | Disabled when the graph has no node. |

### Rule

| Row | Icon | Key | Calls | Disabled or hidden |
| --- | --- | --- | --- | --- |
| Edit | `code` | `Enter` | `store.openInEditor({ rule })` | |
| separator | | | | |
| Add read | `arrow-right`, as Wire to rule | `A` | Dispatches `infergo:add-read` with `{ rule }`, as the `A` key does. The inspector opens its picker, which sends `add_read`. | Disabled when `rule.unsupported` is set, with that text. |
| Add result | `circle-dot`, the derived fact's icon | | `Canvas.#openPlaceholder('result', spot, { rule })`, the form a pulled wire opens. `spot` is `freeSpot` from under the rule's stacked results, indented by `spacing.stack`. The form sends `add_produce`. | Disabled when `rule.unsupported` is set, with that text. |
| separator | | | | |
| Rename | `pencil` | `F2` | `Canvas.#rename(key)`, which sends `rename_rule` | |
| Copy name | `copy` (new) | | `copyText(store, rule.id)` (new helper) | |
| separator | | | | |
| Delete | `trash` | `Delete` | `Canvas.#remove(key, state)`, which sends `delete_rule` and asks first when `deleteNote` says more goes with it | Destructive. |

### Fact

| Row | Icon | Key | Calls | Disabled or hidden |
| --- | --- | --- | --- | --- |
| Edit | `code` | | `store.openInEditor({ fact })` | |
| separator | | | | |
| Wire to rule | `arrow-right` | `W` | `store.hold(fact)`. Focus returns to the fact, so the arrows and Enter pick a rule, a click on a rule drops, a click on empty canvas starts a rule that reads it, and Esc puts it down. All of that exists. | Disabled when no rule in `verdicts(graph, fact)` is `ok`: "No rule can take it". |
| Request output, or Stop requesting when it is requested | `flag` | | `applyAndSettle(store, { op: 'set_requested', fact, requested })` | Hidden when the fact has no producer and is not requested, as the inspector's switch is. Disabled when `model.outputs.editable` is false, with the inspector's reason. |
| separator | | | | |
| Rename | `pencil` | `F2` | `Canvas.#rename(key)`, which sends `rename_fact` | |
| Copy name | `copy` (new) | | `copyText(store, fact)` | |
| separator | | | | |
| Remove input, or Remove result for a derived fact | `trash` | `Delete` | `Canvas.#remove(key, state)`, which sends `remove_input` or `remove_produce` | Destructive. Disabled with the reason `#remove` announces today: the fact has several producers, or none. Also disabled for an input when `model.inputs.editable` is false. |

### Wire

| Row | Icon | Key | Calls | Disabled or hidden |
| --- | --- | --- | --- | --- |
| Select `<source>` | The node's kind icon | | `store.select(…)` with the node the wire leaves. The canvas reveals and focuses it. | |
| Select `<target>` | The node's kind icon | | The same for the node the wire enters. | |
| separator | | | | |
| Remove wire | `trash` | `Delete` | `Canvas.#removeEdge(edge)`, which sends `remove_read` or `remove_produce` | Destructive. Disabled when the wire's rule is `unsupported`, with that text. |

The two Select rows are in flow order: fact then rule for a read, rule then
fact for a result. A long name ends in an ellipsis.

### Inspector chip

| Row | Icon | Key | Calls | Disabled or hidden |
| --- | --- | --- | --- | --- |
| Select | The chip's glyph | | `selectFact(store, name)` or `selectRule(store, name)`, what a click on the chip does | |
| Edit | `code` | | `store.openInEditor({ fact })` or `({ rule })` | |
| Copy name | `copy` (new) | | `copyText(store, name)` | |
| separator | | | | |
| Remove read, or Remove result | `trash` | `Delete` | `item.remove.run()` | Destructive. Hidden when the chip has no `remove`: Produced by, Read by, and a wire's ends. Disabled with `item.remove.disabled`. |

A chip that only previews a pending read (`item.pending`) has no menu.

### Cut from the menus

| Item | Why |
| --- | --- |
| Undo, Redo, Find, Zoom in, Zoom out | The top bar, the zoom group, the wheel, and the keys already cover them. |
| Fixes for a node's problems | The right-click selects the node, which opens the inspector with the same fix buttons and their diff preview. |
| Edit requirement | One click away in the inspector the right-click just opened. |
| Change type | `set_type` has no form on the page, only fixes use it. A menu row would need a new form. |
| Duplicate, Copy, Paste, Group | The protocol has no operation for them. |
| New rule that reads this fact | Wire to rule already does it: hold the fact, then click empty canvas. |

### New code the items need

| New | Where | What |
| --- | --- | --- |
| `copyText(store, text)` | `src/widgets/actions.ts` | `navigator.clipboard.writeText`, then `store.notify` with `Copied <text>` as an `info` notice, or the failure as an `error` notice. Not a store action. |
| `copy` icon | `src/icons.ts` | Lucide `Copy`. |
| `View.cancelPan()` | `src/graph/view.ts` | What the window `blur` handler does to `#pointers` and `#pan`, so a menu opened during a press does not turn into a pan. |

## 3. Interaction

### Opening

| Way in | Behaviour |
| --- | --- |
| Right-click, or Ctrl+click on macOS | The `contextmenu` event. The menu opens with its top-left corner at the pointer. No row is lit until the pointer or a key moves. |
| ContextMenu key, Shift+F10 | A `keydown` handler opens the menu for the focused element and swallows the `contextmenu` event the browser may send after it. Reading only `contextmenu` is not enough, because macOS has no such key and no such event for Shift+F10. The menu opens under the focused element's left edge, 4 px below it, with the first row lit. |
| Shift+right-click | The browser's menu, on every target. This is the way out for someone who wants Inspect or the browser's own Copy. |
| Touch long-press | A 500 ms hold that moves less than `dragThreshold` (4 px, `drag.ts`). See [Touch](#touch). |

Which menu the keyboard opens:

| Focus | Menu |
| --- | --- |
| A node | That node's menu, under the node. |
| The canvas, with a wire selected | The wire's menu, at the middle of the wire (`getPointAtLength` of half its length, through `getScreenCTM`). This matches Delete, which removes a selected wire first. |
| The canvas, nothing else | The canvas menu, at the centre of the part the inspector leaves free (`#uncovered`). |
| A chip | The chip's menu, under the chip. |
| A text field | None. The browser's menu. |

### What opening does to the target

| Target | Before the menu shows |
| --- | --- |
| Rule or fact | `store.select` it, make it the canvas's current node, and focus it with `focusQuietly`, so the menu is about the selected node and focus has a place to return to. |
| Wire | `store.select({ edge })`. |
| Empty canvas | Nothing. The selection stays. |
| Chip | Focus the chip. It is not selected, because selecting a chip's node replaces the view the chip is in. |

The canvas also calls `#cancelGestures()` and `View.cancelPan()` before it
answers, so the press that opened the menu cannot move a node or pan. While a
fact is held, a right-click puts it down (`store.cancel()`) and opens nothing,
as Esc does.

### Placement

`placeMenu` is a pure function of the menu's size, the point or box, and the
viewport.

1. At a point, the top-left corner sits on the point. If the menu would pass
   the right edge, its right edge sits on the point instead. The same holds
   for the bottom edge.
2. Under a box, the menu opens 4 px below its left edge, or 4 px above it
   when there is no room below.
3. Both axes are then clamped to 8 px inside the viewport.
4. A menu taller than the viewport starts 8 px from the top, takes
   `max-height: viewport - 16px`, and scrolls inside itself.

The menu is `position: fixed` on `<body>`, between 184 px and
`min(320px, 100vw - 16px)` wide, so it never adds horizontal scroll. In the
mock at 320 px, a canvas menu asked for at x = 300 landed at left 116 with the
page's `scrollWidth` unchanged.

### Keys while it is open

Focus is inside the menu, and the menu stops every `keydown` from reaching
the canvas and the shell, so `N`, `Delete`, `?`, and `/` do nothing.

| Key | Does |
| --- | --- |
| Down, Up | Next and previous row, wrapping. Separators are skipped. A disabled row takes focus, so its tooltip can give the reason. |
| Home, End | First and last row. |
| Enter, Space | Runs the lit row. On a disabled row, nothing. |
| A letter | Moves to the next row whose label starts with it. Optional, about five lines. |
| Esc | Closes. Focus returns. |
| Tab, Shift+Tab | Closes. Focus returns, and the key is consumed. |

### Closing

| Cause | Focus |
| --- | --- |
| A row is chosen | The menu closes, focus returns to the opener with `focusQuietly`, and only then the row's `run` is called. A row that opens a form or the Add read picker then takes focus from there, as it does after its key today. |
| Esc, Tab | Returns to the opener. |
| A press outside the menu, with any button | Stays where the press puts it. A right press on another target opens that target's menu. |
| A wheel event outside the menu, a window resize or blur, the tab hidden, focus leaving the menu | Returns to the opener. |
| The model's revision changes, or a fact is picked up | Returns to the opener. `main.ts` calls `closeMenu()` from two store watchers. |

A programmatic glide of the view does not close the menu. Selecting a node
near the inspector's edge glides the view to reveal it, and that must not
shut the menu the same click opened.

### Destructive rows

A destructive row is the last one, after a separator, and has the `trash`
icon. At rest it looks like any other row. Lit, it takes `--error-surface`
and `--error-foreground`, as `.btn-danger` does. It runs the same code as the
Delete key, so a delete that takes more with it still asks in the existing
`.graph-confirm` popover, with focus on Keep.

### ARIA

| Part | Markup |
| --- | --- |
| Menu | `<div class="popover menu" id="menu" role="menu" aria-label="<target name>" tabindex="-1">` |
| Row | `<button type="button" class="menu-row menu-item" role="menuitem" tabindex="-1" data-menu-item="<id>">`, with `aria-keyshortcuts` when it has a key, and `aria-disabled="true"` plus `aria-describedby` naming its inline reason (`.menu-reason`) when it cannot run |
| Separator | `<div class="menu-separator" role="separator">` |
| Icon, key | `aria-hidden="true"` |

The canvas's `#graph-help` text gains "Shift F10 opens the menu." The keys
dialog and `docs/editor.md` gain one row for `Shift+F10`.

### Touch

A long press is in scope, and it is the first thing to drop if the work runs
long, because every row has another touch route.

- `provideMenu` starts a 500 ms timer on a primary `pointerdown` with
  `pointerType === 'touch'` that is not on a port, a button, or a field. It
  clears the timer when the pointer moves 4 px, lifts, or is cancelled, or a
  second pointer goes down.
- When the timer fires, it asks the provider as a right-click would, opens
  the menu at the finger, and swallows the `click` that follows the lift, the
  way `View` swallows the click that ends a pan.
- One press opens one menu. If the browser also sends `contextmenu` for the
  same press, the handler only calls `preventDefault`.
- `.graph-viewport` and `.chip` get `-webkit-touch-callout: none`.

A timer is needed because the browser's own event cannot be relied on. In
headless Chromium with touch emulation, a 1.2 s hold on a node and on empty
canvas sent `pointerdown`, `pointerup`, and `click`, and no `contextmenu`.

## 4. Look

| Property | Value |
| --- | --- |
| Surface | `.popover`: `--popover` fill, 1 px `--border`, `--radius`, `--shadow-lg`, 4 px padding. Opaque in both modes. |
| Layer | `z-index: 70`: above the top bar popovers (50) and the toast (60), below tooltips (100), so a disabled row's reason shows over the menu. |
| Width | 184 px to `min(320px, 100vw - 16px)`, fitted to the longest row. |
| Row | `.menu-row`: 28 px, `--radius-md`, 8 px side padding, 8 px gap, `--text-xs` in `--font-sans`, weight 400, `--foreground`. |
| Icon | Lucide from `src/icons.ts`, 16 px, 2 px stroke, `--muted-foreground`, and `--foreground` on the lit row. Every row has one. |
| Label | One or two words. A long name ends in an ellipsis. |
| Key | `.kbd` at 16 px with `--text-2xs`, as in a tooltip, at the right, 16 px clear of the label. |
| Lit row | `--accent` fill. The lit row is the focused row, and a pointer entering a row focuses it, so there is never a second highlight. |
| Destructive row, lit | `--error-surface` fill, `--error-foreground` label and icon. |
| Disabled row | 50% opaque, focusable, reason in `data-tip`. |
| Separator | 1 px of `--border`, 4 px above and below, across the whole menu. |
| Motion | None. The menu appears and leaves at once, as the top bar popovers do. |
| Touch | Rows are 36 px, as `.combo-option` is, and keys hide. |
| Light and Space | Only tokens, so nothing is written per mode. In Space mode `--accent` is 6% white and `--shadow-lg` is the darker one. No glow, no blur. |

The CSS, for `src/ui/controls.css` after `.menu-row`:

```css
.menu { position: fixed; z-index: 70; min-width: 184px; max-width: min(320px, calc(100vw - 16px)); max-height: calc(100dvh - 16px); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.menu:focus { outline: none; }
.menu-item > svg { flex: none; width: 16px; height: 16px; color: var(--muted-foreground); }
.menu-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.menu-keys { display: inline-flex; flex: none; gap: 2px; margin-left: 16px; }
.menu-keys .kbd { height: 16px; min-width: 16px; font-size: var(--text-2xs); }
button.menu-item:focus { background: var(--accent); outline: none; }
.menu:has(.menu-item:focus) .menu-item:hover:not(:focus) { background: transparent; }
.menu-item:focus > svg { color: var(--foreground); }
.menu-item.danger:focus { background: var(--error-surface); color: var(--error-foreground); }
.menu-item.danger:focus > svg { color: var(--error-foreground); }
.menu-item[aria-disabled="true"] { opacity: 0.5; cursor: default; }
.menu-separator { height: 1px; margin: 4px -4px; background: var(--border); }
@media (pointer: coarse) { .menu-item { min-height: 36px; } .menu-keys { display: none; } }
```

### Addition to DESIGN.md

One bullet in "Fields and small parts", after `.popover`:

```md
- `.menu` is the context menu: a `.popover` at the pointer, 184 to 320 px
  wide, above the toast and below tooltips. Its rows are `.menu-row` with a
  16 px icon, a label, and the row's key as a 16 px `.kbd` at the right. The
  lit row is the focused one, and a pointer entering a row focuses it. A
  destructive row comes last, after a separator, and takes
  `--error-surface` and `--error-foreground` while lit. A row that cannot
  run is 50% opaque, keeps focus, and gives its reason as a tooltip.
  Separators are 1 px of `--border` across the menu. It appears at once.
  On touch screens rows are 36 px and keys hide.
```

## 5. Architecture

### The component

`src/widgets/menu.ts` owns one menu element, made on first use and appended
to `<body>` as the tooltip is. It knows nothing about the store or the
regions.

```ts
import type { IconName } from '../icons';

/** One row or a separator, in display order. `keys` is split on spaces, as `data-tip-kbd` is. */
export type MenuItem =
  | { kind: 'item'; id: string; label: string; icon: IconName; keys?: string; danger?: boolean; disabled?: string; run(): void }
  | { kind: 'separator' };

export type Menu = {
  /** The menu's accessible name: the target's name. */
  label: string;
  /** No rows means: suppress the browser's menu and open nothing. */
  items: MenuItem[];
  /** Keyboard only: the box to open under. Defaults to the focused element's box. */
  anchor?: DOMRect;
  /** Where focus returns. Defaults to the element that had focus when the menu opened. */
  focus?: HTMLElement;
};

export type MenuRequest = { target: Element; via: 'pointer' | 'keyboard' | 'touch'; point?: { x: number; y: number } };

/**
 * A region calls this once in mount. For a right-click, a long press, the
 * ContextMenu key, or Shift+F10 inside `root`, `provide` returns the menu, or
 * undefined to leave the browser's own. It selects and focuses its target first.
 */
export function provideMenu(root: HTMLElement, provide: (request: MenuRequest) => Menu | undefined): void;

export function closeMenu(): void;

// Pure, for menu.test.ts. Size, Point, and Rect are declared in this file: widgets do not import from a region.
export function placeMenu(size: Size, at: Point | Rect, viewport: Size, margin?: number): { left: number; top: number; maxHeight: number };
export function tidy(items: MenuItem[]): MenuItem[]; // drops a leading, a trailing, and a doubled separator
export function step(items: readonly MenuItem[], from: number, key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End'): number;
```

`provideMenu` attaches `contextmenu`, `keydown`, and the touch timer to
`root`. It returns early, leaving the browser's menu, when Shift is down on a
pointer event or `typingTarget(event.target)` is true.

### How targets register

Each region registers one provider for its own root and builds its rows with
pure functions that take the state and a small commands object. The functions
return `MenuItem[]` and touch no DOM, so Node can test them.

```ts
// src/graph/menu.ts
export type CanvasCommands = {
  newNode(kind: 'rule' | 'input', at?: Point): void; // at: client point, else the centre
  organize(): void; fit(): void;
  edit(target: OpenRequest): void;
  addRead(rule: string): void; addResult(rule: string): void;
  hold(fact: string): void; setRequested(fact: string, requested: boolean): void;
  rename(key: string): void; remove(key: string): void; removeEdge(edge: Edge): void;
  select(selection: Selection): void; copy(text: string): void;
};
export function canvasItems(state: State, commands: CanvasCommands, at?: Point): MenuItem[];
export function ruleItems(state: State, rule: string, commands: CanvasCommands): MenuItem[];
export function factItems(state: State, fact: string, commands: CanvasCommands): MenuItem[];
export function edgeItems(state: State, edge: Edge, commands: CanvasCommands): MenuItem[];
```

`Canvas` implements `CanvasCommands` with one-line calls to the private
methods section 2 names, and its provider resolves the target with
`closest('[data-node]')`, then `closest('[data-edge]')`, then the viewport. It
returns undefined over `.graph-toolbar`, `.graph-zoom`, `.graph-minimap`, and
`.graph-overlay > *`. The inspector does the same with
`chipItems(item, commands)` in `src/inspector/menu.ts`, reading the `ChipItem`
that `renderChips` already keeps on each `li`.

### Work split

Three implementers. With two, A also takes C's files.

| Worker | Owns | Delivers |
| --- | --- | --- |
| A, menu and build lead | `src/widgets/menu.ts`, `src/widgets/menu.test.ts`, `src/ui/controls.css`, `src/icons.ts`, `src/widgets/actions.ts`, `src/main.ts`, `editor.html`, `DESIGN.md`, `internal/edit/web/README.md`, `docs/editor.md`, and the rebuilt `editor.js` and `editor.css` after the merge | The component, its CSS, `copy`, `copyText`, the two `closeMenu()` watchers in `main.ts`, the `Shift+F10` row in the keys dialog, and the docs. |
| B, canvas | `src/graph/menu.ts`, `src/graph/menu.test.ts`, `src/graph/index.ts`, `src/graph/view.ts`, `src/graph/graph.css`, `tests/ui/editor-menu.spec.cjs`, `tests/ui/editor-fixture.cjs` | The four canvas menus, `CanvasCommands`, the gesture cancel, the `#graph-help` sentence, and the browser tests. |
| C, inspector | `src/inspector/menu.ts`, `src/inspector/menu.test.ts`, `src/inspector/parts.ts`, `src/inspector/index.ts`, `src/inspector/inspector.css`, `tests/ui/editor-inspector.spec.cjs` | The chip menu and its tests. |

Nobody changes `store.ts`, `protocol.ts`, `derive.ts`, `drag.ts`, `mock.ts`,
or the Go server. A first commits `menu.ts` with the types above and a
`provideMenu` that opens nothing, together with `copyText` and the icon. B and
C branch from that commit and A fills the component in behind the same
signatures. Only A commits the built bundle.

## 6. Tests

### Unit, with `npm run test:editor`

| File | Checks |
| --- | --- |
| `src/widgets/menu.test.ts` | `placeMenu`: stays at the point when it fits. Flips at the right and bottom edges. At 320 by 568 with the point in the bottom right corner, the box lies within 8 px of every edge. A menu taller than the viewport gets `top: 8` and a `maxHeight`. Under a box it opens below, and above when there is no room. `tidy` drops stray separators. `step` wraps, skips separators, and lands on disabled rows. |
| `src/graph/menu.test.ts` | With the fixture model: the row ids of each menu in order. An `unsupported` rule disables Add read and Add result with its reason. An input ends in Remove input and has no Request output row. A requested fact reads Stop requesting. Outputs declared elsewhere disable that row. A fact with two producers disables Remove result with the reason. A read wire lists the fact first and a result wire the rule first. Each `run` calls its command once with the right arguments. |
| `src/inspector/menu.test.ts` | A chip with `remove` has the remove row, one without does not, and a `disabled` reason passes through. |

### Browser, `tests/ui/editor-menu.spec.cjs`

These run against the real server through `editor-fixture.cjs`, so each
checks the Go file on disk.

| Test | Steps |
| --- | --- |
| Right-click a rule and rename it | Right-click `rule:TenureAward`. The menu is visible and named TenureAward, the node has `.selected`, and the inspector shows the rule. Click `[data-menu-item="rename"]`, type a name in `nameField`, press Enter. The toast reports the rename and `bonus.go` has the new `func` name. |
| Keyboard | Focus a derived fact, press Shift+F10, move to Request output with the arrows, press Enter. `facts.go` gains the output field. Open again and press Esc: the menu is gone and the fact has focus. |
| Empty canvas | Right-click `emptySpot`, choose New rule. The name field opens at the pointer. Name it, and the rule is in `bonus.go`. |
| Wire | Right-click `wirePoint` of a read, choose Remove wire. The parameter leaves the rule's signature. |
| Phone width | At 320 by 568, open the canvas menu near the bottom right corner. Its box is inside the viewport and `expectFits` passes. |
| Text fields | Right-click `#find`. No `#menu` shows and the event's default is not prevented. |
| Touch, Chromium only | With `hasTouch`, hold a node for 600 ms through CDP `Input.dispatchTouchEvent`. The menu opens. Lifting runs no row and keeps the selection. |

`tests/ui/editor-inspector.spec.cjs` gains one test: right-click a chip in
Reads, choose Remove read, and the parameter leaves the file.

## Evidence

| Claim | Basis |
| --- | --- |
| Nothing handles `contextmenu`, the ContextMenu key, or F10 | Measured: a search of `src/` and `editor.html` finds none. |
| A right-click focuses the node and leaves the selection alone | Measured in headless Chromium on the dev build. |
| Chromium sends `contextmenu` after the ContextMenu key and after Shift+F10, at the focused element | Measured in headless Chromium on Linux. |
| macOS sends no `contextmenu` for Shift+F10, and iOS Safari none for a long press | From memory, not checked here. The design does not depend on either event. |
| A long touch sends no `contextmenu` | Measured in headless Chromium with touch emulation only. A real Android phone may differ, which is why one press opens one menu. |
| The dev page is a secure context with `navigator.clipboard` when opened from `file://` | Measured in Chromium. The shipped page is served from `127.0.0.1`, which is a secure context too (inferred). |
| The menu fits at 320 px and adds no horizontal scroll | Measured on the mock, with the CSS above injected into the dev build. |
| WebKit behaves the same | Not checked. Playwright's WebKit does not start on this machine: `libicudata.so.74` is missing. |

## Decisions

1. A right-click or Shift+F10 selects its node, on every width, and the menu acts on the selection, as Delete and F2 do. A long press selects nothing, so on a phone no inspector sheet rises behind the menu. While the menu is open its node is ringed (`.menu-opener`) and its wire drawn as selected, and a row selects the node when it runs, except Copy name. The touch menu opens about 12 px from the finger and clear of the node, above or beside both, so neither covers the first row. A derived fact with one producer gets a Select row for it; with several it gets none.
2. Copy name stays.
3. History rows get no menu. Their button already does the one thing.
4. While a fact is held, a right-click puts it down and opens nothing, as Esc does.
5. The long press ships in this change.
