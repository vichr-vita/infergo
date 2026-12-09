# Editor overhaul: gaps, decisions, and plan

This plan replaces the page that `infergen edit` serves. The Go files stay the
only source of truth for rules and facts, and the server keeps editing bytes in
place. What changes is how the page shows a ruleset and how you compose rules
in it. The first design is in [gui-editor.md](gui-editor.md) and stays in git
history. There is no toggle back to it.

## What the user asked for

1. Rule composition comes first. Rules flow left to right.
2. Creating a rule is a drag from a toolbar onto the canvas.
3. Facts are items on the canvas with wires, like rules.
4. Facts look different from rules.
5. Less text.
6. Rule code is edited in the code editor. The Edit button opens VS Code at the
   rule by default.
7. Items stay where the user drags them until the user presses Organize.
8. The visual style follows T3 Code.
9. The old design is replaced, not kept behind a switch.

## Gaps in the current page

I ran the current page on a copy of `ruleset/bonus` at 1440 × 900 in light and
dark mode and read `internal/edit/web/src`. These are measured from that run
unless marked otherwise.

| # | Gap | Evidence |
| --- | --- | --- |
| G1 | Rules flow top to bottom. | `place()` in `graph/layout.ts` runs dagre with `rankdir: 'TB'`. |
| G2 | The canvas gets a third of the window. | The graph viewport is 694 px of 1440. A 204 px facts column and a 436 px rule column take the rest. |
| G3 | Facts are text rows, not items. | A fact appears as a row in the left column, a row inside each node that reads or produces it, a wire label, and a row in the sheet. `financeRequired` is on screen four times. |
| G4 | A new rule is a button and a three-field form. | `New rule` opens name, result, and type fields. Nothing can be dragged from a toolbar. |
| G5 | Nodes cannot be moved. | Every model change reruns dagre. `docs/editor.md` lists "You cannot arrange nodes by hand" as a limit. No position is stored anywhere. |
| G6 | The page is mostly text. | Every node carries its requirement paragraph and every type. The page has a summary sentence, a status sentence, a hint line of three sentences, and text buttons (`Fit map`, `Actual size`, `Delete rule`). |
| G7 | Code is edited in the page. | A CodeMirror pane shows one declaration and saves on a pause. It cannot show helpers or types, and it is 60% of the 572 kB bundle (inferred from the three CodeMirror packages being the only large dependency besides dagre). |
| G8 | One theme. | The light and dark screenshots are identical. The tokens are a fixed black page with square 1 px boxes. |
| G9 | Wiring and moving would collide. | Today a drag on a fact row picks the fact up. Once nodes move by dragging, the same gesture cannot also mean "wire". |
| G10 | Controls are large and square. | Buttons are 44 px tall with no radius. `internal/edit/web/README.md` forbids rounded corners, shadows, and icons, which is the opposite of the style asked for. |
| G11 | Dead controls. | The Scenario select is disabled and reads "Values off". |

## Decisions

### D1. The canvas is the page

The canvas fills the window under a 44 px top bar. The facts column, the
summary line, the status line, the hint line, the list view, and the code pane
go away. What they did moves into smaller parts:

| Old | New |
| --- | --- |
| Facts column | Fact nodes on the canvas. |
| Rule sheet, 436 px column | An inspector panel, 280 px, shown only while something is selected. |
| Summary line | A problems badge and an evaluator dot in the top bar, each with a tooltip. |
| Status line | A toast with the newest receipt and an Undo button. Refusals are toasts too. |
| History tab | A popover behind a clock icon in the top bar. |
| Hint line | Nothing. The keys dialog (`?`) stays. |
| List view at 1100 px and below | The canvas at every width. The top bar collapses, and the inspector becomes a sheet at the bottom. |
| Scenario select | Removed. Live values were never built. |

The list view was the small-screen form of the old three columns. A canvas
that pans and zooms by touch does not need a second layout, and keeping one
would mean keeping the sheet twice.

### D2. A bipartite graph, left to right

Every rule and every fact is a node. A rule's result is a wire from the rule to
the fact. A read is a wire from the fact to the rule. Inputs sit at the left
with no producer, requested outputs are marked, and dagre lays the graph out
with `rankdir: 'LR'` when the user asks for it.

A wire needs no label any more, because the fact it carried is now the node at
its end. That removes the largest block of repeated text (G3). It costs nodes.
The bonus ruleset goes from 26 nodes to 66. The nodes are small (D3), and the
user arranges them (D5), so this is the right trade for "facts are items on the
plane".

### D3. Rules are cards, facts are pills

