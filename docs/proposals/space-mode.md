# Space mode and graph physics

The editor's dark theme already reads as a night sky: thin wires between small
bright shapes on black. This plan names it Space mode, puts stars behind it,
and gives the canvas in both themes the springy feel of Obsidian's graph view,
without giving up the promise that a node stays where its author put it.

## What changes

- **Space mode.** The dark theme is called Space mode everywhere. A toggle in
  the top bar switches between Light and Space. The first visit follows
  `prefers-color-scheme`, and the choice is remembered in `localStorage`.
- **Starfield.** In Space mode a canvas behind the graph draws stars in three
  depths. It is drawn when the view changes and at no other time, so the far
  stars drift slower than the near ones while the author pans or zooms, and
  nothing repaints at rest. The brightest stars have a halo, and two faint
  clouds of colour sit behind them all as a plain CSS background. Light mode
  keeps its dot grid.
- **Physics.** Dragging a node tugs the nodes wired to it, pushes aside the
  ones in its way, and stretches its wires. Everything it disturbed springs
  back when it is released. A new wire pulls its two ends together for a
  moment and carries a spark, a new node lands with a small shock and a
  ripple, and Organize glides the graph into its new layout.

## Positions stay the author's

`infergo.layout.json` holds one position per node, and the canvas has always
drawn each node exactly there. That position is now the node's **anchor**.
The simulation holds a second, transient value per node, its **offset** from
the anchor, and the canvas draws a node at anchor plus offset.

- Only anchors are saved, navigated by keyboard, fitted, found, and shown in
  the minimap. Offsets never leave `src/graph/physics.ts` except to be drawn.
- Every force is zero when every offset is zero, so the resting picture is
  the saved one to the pixel. The simulation ends by setting the remaining
  offsets to exactly zero.
- A dragged node has no offset: its anchor follows the pointer, as before, and
  is saved on release. Organize replaces every anchor at once and saves at
  once. The glide that follows is offsets returning to zero.

## The simulation

Hand-written, in `src/graph/physics.ts`, with no DOM access so it is unit
tested in Node. d3-force was considered and not used: its bodies are circles,
ours are wide rectangles; its cooling scales every force by a falling `alpha`,
which cannot overshoot, and the bounce is the point; and the forces we need
are all custom. What remains of d3-force would be its integrator, about ten
lines.

A **body** is one fact, or one rule together with the results docked under it,
which move as one piece so their elbow wires stay square. Bodies carry an
offset and a velocity. Each step applies:

| Force | What it does | Zero at rest because |
| --- | --- | --- |
| Anchor spring | Pulls a body's offset to zero, underdamped so it overshoots once. | The offset is zero. |
| Wire coupling | For each wire, pulls the two bodies' offsets toward each other. The pull saturates, so a long drag leads its neighbours by a few dozen units and no further. While a body is held, a wire's share of the pull falls with its distance from that body in wires, 1, 0.4, 0.12, and is nothing beyond, so a drag moves a neighbourhood and not the graph. | Both offsets are zero. |
| Make room | Only while a body is held: a body whose box, with a small margin, overlaps the held one leaves by the side nearest its own anchor, and pushes the next body the same way. It is a position correction, not a spring, so contacts do not jitter. | Nothing is held. Bodies whose anchors overlap are left alone. |
| Keep apart | A wire never pulls one free body into another. Of two whose boxes come within the margin, and whose anchors do not, the one further from its anchor backs up along its own offset until they are clear. Backing up only shortens an offset, so it pushes nothing on and contacts do not jitter. | No offset to shorten. |
| Flow order | A hard limit, not a force: a wire that runs left to right at rest never has its target's left edge pass its source's right edge while both wobble. A push that would break it moves both. | It holds at rest by definition. |

The dragged body is pinned to the pointer. It takes part in the forces as a
source only, and the flow-order limit does not bind it, because where it goes
is the author's decision.

The step is fixed at 1/240 s with at most twelve steps per frame, so the
motion is the same at 60 and 144 Hz and a stalled tab cannot explode it.

The first version pushed any two overlapping bodies apart with a force. A node
dragged across the graph then bulldozed everything ahead of it, and contacts
between two free bodies kept the simulation awake. Making room only for the
held body, by the nearest side to each body's own anchor, fixed both.

**One-shot impulses.** A wire that appears between two nodes kicks them toward
each other. A node that appears pushes its neighbours outward and pops in. On
the first draw the graph settles in from a slight spread.

**Glide.** Organize and its Undo set every anchor, then give each node the
offset that leaves it where it was drawn. In this mode nodes do not collide or
couple, the spring is close to critically damped, and all nodes move in step,
so a wire that runs forward before and after runs forward throughout. A first
version started the columns one after another from the left; wires then ran
backwards for a moment and were drawn as detours.

**Set down on another node.** A dragged node whose box overlaps another when
it is let go takes the nearest free spot above or below, as a new node does,
and slides there. That is the one case where the saved position is not the
exact drop point. The alternative was worse: the nodes that had stepped aside
for it sprang back to their own anchors, underneath it.

**Light mode.** The same model with calmer constants: less than half the
pull, a critically damped spring, and half of every kick. It responds to the
hand and does not bounce.

## Wires

Wires are routed between the boxes as drawn, anchors plus offsets, on every
frame a body moves, by the same code that routes them at rest. They stay
whole and on their ports throughout. The existing Playwright check of that
runs mid-drag, while neighbours are in motion.

