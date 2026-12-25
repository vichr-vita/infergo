# Editor page

The browser half of `infergen edit`. The plan is
[docs/proposals/gui-overhaul.md](../../../docs/proposals/gui-overhaul.md), and
the visual language is [DESIGN.md](../../../DESIGN.md). This file is for the
people building the page: how to run it without the server, how it is put
together, and the rules every part follows.

## Run it

From the repository root, after `npm ci`:

| Command | What it does |
| --- | --- |
| `npm run dev:editor` | Builds `internal/edit/web/dev/` (gitignored): `index.html`, an unminified `editor.js` with an inline source map, and `editor.css`, all on the mock Api |
| `npm run dev:editor -- --watch` | The same, rebuilt whenever `src/` or `editor.html` changes |
| `npm run test:editor` | Unit tests: every `src/**/*.test.ts`, bundled for Node and run with `node --test` |
| `npm run check:editor` | Type check (including the fixtures), bundle staleness, unit tests |
| `npm run build:editor` | Rebuilds the shipped `editor.js` and `editor.css` |

Open `internal/edit/web/dev/index.html` straight from disk (`file://`) or from
any static server. Playwright can drive it the same way. The page exposes
`window.infergoStore` (the store) and `window.infergoMock` (the mock Api), so a
console or a test can call actions directly:

```js
infergoStore.select({ fact: 'active', rule: undefined, edge: undefined });
infergoStore.apply({ op: 'add_input', fact: 'loyaltyMonths', type: 'uint64' });
infergoStore.notify({ kind: 'info', message: 'Organized', action: { label: 'Undo', run: () => {} } });
infergoMock.simulateConnection('lost');
```

Query parameters pick the mock's starting point. `?check=fixture` sends
`fixtures/check.json` first, which has one diagnostic of every kind. Its
diagnostics name facts that are not in the model, so use it to look at drawing,
not logic. `?history=fixture` starts from `fixtures/history.json`. Those
entries cannot be undone because the mock has no bytes for them.

The mock (`src/mock.ts`) applies every operation in the protocol to its own
copy of the bonus model, keeps a real undo journal, computes believable
diagnostics, and refuses what the server refuses. It is never in the shipped
bundle: `build.mjs` fails if it is.

## Files

```text
editor.html          the page skeleton, hand-written
editor.js, .css      built and checked in; only the build lead commits rebuilds
build.mjs            the build, see the table above
src/protocol.ts      wire types shared with the Go server
src/boot.ts          shipped entry: start(serverApi())
src/dev.ts           dev entry: start(mockApi())
src/main.ts          the shell: top bar, popovers, toast, keys dialog, global keys
src/region.ts        the Region and Shell types
src/theme.ts         Corpo and Space mode, and the switch between them in the top bar
src/eclipse/         what the switch plays (timeline.ts: every keyframe, pure; switch.ts: the drawing in the button; pagelight.ts: the light on the page)
src/effects.ts       the Space mode effects Settings can turn down, kept in localStorage
src/settings.ts      the Settings popover in the top bar
src/store.ts         State, actions, selectors
src/derive.ts        pure graph logic: Graph, Wire, Verdict, cycle paths
src/api.ts           Api interface, Result type, the server implementation
src/mock.ts          the mock Api
src/dom.ts           h, reconcile, holdsFocus, setText
src/icons.ts         icon(name): the Lucide icons the page uses
src/ui/              tokens.css and controls.css: the design system
src/shell.css        base styles and the shell's layout
src/graph/           region: the canvas (physics.ts: its springs; motion.ts: their frame loop and effects; starfield.ts: the Space sky; dust.ts: the dust under the nodes; float.ts: the float of the nodes; flashlight.ts: the light the pointer casts on a wire; wave.ts: the wave of light through the wires)
src/inspector/       region: the selected rule, fact, or edge
src/history/         region: the undo journal, inside the History popover
src/widgets/         shared parts: tooltip, toast, popover, context menu, combobox, inline forms
```

## The page

The top bar (`#topbar`) sits over a workspace that holds the canvas
(`#graph-root`) and the inspector (`#inspector`). Nothing else is permanent.

- The canvas fills the window below the top bar and shrinks when the
  inspector is docked at the right. While the inspector is a sheet,
  `main.ts` sets `--canvas-cover-bottom` (and `--canvas-cover-right` for a
  panel beside the canvas) on `#app`, and the canvas reveals a selected node,
  a focused node, and a Find match in the part left free. The toolbar, the
  zoom group, and the minimap sit in `.graph-chrome`, a box over that part.
  As it gets shorter, its container queries move the toolbar to the top, then
  hide the zoom group, then the toolbar, so no control is half covered.
- The inspector is 280 px wide and shows while a rule, fact, or edge is
  selected. Under 720 px it is a sheet at the bottom, at most half the height,
  over the canvas.