A rule is a 36 px card with an 8 px radius, a raised surface, a function icon,
and its name in semibold mono. A fact is a 26 px pill with a full radius, a flat
muted surface, and its name in regular mono. Its type is in the tooltip and the
inspector. An
icon in the pill says whether the fact is an input, derived, or a requested
output, and a requested output takes the accent tint. Shape, height, surface,
weight, and icon all differ, so the distinction does not rest on colour.
[DESIGN.md](../../DESIGN.md) has the exact values.

Requirement text, file and line, and diagnostics live in the inspector and in
tooltips, not in the node.

### D4. Pointer Events for every drag, and no drag-and-drop library

The page has three drags: moving a node, pulling a wire out of a port, and
dragging a new item from the toolbar. All three use Pointer Events with
`setPointerCapture`, as the existing wiring in `drag.ts` does.

| Option | Verdict |
| --- | --- |
| Pointer Events, hand-written | Chosen. One code path for mouse, touch, and pen. The drag can pan the canvas at its edges, show a ghost at canvas zoom, and snap to ports. The repository already has the pan and zoom view, hit testing through `data-drop-*` attributes, and tests for the thresholds. |
| HTML5 drag and drop (`draggable`, `dragstart`) | Rejected. It does not fire on touch screens without a polyfill, the browser draws the drag image, and `dragover` gives no pointer capture, so edge panning and port snapping are awkward. The suite also runs in WebKit, where native drag and drop is the least consistent. |
| React Flow (`@xyflow/react`) | Rejected for now. It is the standard node editor and would replace `view.ts`, the node drag, and the wires. It also brings React, and the page is 5,000 lines of TypeScript with its own store that would be rewritten around it. The parts React Flow provides are the parts that already work here. If the page later needs minimaps, node resizing, or grouped selection, this is the option to revisit. |
| dnd-kit, Pragmatic drag and drop | Rejected. dnd-kit needs React. Pragmatic drag and drop wraps the HTML5 API and inherits its limits on a zoomed canvas. |

Because moving and wiring both start with a press on a node, they get separate
handles (G9). A press on a node's body moves it. A press on the port at its
right edge pulls a wire.

| Gesture | Effect |
| --- | --- |
| Drag the Rule tile from the toolbar to the canvas | A placeholder appears at the drop point with a name field. Enter writes `add_rule` with one `bool` result named after the rule. |
| Drag the Input tile to the canvas | A placeholder pill with name and type fields. Enter writes `add_input`. |
| Drag a node's body | Moves the node. Nothing is written to Go source. |
| Drag a fact's port to a rule | `add_read`. Rules that can take the fact light up, the rest dim, and a drop that would close a cycle is refused. |
| Drag a fact's port to empty canvas | A new rule that reads the fact. |
| Drag a rule's port to empty canvas | A new result of that rule, with name and type fields. `add_produce`. |
| Select a wire, press Delete | `remove_read` for a wire into a rule, `remove_produce` for a wire out of one. |
| Double-click a rule, or its Edit button, or Enter | Opens the rule in the code editor (D7). |

Each pointer gesture keeps a keyboard form. `N` and `I` place a new rule or
input at the centre of the view, `W` picks up a fact, arrows move along wires,
and Alt with an arrow key moves the focused node 16 px.

### D5. Positions live in `infergo.layout.json` beside the rules

Positions need a home that survives a restart (G5). The options:

| Where | Verdict |
| --- | --- |
| A sidecar file in the ruleset directory | Chosen. It survives restarts, it can be committed so a team shares one arrangement, and it can be ignored by anyone who does not want it in git. |
| Browser `localStorage` | Rejected. Storage is per origin, and `infergen edit` picks a new port on every run, so the origin changes and the layout would be lost each time. |
| The user's config directory | Rejected. It survives restarts but cannot be shared and breaks when the directory moves. |
| Comments in the Go source | Rejected. Dragging a node would rewrite rule files and show up in every diff. |

The file is named `infergo.layout.json`, not `infergen.*`, because the
generator treats `infergen.json` as a config file. It holds the top-left corner
of each node in canvas units, keyed by kind and name, with sorted keys and one
node per line so diffs stay small:

```json
{
  "version": 1,
  "nodes": {
    "fact:active": { "x": 40, "y": 120 },
    "rule:FinalBonus": { "x": 920, "y": 310 }
  }
}
```

Rules for the file:

- The page owns the positions. The server stores what the page sends and
  validates it: a size cap, finite numbers, and keys that start with `rule:` or
  `fact:`.
- No file means no arrangement yet. The page lays everything out with dagre
  and writes nothing, so opening a ruleset still writes nothing.
- The first move or the first Organize writes the whole map. From then on every
  node has a saved position and a model change never moves an existing node.
- A node that appears later (a new rule, a rule added in the IDE) is placed
  beside the nodes it is wired to, clear of other nodes, and saved.