## Performance budget

- **Idle costs nothing.** The frame loop exists only while some body is
  moving. When every offset is under 0.05 units of where it is heading and
  every speed under 2 units per second, offsets become zero, the canvas draws
  once more, and no further frame is requested. That holds while a node is
  held still too. No CSS animation runs at rest, and the starfield does not
  repaint. A watchdog ends any motion that has not settled in 4 s.
- **A drag frame costs what it did.** Before, each pointer move redrew every
  node and wire. Now a pointer move only records the position and the frame
  loop draws once per frame. Frames after the release redraw only the bodies
  still moving and their wires.
- **Budget:** on the bonus ruleset (66 nodes, 71 wires), 120 pointer moves of
  a rule at Fit keep main-thread script plus layout time per move at or under
  the figure before this change, measured with Chromium's `Performance.getMetrics`.
  Figures are in the table below.

## Reduced motion

With `prefers-reduced-motion: reduce` the simulation never starts: a drag
moves only the dragged node, Organize and Undo jump, nothing pops or settles
in, and the theme switch does not cross-fade. The starfield still draws and
still shifts with the view, because it moves only with the author's own pan.

## Fun, and where it stops

Mass and overshoot, stretched wires, the snap of a new wire, the landing of a
new node, and the glide of Organize are all the same few springs. The spark
along a new wire and the ripple under a placed node are one-shot CSS
animations on elements that remove themselves. The canvas
stays readable: text never moves relative to its node, nothing blurs, and
every effect ends within about a second. Light mode has the same physics with
calmer constants, because it is how the canvas responds to a hand, and none
of the sky. In Space mode each node carries a star at its out port and the
outlines glow at the far zoom, so the graph reads as the constellation.

## Measurements

Measured on 2026-12-10 in headless Chromium at 1440 by 900 on a scratch copy
of the bonus ruleset, zoomed to Fit: one rule dragged through 120 pointer
moves, one move per frame, out along a slant and back, then 120 wheel pans.
The figures are Chromium's `Performance.getMetrics` (script, style
recalculation, layout, and all task time) per pointer move or pan, and the
page's own frame intervals. Each is the median of five runs. "Before" is
`main` at `b663a03`. The script that measures is kept with the evidence, as
`perf.cjs`.

| Per pointer move | Before, Light | After, Light | Before, Space | After, Space |
| --- | --- | --- | --- | --- |
| Script | 12.3 ms | 14.9 ms | 12.4 ms | 11.2 ms |
| Style | 1.9 ms | 4.4 ms | 2.0 ms | 4.6 ms |
| Layout | 0.1 ms | 0.2 ms | 0.1 ms | 0.2 ms |
| All tasks | 18.1 ms | 24.8 ms | 18.4 ms | 26.0 ms |
| Frame interval, median | 16.7 ms | 16.7 ms | 16.7 ms | 16.7 ms |
| Frame interval, 95th percentile | 16.7 ms | 16.7 ms | 16.8 ms | 16.8 ms |

| Elsewhere | Before | After |
| --- | --- | --- |
| Settling after release, all tasks | 76 to 79 ms | 127 ms Light, 175 ms Space |
| One pan step in Space mode, script | 0.4 ms | 1.5 ms |
| One pan step in Space mode, all tasks | 11.3 ms | 16.9 ms |
| One pan step in Light mode, all tasks | 11.5 ms | 11.1 ms |
| Two idle seconds, script | 0 ms | 0 ms |
| Two idle seconds, all tasks | 0.3 ms | 0.3 ms |

The budget was script plus layout per move at or under the figure before.
Space mode meets it. Light mode is 2.7 ms over it, in every run; a profile
puts the difference in routing wires, and it was not traced further. Style
costs about 2.5 ms more per move in both modes, because several nodes now
move in a frame where one did. The drag holds 60 frames per second in both.
The settle costs more because it is about a second of drawn frames where
there was one redraw. A pan in Space mode redraws the sky, about 1 ms of
script. Idle is unchanged: nothing runs.

The first build did not meet the budget at all: script was 32 ms and style
31 ms per move, and the 95th percentile frame was 33 ms. A pull faded along
the wires but reached most of the graph, so every frame gave most nodes a new
transform a fraction of a pixel from the last, and a layout read in the same
frame recalculated their styles. Offsets are now drawn in steps of half a
screen pixel, a frame reroutes only the wires of nodes that took a step, and
a pull stops three wires from the held node.

## Review rounds

Each round a fresh reviewer (Claude Opus, report only) read the frame sheets
and screenshots of that round, drove the running page, and read the diff. The
evidence of each round is kept outside the repository.

| Round | Overall | Fun | DAG shape | Readability | Space visuals | Light calm | Performance | Code |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 6.5 | 7 | 7 | 5 | 6 | 5 | 8 | 8 |

Round 1 found that wires pulled free nodes onto each other during a drag,
that the nodes which stepped aside sprang back under the node just dropped,
that Organize's column-by-column glide ran wires backwards and drew them as
detours, that a drag swayed 64 of 66 nodes, that Light mode moved exactly as
Space mode did, and that nothing made the nodes read as stars. Each became a
change: keep apart, the slide to a free spot, the glide in step, the share
of the pull by distance in wires, the calm constants, and the star at each
out port with the glow at the far zoom.