- The top bar holds the package and file names, then Find, the connection
  indicator, the problems badge, the evaluator mark, Undo, Redo, History, the
  Corpo / Space switch, and the keys dialog. Under 720 px the file names hide.
  Under 480 px the evaluator hides, and an open Find field takes the title's
  place.
- Problems and History open popovers under their buttons. The keys dialog is
  a modal `<dialog>`.
- The toast at the bottom centre shows `state.notice`.
- The minimap (`src/graph/minimap.ts`) sits at the canvas's bottom right
  while part of the graph is out of view and the canvas is at least 720 px
  wide. It is `aria-hidden` and takes no focus. A press or drag in it pans.
- The zoom tiers are `zoomTiers` in `src/graph/view.ts`: detail from 0.92,
  where a 12 px rule name is 11 px on screen, overview from 0.35, and shapes
  below. In the overview the canvas puts `.overview` on `.graph-viewport` and
  sets `--zoom` there (only when the zoom changes). Nodes keep their detail
  anatomy and their text stops shrinking: rule names hold 11 px and fact names
  10 px on screen, and a node grows just enough to hold its name. Parts drop
  out by size (`partsAt` in `src/graph/overview.ts`): `.no-icons` on the
  viewport hides the type icons and role marks (a named pill with a role mark
  makes room for it only while they show), `.no-tiles` the rule's icon tile, and
  `.no-controls`, below 0.8, hides Edit and turns the finding count into a dot.
- `declutter` in `src/graph/overview.ts` decides each node's look in the
  overview. It is a pure function of the node rectangles, the name widths, and
  the zoom. Inputs and requested outputs first reserve room for a short name.
  Each rule then takes one line or two (`.two-lines`), growing up, down, or
  both ways to a place that overlaps nothing, with tighter padding and, last
  of all, a shortened name when nothing else fits. Facts follow in order of
  priority (inputs, requested outputs, facts away from their producer, docked
  results). A fact is named at rest (`.rest`) when its grown pill stays clear
  of every other node and inside the room its wires leave. When the whole name
  has no room it is shortened with an ellipsis (`.shortened`, at least six
  characters), and otherwise the pill keeps its detail size and shows only an
  ellipsis. The looks do not depend on the pan, so panning never changes them.
  `.grow-right` marks a pill that grows from its in port, and `.dock-under`
  and `.dock-over` a result stacked on its rule. The canvas decides the looks
  again 150 ms after the view, the nodes, or the model last changed, never
  during a gesture, and draws them through per-node custom properties.
- A fact hovered, focused, selected, pulled, or found has `.named` and shows
  its whole name above its neighbours. A hovered, focused, or selected rule
  has `.showing` and names those of its facts whose whole names touch no other
  node (`#roomForName`). The canvas toggles those classes on the nodes that change
  (`#drawNames`), never restyling every node on a pointer move. Leaving every
  node keeps the names for `hoverLinger` (250 ms), so they do not flicker
  between a rule and its facts.
- Below 0.35 the viewport has `.far`, and nodes become small outlines of
  themselves: text and icons hide, and a border kept at 1 px on screen shows
  the kind (`--muted-foreground` for a rule, `--edge` for a fact, `--primary`
  for a requested output). `--zoom` is set in this tier too. The overview and shapes rules are
  scoped to `.graph-nodes`, so the forms and the drag ghost in the overlay
  look the same at any zoom.
- Naming forms, the delete question, and the toolbar drag ghost live in the
  unscaled `.graph-overlay` and never move the view. `Forms` (in
  `src/graph/forms.ts`) asks a `Place` function for each form's top-left on
  every view change; `clampBox` and `besideBox` in `view.ts` keep it inside the
  part of the canvas the inspector leaves free. A new node's form opens where
  it was dropped, a rename over its node, and the delete question right of its
  node, else left.
- Organize keeps the zoom: `placeKeeper` picks the selected node, else the one
  nearest the middle of the view, and `keepPlace` pans so it stays put on
  screen while the nodes move. Its Undo glides back to the view from before.
- Organize stacks each rule's results under it. Its gaps are `spacing` in
  `src/graph/layout.ts`: results indented 16 canvas units and 6 apart, 40 from
  a fact to its reader, 16 between stacked units, and 12 of clearance between
  packed ones. Its ranks are dagre's longest-path, except that a unit nothing
  reads and holding no requested output comes one step after what it reads
  (`sinksAfterReads`), and units that produce requested outputs end the flow
  together in the last column. An input moves right until it sits right before
  its first reader. Outside Organize, a result that arrives from the inspector
  or the code editor goes under its rule, below its other results, and one
  pulled out of a rule's port goes where it was dropped, or to the nearest free
  spot above or below when that is on a node.
- Moving a rule, by dragging or with Alt and an arrow key, moves the results
  docked under or over it that only it produces (`dockedResults` in
  `src/graph/layout.ts`). Dragging a result moves only that result. The move
  saves every position once, when it ends.