- A rename keeps the position. The page already recognises a rename as one
  name leaving and one arriving at the same file and line.
- Organize runs dagre over everything, saves the result, and shows a toast
  with Undo that restores the previous positions.
- Moves are not entries in History. History is the journal of Go source
  changes, and a layout change touches no Go file.

### D6. The code pane is removed

Rule bodies are edited in the code editor (D7), so the page stops shipping its
own. `src/code/`, the three CodeMirror packages, and the gesture preview that
drew a diff in the pane are deleted. The inspector shows the requirement, which
stays editable in place because it is one sentence of prose, and the file and
line with the Edit button.

The `replace_source` operation has no caller left in the page. It is removed
from the protocol and the server in the cleanup workstream, after the page
lands.

### D7. Edit opens the code editor through the server

The page posts the rule's name to `POST /api/open`. The server looks up the
file and line in its own model and starts the editor command.

| Mechanism | Verdict |
| --- | --- |
| The server runs a command | Chosen. It works for any editor with a command line, needs no browser permission prompt, and the page never sends a path. |
| A `vscode://file/…` link from the page | Rejected as the default. The browser asks for permission on each origin, and the origin changes with the port. It also ties the page to one editor. |

The command is a template with `{file}`, `{line}`, and `{column}`. The default
is `code --goto {file}:{line}:{column}`. The template is split on spaces into
arguments before the placeholders are filled, and it is run without a shell, so
a path with spaces stays one argument.

It is set with `--editor` or `INFERGEN_EDITOR`:

```sh
infergen edit --rules rules.go --editor "cursor --goto {file}:{line}:{column}"
INFERGEN_EDITOR="zed {file}:{line}" infergen edit --rules rules.go
```

The config file cannot set it. A config file is committed with the ruleset, and
a command read from it would run on the machine of whoever clicks Edit in a
cloned repository. `--open` and `--assets` are command line only for the same
reason.

When the command cannot start, the server answers with the error and the page
shows it in a toast that names `--editor`. It does not fall back to another
mechanism.

### D8. Design language from T3 Code

The tokens, type scale, control sizes, and radii come from T3 Code's
`apps/web/src/index.css` and `components/ui/button.tsx` at commit `23e5b9aa`
(MIT). The page follows the system colour scheme, with a near-white canvas in
light mode and a true black one in dark mode. Icons are Lucide (ISC), the set
T3 Code uses, bundled from the `lucide` package so the build keeps listing the
licence. [DESIGN.md](../../DESIGN.md) records the language and replaces the
"Styles" rules in `internal/edit/web/README.md`.

## Protocol additions

Both sides implement these. The Go names mirror the JSON names as the existing
types do.

```ts
paths.layout = '/api/layout'   // GET and PUT
paths.open   = '/api/open'     // POST

/** Saved node positions. Keys are `rule:<id>` or `fact:<name>`; values are top-left corners in canvas units. */
type Layout = { version: 1; nodes: Record<string, { x: number; y: number }> };

/** Body of POST /api/open: exactly one of the two. */
type OpenRequest = { rule: string } | { fact: string };

/** Reply to POST /api/open: where the editor was pointed. */
type OpenReply = { file: string; line: number };
```

- `GET /api/layout` answers `Layout`. With no file it answers
  `{"version":1,"nodes":{}}`.
- `PUT /api/layout` takes a `Layout`, writes `infergo.layout.json` through a
  temporary file and a rename, and answers `{}`. A bad body is a 400.
- `POST /api/open` answers `OpenReply`. An unknown rule or fact is a `Refusal`
  with reason `not_found`. A command that cannot start is a 500 with an
  `ErrorReply` whose text names the command and `--editor`. A fact opens at its
  field in `Inputs` or `Outputs`, or at its first producer.

All three need the session token, and the two that change state pass the
cross-origin check like the other writes.

## Workstreams

Parallel writers get their own branch and worktree, and I merge them into
`feat/gui-editor`. Nobody commits `editor.js` or `editor.css` on a branch. I
rebuild the bundle after each merge.