- Wire routes are computed in `src/graph/layout.ts`. Every route is a
  `Curve`, one run of cubic Béziers joined without a kink, so its path is an
  `M` and then only `C` commands. A wire into a docked result runs down a
  trunk 6 units inside the rule's left edge and makes a 12-unit quarter turn
  into the port (`elbow`, `dockedCurve`); a result that cannot dock gets the
  same start and turns onto a lane between the nodes (`branchCurve`). A
  forward wire whose curve would cross a node bends to a level lane 16 units
  clear of it, but only if the route stays 12 units from every other node,
  trunk, and file frame's label and collapse button (which lie under the
  wires and take clicks) and is at most 1.35 times as long (`avoidSpacing`). A backward wire
  sweeps back in one curve when that keeps 6 units off every node; otherwise
  it turns round in half turns through the gap between the two nodes or 16
  units above or below both (`detourSpacing`), each turn reaching at most 48
  units out however tall (`turnReach`); a route around nodes in its way may be
  up to 1.6 times as long (`detourStretch`). Every wire is drawn whole at
  every zoom and during every gesture. A wire that still runs under a node it does not join has
  `.crosses`; it, and a wire that is lit, selected, pointed at, in error, or on
  a cycle, is copied into `svg.graph-wires-top`, above the nodes.
- The last pan and zoom are kept in `localStorage` under
  `infergo.view:<package>:<files>`, read inside `try`, and used on load only
  while they still show a node; otherwise the canvas opens on its first view
  (`firstView` in `src/graph/view.ts`): Fit when Fit is in the detail tier,
  else Actual size at the graph's left end, centred on the graph's height when
  that fits, else on the band of that left part that holds the most nodes.
- Corpo and Space mode are `src/theme.ts`. `main.ts` calls `installTheme()`
  before anything mounts, so `document.documentElement.dataset.theme` is
  always `light` or `space` by the time a region reads it. A first visit
  follows `prefers-color-scheme`, and keeps following it, until the switch
  picks a mode; the pick is kept in `localStorage` under `infergo.theme`, read
  inside `try`. People see `light` as "Corpo mode"; the value, the storage,
  and the events keep `light`. Every change dispatches `infergo:theme`.