| | Branch | Owns | Does |
| --- | --- | --- | --- |
| 0 | `gui/overhaul-plan` | This file, `DESIGN.md`, `src/ui/`, `src/icons.ts`, and the protocol additions in `protocol.ts`, `api.ts`, `mock.ts` | The contract the other streams build on: tokens, shared control classes, icons, and the client side of the new endpoints. |
| A | `gui/overhaul-server` | `internal/edit/protocol`, `internal/edit/server`, new `internal/edit/layout`, `cmd/infergen`, `internal/edit/web/fixtures/layout.json` | The layout endpoints, the open endpoint, `--editor`, and their tests. |
| B | `gui/overhaul-canvas` | `src/graph/`, `src/drag.ts`, `src/derive.ts`, `src/store.ts`, `src/mock.ts`, and their tests | The bipartite graph, HTML nodes, wires, left-to-right layout, moving, ports, the toolbar, Organize, and saving positions. |
| C | `gui/overhaul-shell` | `editor.html`, `src/main.ts`, `src/shell.css`, `src/sheet/` (becomes the inspector), `src/history/`, `src/widgets/`, `build.mjs`, `package.json`, `internal/edit/web/README.md`; deletes `src/code/`, `src/list/`, `src/facts/` | The top bar, inspector, toasts, popovers, tooltips, the keys dialog, and removing the old regions and CodeMirror. |
| D | `gui/overhaul-tests` | `tests/ui/editor-*.cjs`, `docs/editor.md` | The Playwright suite for the new page and the user guide. Starts after B and C merge. |
| E | `gui/overhaul-cleanup` | `replace_source` in Go and TypeScript, unused store fields | Removes what the overhaul made dead. Starts after B and C merge. |

Stream C does not edit `store.ts`, and stream B does not edit `main.ts`,
`editor.html`, or the widgets. Stream C calls the store actions that stream 0
and this file define (`store.openInEditor`, `store.select`, `store.apply`).

## Verification

- `npm run check:editor`, `go test ./...`, and `npm run test:ui` pass.
- The editor runs on a scratch copy of `ruleset/bonus`, and screenshots cover
  light and dark mode, a rule dragged from the toolbar, moved nodes, a reload
  that keeps them, Organize, and the Edit button.
- A reviewer scores the result against the nine requirements. Work continues
  until the overall score is at least 8 of 10. Each round's score is recorded
  below.

## Review rounds

| Round | Overall | Notes |
| --- | --- | --- |
| 1 | 7/10 | Per requirement: 6, 8, 8, 8, 8, 9, 8, 8, 9. All gestures worked. The bonus ruleset could not be seen whole and read at once: Organize drew it 6,022 units wide, Fit landed at zoom 0.21 where names become bars, long wires crossed nodes, a reload could open on an empty region, and adding a result to a stub rule broke the build. |
| 2 | 6.5/10 | Per requirement: 6, 7, 8, 7, 8, 9, 8, 8, 10. Between the rounds Organize was made compact (3,133 units wide, Fit 0.42) and rule names stayed readable when zoomed out. A different reviewer found the opening view was that zoomed-out tier, where facts have no names and ports are hidden, so nothing could be wired before zooming in. Text was 7 to 8 px at the low end of the detail tier, long wires still cut across the graph, Organize threw away the zoom, and a toolbar drop jumped the view to Actual size. |
| 3 | 7.5/10 | Per requirement: 7, 9, 8, 8, 7, 9, 9, 7, 10. Between the rounds the page was made to open at Actual size, wiring and names on demand came to the zoomed-out tier, forms and Organize stopped moving the view, and long wires came to rest as two ends. The reviewer found creating, wiring, Edit, and positions good. Left: facts are unnamed at Fit until hovered, long and backward wires still add noise, the toast sometimes lost its Undo button, adding a result to a rule with a written body broke the build without saying so, and focus was lost after Esc in the delete question. |
| 4 | 7.5/10 | Per requirement: 7, 9, 8, 9, 8, 9, 8, 8, 10. Between the rounds facts gained names at rest where they fit when zoomed out, long and crossing wires came to rest as two ends, rule names moved to the sans font, the toast and focus defects were fixed, and result edits kept written rules compiling. The reviewer found the detail tier polished in both schemes. Left: the zoomed-out tier still reads poorly (labels jammed in a corner, names detached from their pills, a jump in look one wheel notch below Actual size), wire ends at rest look like broken lines, the minimap can cover a new or selected node, a toolbar drop can land on another node, and the two documents are long. |
| 5 | 8/10 | Per requirement: 9, 9, 9, 8, 8, 9, 9, 8, 9. Documents 8, code quality 7. Between the rounds the zoomed-out view became one look that loses detail gradually: nodes keep their cards and pills, names hold a readable size inside them, names with too little room are shortened, and no two nodes overlap. Resting wire ends became straight stubs with a dot, the minimap yields to the selected node, drops onto a node land beside it, Undo gives the selection back, and a change that leaves something to finish says so in a toast that stays. The design language and the guide were cut to about three fifths of their length. The reviewer would choose to use the page. Left, all minor: a selected rule at Fit laid its facts' names over other nodes, an undone change kept its warning, the canvas keys stopped after a popover closed, a failed Organize still said "Organized", and the keys dialog missed three keys. All five were fixed after the round. Not changed: the unused live-values stub from the first prototype, and the length of `graph/index.ts`. |