- A press on the switch plays the eclipse (`src/eclipse/`; DESIGN.md, "The
  eclipse", describes it). `theme.ts` runs one clock, `flight`, in one frame
  loop. `eclipseAt(to, ms)` in `timeline.ts` is a pure function that gives
  everything's look at that moment, and `switch.ts` and `pagelight.ts` draw
  it. A press in mid-flight only changes the target, and `advance` turns the
  clock round. `eclipseTimeScale` sets the pace of the whole.
- The pick, `aria-pressed`, and the tooltip change at the press.
  `data-theme` changes later, when the page's light starts to: about 0.5 s
  into the way to Space mode and 2.5 s into the way back. A test that needs
  the new mode waits for `data-theme`, or uses reduced motion, where all of it
  is instant.
- While the light changes, a picture of the page in its old mode lies over the
  live page, masked by the light. It comes from the View Transitions API, with
  only the old page captured: a browser does not hit-test what it captures, so
  the live page must have no `view-transition-name`. `theme.ts` tells the picture on
  every frame to follow the light, to clear, or to cover the page, so that the
  live page is never seen in a mode that was turned away from. A browser may
  send all clicks to the root element while it takes the picture, so `theme.ts` hands
  one on the switch over afterwards. The picture has a hole at
  the switch, which draws its own light: `shownLight` in `theme.ts` says how
  light the page is there, from the picture's share and the mode the live page is
  in at that moment, so take the switch's light from it and never from the
  timeline. The shade is at `z-index` 40 and the
  switch at 41, below everything that opens over the page. `skyHeld()` keeps the sky,
  the dust, the float, and the wave still meanwhile, and `leavingSpace()` calls
  the floating cards to their anchors; `infergo:eclipse` says that one of them
  changed.
- What Space mode moves at rest can be turned down in Settings, the gear in
  the top bar (`src/settings.ts`, a popover like History). The choices are
  `src/effects.ts`: one typed record, `Effects`, with the choices of each
  effect in `effectChoices` and the defaults, the full show, in
  `defaultEffects`. Each effect module reads `effects()` when it decides what
  to draw and listens for `infergo:effects` to change course at once: `Float`
  (off, stepped, or smooth), `Wave` (on or off, the interval between waves, its
  speed, and how often its lights move), `Dust` (on or off), the sky's twinkle
  (`Starfield`), and the flashlight (`#aimFlashlight`). The choices are kept
  in `localStorage` under `infergo.effects`, only those that differ from the
  defaults, read and written inside `try`; every value read back is checked
  against `effectChoices` and falls back to its default (`parseEffects`).
  Corpo mode and reduced motion still win over every choice.
- In Space mode the canvas shows a sky (`src/graph/starfield.ts`): a
  `canvas.graph-sky` under `.graph-scene` that takes no pointer events. Its
  stars come from a fixed seed in three depths, each a tile repeated across
  the view that follows a share of the pan (`layers`, `placeLayer`). It draws
  once in the frame after the canvas calls `view` with a new view (a pan, a
  zoom, a resize), when the mode changes to Space, and when the device pixel
  ratio changes. It also draws by itself: `ambient.rate` times a second a
  few of the stars that twinkle take a new brightness, and a shooting star
  crosses now and then. Such a beat draws only the boxes that changed
  (`#draw` clips to them), because a whole-window redraw is what costs.
  That idle loop is a timer, not a frame loop, and `#breathe` stops it
  while the tab is hidden, the window is unfocused, the user prefers reduced
  motion, or the mode is Corpo; a beat is skipped while the canvas says it
  is busy (the predicate passed to the constructor: motion running or a
  drag in progress). In Corpo mode the sky is hidden and `view` only records
  the view. The brightest
  stars get a halo, a sprite drawn once per colour and stamped under each.
  Space-only canvas styles live in `src/graph/space.css`: it drops the dot
  grid, gives the sky element two faint clouds as its CSS background, and
  adds the glow of a selected or held node. Right over the sky sits
  `div.graph-veil`, an unseen sheet that covers the window. Do not remove it:
  a canvas is a compositor layer, and without one full-window paint above it
  Chromium splits the nodes and wires into a dozen layers that change with
  every frame of motion (the comment in `space.css` has the measurement).
  In Space mode every node is a compositor layer too (`will-change:
  transform`), because a drag there moves some twenty nodes in a frame.
- Under the nodes in Space mode lies their dust (`src/graph/dust.ts`),
  `div.graph-dust` between the sky and the veil. Each node's haze is a small
  canvas in `.dust-hazes`, painted once from a seed of the node's key
  (`cloudOf`) and moved and faded as a compositor layer of its own; the motes
  of every node share `canvas.dust-motes` over the view. The canvas calls
  `Dust.view` on every change of the view and `Dust.changed` whenever a node
  is placed, redrawn, hovered, or focused; the dust follows in a microtask, so
  it is never a frame behind its node. The motes move only on the sky's beat:
  `Starfield` takes an `onBeat` callback, which the canvas points at
  `Dust.beat`, so they stand still whenever the sky does and cost no frame of
  their own.
- In Space mode every node floats a few units around its anchor
  (`src/graph/float.ts`; see the note at its top). The float is a function of
  each node's seed and the time, played to the node as a Web Animation of the
  CSS `translate` property, which only the compositor runs.
  That is why the overview tier's shifts of a node go into the transform that
  places it, as `--shift-x` and `--shift-y` (graph.css, `#place`). The canvas
  calls `Float.sync` with every node, the body it floats with, and the nodes
  held still (selected, pressed or dragged, renamed, or at an end of a wire in
  hand) after drawing the nodes and at the start and end of a gesture. Wires
  and motes are not animated: `Starfield`'s `onPulse`, on every beat busy or
  not, makes `Float` hand the canvas `floated`, which moves the dust and
  bends every wire to `Float.offset` (`#bent`, beside the springs' offset)
  through the same `bentPath` as the springs, so a floating wire keeps its
  route's smooth curve and only its joints move.
  `#drawPositions` and `#drawDrifted` call `Float.pause` while nodes move, which
  holds the loops until a beat finds the canvas at rest (`busy`). Positions and
  the springs' `offsets` never include the float. Stepped (Settings) runs no
  loop: on each beat that bends the wires, `Float` sets every node's
  `translate` to where it floats then, and `Float.offset` gives the wires
  exactly that.
- In Space mode a fine pointer over the canvas lights the nearest wire
  (`src/graph/flashlight.ts`, `#lightNearestWire` in `index.ts`). Once a
  frame it flattens each drawn wire path (`polylineOf`, kept while the path is
  the same), finds the nearest within 72 screen pixels (`nearestWire`), and
  strokes a copy of it, `g.wire-flashlight` in the wire layer under the
  nodes, with radial gradients centred on the pointer. It never changes the
  state and takes no pointer events; it goes out while the canvas is busy, a
  fact is held, the view pans, or the pointer leaves.
- In Space mode a wave of light runs through the wires from the sources to the
  last nodes, a new one every `waveInterval` seconds whether or not the last
  has finished, so waves can overlap (`src/graph/wave.ts`; see the note at its top).
  `Starfield`'s `onPulse` also drives `Wave.beat`, so the wave runs only while
  the sky is alive, and holds with its lights out while the canvas is busy.
  As a wave starts, `waveSchedule`, a pure function, times every wire in
  `#routes` (which names the trunk a wire into a docked result runs down,
  `trunk`) from the
  nodes it joins and its length, at the speed Settings asks for. Each frame,
  `waveRate` times a second (Settings), it draws the
  lit stretch of each wire in flight, along its path as drawn now
  (`#waveWire`, which also says how faint a faded wire's light is), on
  `canvas.wire-wave`: a canvas the size of the viewport, placed in the scene
  between the wires and the nodes under a transform that undoes the scene's
  (`Wave.view`, called beside the sky's and the dust's).
- The canvas has springs (`src/graph/physics.ts`, driven by `Motion` in
  `src/graph/motion.ts`; see the note at its top). A node's saved position is its anchor. The
  `Simulation` holds one offset and one velocity per body, a body being a fact
  or a rule with the results docked under it, and the canvas draws every node
  at anchor plus offset (`#shown`). Positions that are
  saved, navigated, fitted, or shown in the minimap are always anchors. A
  dragged node is pinned to the pointer; while it is held every wire pulls,
  so the whole chain wired to it follows part of the way, each body less
  than the one before. Bodies in its way step up or down where they have
  room and push nothing on, no wire pulls one body onto another, and a
  forward wire never folds. Let go, the wires pull no more and every body
  swings home on its own spring. A node that was let go stays put until the
  graph rests. A node let go on top of another takes the nearest free spot
  in its own column, however far, and slides there (`#clearDrop`,
  `nearestFree`); the bodies it passes step aside for it where they have
  room, and the view follows if the spot is out of sight.
  Organize, Undo, and the first draw set the anchors and glide the offsets to
  zero, all in step. In Space mode a new wire and a placed node give one kick
  each (`Motion.snap`, `Motion.land`), with a spark along the wire and a ripple under the
  node; a kicked body swings alone. In Corpo mode the simulation is `calm`:
  no wire pulls, nothing steps aside, there are no kicks, sparks, or ripples,
  and the first draw is in place. Only a glide moves there, on a stiffer
  spring: Organize, its Undo, and a node sliding off the one it was set down
  on, which happens in both modes so that the mode never decides what is
  saved.
- A wire is routed between its nodes' anchors (`#drawWires`, kept in
  `#routes`) and drawn bent to where they are now (`#bend`, `bentPath` in
  `layout.ts`, which moves the points of the route's `curve`, each joint with
  the controls beside it, and never reads a path string). A frame of motion only bends; it never routes. A drag
  routes only the dragged node's own wires, around nothing but their own two
  nodes and with no corner (`heldRoute`), and every wire is routed again
  when it is let go
  (`#drawPositions`). During a glide every wire is one plain curve
  (`looseRoute`), and takes its route when the glide ends (`#tick` in `motion.ts`). Routing a
  moving wire around the boxes as drawn makes it flip between a curve and a
  detour as a node sways, so do not route from `#shown` positions.
- Offsets are drawn in steps of one screen pixel (`#drift`), and a frame
  redraws only the nodes that took a step and the wires at their ports. Do not place
  every displaced node on every frame: that cost 30 ms of style a move.
- The canvas requests frames only while the simulation is awake (`#wake`,
  `#tick` in `motion.ts`). It sleeps when every offset and speed is under the thresholds in
  `springs` (`physics.ts`), also while a node is held still, and at the
  latest four seconds after it was last disturbed, and with nothing held it
  then sets the offsets to exactly zero. Under `prefers-reduced-motion: reduce` it never wakes: drags
  move one node, Organize jumps, and no effect is added. Physics has no DOM
  access, so it is unit tested in Node (`physics.test.ts`).

## Regions

Three regions, one directory each. Each exports `mount` from `index.ts`:

```ts
// src/region.ts
export type Region = (root: HTMLElement, store: Store, shell: Shell) => void;
export interface Shell {
  announce(text: string): void; // polite live region
}
```

| Region | Directory | Root element |
| --- | --- | --- |
| Canvas | `src/graph/` | `#graph-root` |
| Inspector | `src/inspector/` | `#inspector` |
| History | `src/history/` | `#history-popover` |

`main.ts` shows the app, then calls each `mount` once, so the canvas measures
a real box. A region renders only inside its root, subscribes with
`store.watch`, turns input into store actions, and never touches another
region's DOM or the Api. The inspector hides its own root and sets
`data-kind` on it.

The shell owns everything outside the roots: the top bar, both popovers,
tooltips, the toast, the live region, the keys dialog, and the global keys.
It announces receipts, refusals, a new hold, and changes in the error count.

**Global keys** live in `main.ts` and run in the bubbling phase on
`document`. They skip any event whose default was prevented, so a region that
handles a key calls `event.preventDefault()` and wins.

| Key | Handled by |
| --- | --- |
| `Ctrl+Z`, `Ctrl+Shift+Z`, `Ctrl+Y` | Shell: undo and redo, except in text fields, which keep their own text undo |
| `Ctrl+F`, `/` | Shell: opens Find |
| `Enter`, `Shift+Enter`, `Esc` in Find | Shell: next match, previous match, close on the current match |
| `Esc` | Shell: puts a held fact down. The canvas: puts a held fact down and focuses it. The inspector: closes itself. Popovers, pickers, and forms: close |
| `?` | Shell: the keys dialog |
| `F2`, `A` | Inspector, when focus is in it: rename, add a read |
| `N`, `I`, `W`, arrows, `Enter`, `Delete`, `+`, `-`, `0` | Canvas. While nothing has focus (focus on `<body>`, no dialog or popover open), the shell focuses `#graph-root` and hands it `N`, `I`, `+`, `-`, `0`, and the arrows |

### Selection

`state.selection` is `{ rule?, fact?, edge? }` with at most one of the three
set. Always pass every field, so a stale one is cleared:

```ts
store.select({ rule: 'FinalBonus', fact: undefined, edge: undefined });
```

The inspector shows the edge, else the fact, else the rule, and hides when
none of them exists in the current graph.

### Events between regions

Bubbling `CustomEvent`s on `document`:

| Event | Detail | Sent by | Handled by |
| --- | --- | --- | --- |
| `infergo:add-read` | `{ rule }` | canvas (`A`) | inspector: selects the rule and opens Add read |
| `infergo:drop` | `ZoneDrop` | pointer wiring (`drag.ts`) | the zone's region |
| `infergo:find-step` | `{ delta: 1 \| -1 }` | shell (`Enter`, `Shift+Enter` in Find) | canvas: marks and reveals the next or previous match |
| `infergo:find-count` | `{ count }` | canvas | shell: the text of `#find-count` |
| `infergo:find-close` | none, cancelable | shell (`Esc` in Find) | canvas: focuses the current match and cancels the event, else the shell focuses the Find button |
| `infergo:theme` | `{ theme: 'light' \| 'space' }` | `theme.ts`, on every change of mode | the sky, which redraws in Space mode; the switch, which redraws itself when no press caused the change |
| `infergo:eclipse` | none; read `skyHeld()` and `leavingSpace()` | `theme.ts`, when either may have changed during an eclipse | the sky, which stands still or goes on; the canvas, which calls the floating cards to their anchors |
| `infergo:effects` | none; read `effects()` | `effects.ts`, on every change in Settings | the float, the wave, the dust, the sky, and the flashlight, which follow at once; the Settings popover, which redraws its controls |

## Widgets

`src/widgets/` is shared by the shell and the regions. It owns no root.

| File | Gives |
| --- | --- |
| `tooltip.ts` | `installTooltips()`, called once by `main.ts` |
| `toast.ts` | `mountToast(host, store)`, called once by `main.ts` |
| `popover.ts` | `popover(button, element, options)`: an anchored popover |
| `menu.ts` | `provideMenu(root, provide)`, the context menu a region gives its root, and `closeMenu()`; `placeMenu`, `tidy`, and `step` are pure and unit tested |
| `combobox.ts` | the ARIA combobox picker: the field keeps focus, arrows move `aria-activedescendant`, disabled options stay listed with their reason |
| `inline.ts` | `inlineName` (rename in place) and `inlineConfirm`, the one delete question the inspector and the canvas share (focus starts on Keep) |
| `actions.ts` | `applyAndSettle`, `stepAndSettle`, `previewWhileAimed`, `fixButton`, `copyText`, `plainKey`, `typingTarget` |
| `names.ts`, `pickers.ts` | pure checks for names and types, and the Add read options with reasons; unit tested |

**Tooltips.** Give any element, HTML or SVG, `data-tip="Text"` and optionally
`data-tip-kbd="Ctrl Z"` (keys split on spaces), and `data-tip-side="above"`
to open it above the element when there is room. Its tooltip shows after a
400 ms rest under a mouse or pen, and at once on keyboard focus. It hides on
leave, press, Esc, scroll, wheel, and blur. It never shows while a fact is
held in any way (`carrying()` in `drag.ts`), and after a press it shows
nothing until the released pointer enters another element. It stays inside
the viewport, never takes focus or pointer events, and is `aria-hidden`, so
the control needs its own `aria-label`. Changing `data-tip` while it shows
updates it.

**Context menus.** A region calls `provideMenu(root, provide)` once in mount.
A right-click, a 500 ms touch hold that moves less than 4 px, the ContextMenu
key, or Shift+F10 inside `root` calls `provide` with the target, and it
returns a `Menu` (its rows as `MenuItem`s) or undefined to keep the browser's
menu. The provider focuses its target before it answers, and the canvas
selects it too except for a long press (`via: 'touch'`), whose rows select
when they run. A `Menu`'s `mark` carries `.menu-opener` while the menu is
open, and `closed` runs when it closes, for a region that marks its target
itself (the canvas draws a long-pressed wire as selected). `side` puts a
keyboard menu below or beside its `anchor`, measured inside `room` (the canvas
the inspector leaves free); a touch menu opens above or beside the anchor and
the finger together. A
Shift+right-click and any text field keep the browser's menu, and a menu with
no rows suppresses it and opens nothing. The menu is one `#menu` element on
`<body>`, placed by `placeMenu` inside the viewport. A row that cannot run
shows its reason under its label; the row is named by its label alone
(`aria-labelledby`) and described by the reason (`aria-describedby`). It takes focus and every
key while open, and returns focus to the opener when a row is chosen (before
the row runs), on Esc and Tab, and on a wheel, resize, or blur. A press
outside closes it and leaves focus where the press put it. `main.ts` closes
it when the model's revision changes or a fact is picked up.
Never use `title`.

**Toast.** One at a time, bottom centre of the canvas. A receipt shows its
label with Undo (the newest applied entry) or Redo (just undone), and redraws
when the history changes, which may arrive after the receipt. A receipt with a
`note` has the warning look (`.toast-warning`), shows the note as a second
line (`.toast-note`), adds Edit, which opens the rule the receipt changed, and
a dismiss button, and stays until dismissed or the next notice. A label too long for the toast ends
in an ellipsis and is whole in its tooltip. A refusal has the warning
look, an error the error look, and an info notice shows its message and its
optional action. After Edit, an `opened` notice shows only `file:line` with
the `square-arrow-out-up-right` icon and leaves after 2 s; pressing Edit again
restarts its timer without a new entrance. A toast leaves after 6 s, on the
next notice, or when its button is used. The timer waits while the pointer rests on it or keyboard focus is in
it. It never takes focus and is not a live region.

**Popover.** `popover(button, element)` toggles a hidden `.popover` element
under the button, right-aligned and kept inside the viewport. A press
outside, Esc, or Tab out closes it. Esc and the button return focus to the
button. The button's `aria-expanded` follows. One popover is open at a time.

## DOM hooks

Browser tests rely on these. Keep them stable.

| Hook | What it is |
| --- | --- |
| `#app`, `#topbar`, `#package` | the app, the top bar, the package name |
| `[data-action="find"]`, `#find` | the Find button and its field |
| `#find-count` | the Find count: `3/7` for the third of seven matches, `0` for none, empty with no query |
| `[data-node][data-find-current]` | the current Find match on the canvas |
| `#undo`, `#redo` | Undo and Redo |
| `[data-action="problems"]` | the problems button; `data-errors` and `data-warnings` carry the counts |
| `#problems-popover`, `#history-popover` | the popovers |
| `[data-action="history"]`, `[data-action="keys"]`, `#keys` | History, the keys button, the keys dialog |
| `[data-action="theme"]` | the Corpo / Space switch; `aria-pressed` is `true` in Space mode, from the press on |
| `.eclipse-shade` | the sheet that dims Space mode, on the page only during an eclipse |
| `[data-action="settings"]`, `#settings-popover` | the Settings button and its popover; in it, `[data-setting="<effect>"]` is each effect's `.switch` or `.segmented` group (keys as in `Effects`), and `[data-action="reset-effects"]` puts them back to their defaults |
| `:root[data-theme]` | `light` or `space`, set before the regions mount |
| `.graph-sky`, `.graph-veil` | the sky canvas and the unseen sheet over it, shown in Space mode only |
| `.graph-dust`, `.dust-hazes canvas`, `.dust-motes` | the dust under the nodes: one haze canvas per node and one canvas of motes, shown in Space mode only |
| `.wire-flashlight`, `.wire-flashlight.on` | the light on the wire nearest the pointer; `.on` while it is lit |
| `canvas.wire-wave` | the canvas the wave through the wires is drawn on, shown in Space mode only |
| `[data-node].fresh`, `.wire.fresh` | a node just placed or a wire just joined, for 700 ms |
| `.graph-scene.arriving` | the first draw in Space mode, for 700 ms |
| `.graph-wires-top > .wire-spark`, `.graph-scene > .graph-ripple` | the spark along a new wire and the ripple under a placed node; each removes itself when its animation ends, and neither is added in Corpo mode or under reduced motion |
| `#evaluator` | `data-state` is `current`, `updated`, `kept`, or `checking` |
| `#connection` | shown while the connection is lost |
| `#inspector` | `data-kind` is `rule`, `fact`, or `edge` while shown; `hidden` otherwise |
| `#inspector [data-action]` | `edit`, `rename`, `delete`, `close`, `add-read`, `add-result`, `request-output`; `edit`, `rename`, and `delete` sit in `.inspector-actions` at the top of the rule and fact views |
| `#toast` | `data-kind` is the notice kind (`receipt`, `refusal`, `error`, `info`, or `opened` after Edit); `[data-action="toast-action"]` is its button; a receipt with a note adds `.toast-note`, `[data-action="toast-edit"]`, and `[data-action="toast-dismiss"]` |
| `[data-node].named` | in the overview tier, a fact showing its whole name on demand; a rule whose facts are named has `.showing` |
| `[data-node].rest` | in the overview tier, a fact named at rest; `.shortened` when that name ends in an ellipsis (also on a rule whose name is cut short) |
| `.node-rule .node-name` | a rule's name, in `.name-part` spans so it can break at a capital; `.two-lines` on the node when it does |
| `.graph-viewport` | `.overview` or `.far` by zoom tier; `.no-icons`, `.no-tiles`, and `.no-controls` as parts drop out |
| `.graph-minimap.yield` | the minimap hidden because the selected or new node lies under it |
| `.graph-wires [data-edge]` | one wire, its key from `edgeKey`; `.crosses` when it runs under a node it does not join; `.open` while the pointer is on it. Copies in `svg.graph-wires-top` carry no `data-edge` |
| `.node-rule .node-count` | a rule's problem count, a `.badge` on the card's top-left corner, `hidden` without findings; `.badge-error` or `.badge-warning` |
| `.graph-overlay > .graph-ghost` | the toolbar drag ghost, `.placeholder-rule` or `.placeholder-fact`; `.refused` over the toolbar or off the canvas |
| `.graph-overlay > .graph-confirm` | the delete question, beside its node |
| `window.infergoCanvas` | read-only canvas snapshots: `positions()` (node positions by key), `transform()`, `truncated()`, the keys of nodes whose name is cut off below their maximum width, which is empty when sizing is right, `tier()`, the zoom tier: `detail`, `overview`, or `shapes`, `motion()`: `running` (a frame is requested), `frames` (drawn by the springs since load), and `offsets` (how far each moving node is drawn from its position; empty at rest), and `float()`: `on` (nodes float: Space mode without reduced motion, unless Settings turned the float off), `stepped` (they float on the sky's beat), `still` (the float stands still with the sky), and `offsets` (how far each floating node is drawn from where the springs put it, for its wires), and `wave()`, the keys of the wires the wave lights now (none in Corpo mode or under reduced motion). `positions()` are the saved positions even while nodes are in motion |
| `window.infergoSky` | read-only: `draws()`, how many times the sky has been drawn since the page loaded, and `alive()`, whether its idle loop is running, so a test can tell how often it draws at rest and that it stops when it should |

## Focus rule

A redraw never replaces the element that has focus. Replacing it drops the
caret, the open picker, and the keyboard user's place.

- Build a region's structure once in `mount`, and update text and attributes
  in place on each change (`setText` skips unchanged text).
- Render lists with `reconcile(parent, items, key, create, update)`. It keeps
  each keyed element, updates it in place, and never moves the focused one.
- Before rebuilding a subtree, check `holdsFocus(subtree)`. If it holds focus,
  update in place or skip that pass.
- A control that changes meaning, such as the toast's Undo becoming Redo, is
  one element whose label changes.
- When something hides the element that has focus, move focus somewhere
  sensible: the inspector moves it to the new view's heading or to
  `#graph-root`. After a delete, the canvas focuses the nearest node the
  deleted one was wired to, else the nearest node. After an undo or redo,
  `store.onRestore` names the node the change was about, and the canvas
  selects and focuses it when focus is on the page, the canvas, or the toast.

## Styles

[DESIGN.md](../../../DESIGN.md) is the specification. `src/ui/tokens.css`
defines every colour, size, radius, and shadow as a custom property, for Corpo
and for Space mode. `src/ui/controls.css` has the shared classes: `.btn` with `.btn-ghost`,
`.btn-outline`, `.btn-primary`, `.btn-danger`, `.btn-icon`,
and `.btn-sm`, plus `.field`, `.switch`, `.segmented`, `.badge`, `.kbd`, `.tooltip`,
`.popover`, `.menu-row`, and `.toast`.

`build.mjs` writes `editor.css` from `src/ui/*.css`, then `src/shell.css`,
then every other `src/<region>/**/*.css` in path order. To style a region, add
a `.css` file in its directory and scope selectors to its root or to classes
only it uses. Use the tokens and the shared classes; never write a raw
colour, radius, or font size. Get icons with `icon('undo-2')`; add a new one
to `src/icons.ts` first.

## Tests

Put unit tests next to the code as `*.test.ts`; `npm run test:editor` finds
them. They run in Node, so test pure logic and the store (with `mockApi({
latency: { request: 0, check: 0, values: 0 } })`), not the DOM. The available
`node:test` and `node:assert/strict` surface is declared in
`src/node-test.d.ts`. Extend it there if you need more.

## Committing

Commit sources only. Do not commit rebuilt `editor.js` or `editor.css`, because
every branch would conflict on them. The build lead rebuilds and commits the
bundle after merging, and `npm run check:editor` fails until then, which is
expected on a branch. `dev/` and `.test/` are gitignored.

The bundle header lists the licence of every npm package esbuild pulls in,
plus their runtime dependencies. Nothing to do by hand unless a package ships
no LICENSE file, in which case the build fails and says so.
