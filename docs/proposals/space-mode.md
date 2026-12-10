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
| Wire coupling | For each wire, pulls the two bodies' offsets toward each other. The pull saturates, so a long drag leads its neighbours by a few dozen units and no further. A wire's share of the pull falls with its distance in wires from where the motion started (the held body, or a body that was kicked), 1, 0.33, 0.1, and is nothing beyond, so a drag moves a neighbourhood and not the graph. The shares last until the graph is at rest again, so letting go does not wake the rest of it. | Both offsets are zero. |
| Make room | Only while a body is held: a body whose box, with a small margin, overlaps the held one leaves by the side whose way out ends nearest its own anchor, and pushes the next body the same way. Nodes are wide and low, so that is above or below, whichever side the held one came from. It is a position correction, not a spring, so contacts do not jitter. Space mode only. | Nothing is held. Bodies whose anchors overlap are left alone. |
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
held body, by the nearest side to each body's own anchor, fixed both. The
second version measured "nearest" from where the body was at that moment, so
a node the held one reached from the side kept leaving by that side and was
shoved its whole width along the row: with RetentionAward held on
GoodPerformance, a reviewer measured GoodPerformance 159 units to the left
and its input pushed half off the screen. The way out is now measured from
the anchor, and the same hold moves GoodPerformance 82 units down and 45 to
the left, the 45 being the pull of the wire between the two.

**One-shot impulses.** A wire that appears between two nodes kicks them toward
each other. A node that appears pushes its neighbours outward and pops in. On
the first draw in Space mode the graph fades in as it gathers from a spread
about its middle.

**Glide.** Organize and its Undo set every anchor, then give each node the
offset that leaves it where it was drawn. In this mode nodes do not collide or
couple, the spring is close to critically damped, and all nodes move in step,
so a wire that runs forward before and after runs forward throughout. A first
version started the columns one after another from the left; wires then ran
backwards for a moment and were drawn as detours. During a glide every wire
is a plain curve from port to port, and takes its route when the glide ends:
a route with a detour in it, bent across the distance a node travels in a
glide, drew fences of straight runs across the graph.

**Set down on another node.** A dragged node whose box overlaps another when
it is let go takes the nearest free spot on any side and slides there, and
the view follows it if that spot is out of sight. That is the one case where
the saved position is not the exact drop point. The alternative was worse:
the nodes that had stepped aside for it sprang back to their own anchors,
underneath it. The first version looked only above and below, as the
placement of a new node does, and in a crowded column a node could land 280
units from where it was let go. Five drops in a row onto the same rule now
slide between 74 and 166 units, each within the window.

**Light mode.** The same model, calmer: about a quarter of the pull, a
critically damped spring, half of every kick, nothing steps aside for the
held node, and the first draw is in place. The neighbours of a dragged node
lean after it by at most 35 units and return without a bounce. Everything
else is as it was before the springs: the dragged node passes over the
others. Organize still glides, because the glide shows where each node went.

## Wires

A wire is routed between its two nodes' anchors, by the code that routed it
before, and then bent to where the nodes are drawn: its first stretch moves
with its source, its last with its target, and the points between by their
share of the way from one to the other (`bentPath`). So a wire's shape holds
while the springs move its ends, it is exactly its route when they are at
rest, and a frame of motion routes nothing. The first two versions routed
every moving wire anew on every frame, around the boxes as drawn. A route
around obstacles is a decision, and a node swaying by a few units kept
tipping it: wires flipped between a curve and a detour from frame to frame.
Only a move of an anchor routes a wire anew now. While a node is dragged its
own wires are plain curves from port to port, looping back when it is left
of what it reads (`heldRoute`): the pointer decides where they go, so they go
around nothing, and a wire that would be a square detour at rest does not
snap into one as the node crosses its source. Every other wire keeps the
route it had when the drag began. When the node is let go, every wire is
routed again around the nodes where they now are.
Wires stay whole and on their ports throughout. The existing Playwright check
of that runs mid-drag, while neighbours are in motion.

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
every effect ends within about a second. Light mode keeps a lean and a
return of the neighbours, because that is how the canvas responds to a hand,
and none of the stepping aside, the arrival, or the sky. In Space mode each node carries a star at its out port and the
outlines glow at the far zoom, so the graph reads as the constellation.

## Measurements

Measured on 2026-12-10 in headless Chromium at 1440 by 900 on a scratch copy
of the bonus ruleset, zoomed to Fit: one rule dragged through 120 pointer
moves, out along a slant and back, then 120 wheel pans. The figures are
Chromium's `Performance.getMetrics` (script, style recalculation, layout, and
all task time) per pointer move or pan, and the page's own frame intervals.
Each is the median of five runs. "Before" is `main` at `b663a03`. The script
that measures is kept with the evidence, as `perf.cjs`.

The script waits for the page's next frame after every move, so one move
spans two or three frames, and the row "Frames per move" says how many. That
is why task time per move can exceed a frame interval: it is the work of
more than one frame.

| Per pointer move | Before, Light | After, Light | Before, Space | After, Space |
| --- | --- | --- | --- | --- |
| Script | 12.6 ms | 4.4 ms | 12.5 ms | 4.3 ms |
| Style | 2.0 ms | 2.7 ms | 2.0 ms | 5.2 ms |
| Layout | 0.1 ms | 0.2 ms | 0.1 ms | 0.2 ms |
| All tasks | 18.5 ms | 11.3 ms | 18.4 ms | 19.9 ms |
| Frames per move | 2.9 | 2.0 | 2.9 | 2.0 |
| Frame interval, median | 16.7 ms | 16.7 ms | 16.7 ms | 16.7 ms |
| Frame interval, 95th percentile | 16.8 ms | 16.8 ms | 16.8 ms | 16.8 ms |

| Elsewhere | Before | After |
| --- | --- | --- |
| Settling after release, all tasks | 77 to 79 ms | 112 ms Light, 149 ms Space |
| One pan step in Space mode, script | 0.4 ms | 1.6 ms |
| One pan step in Space mode, all tasks | 11.3 ms | 16.5 ms |
| One pan step in Light mode, all tasks | 11.7 ms | 10.4 ms |
| Two idle seconds, script | 0 ms | 0 ms |
| Two idle seconds, all tasks | 0.3 ms | 0.4 ms |

The budget was script plus layout per move at or under the figure before.
Both modes meet it, at about a third of the script time. Before the springs,
every pointer move routed all 71 wires around all 66 nodes. Now a move routes
only the dragged node's own wires, as plain curves, and bends the rest. Style
costs 0.7 ms more per move in Light mode and 3.2 ms more in Space mode,
because several nodes move in a frame where one did. All task time per move
is down by more than a third in Light mode and up 1.5 ms in Space mode. The
drag holds 60 frames per second in both. The settle costs more because it is about a second of drawn
frames where there was one redraw. A pan in Space mode redraws the sky, about
1 ms of script. Idle is unchanged: nothing runs.

On a slow machine Space mode costs more than it did. The same drag with
Chromium's CPU throttled four times, the median of three runs:

| Per pointer move, CPU four times slower | Before, Light | After, Light | Before, Space | After, Space |
| --- | --- | --- | --- | --- |
| Script | 25.3 ms | 12.3 ms | 25.3 ms | 20.7 ms |
| Style | 4.6 ms | 6.9 ms | 4.6 ms | 18.2 ms |
| All tasks | 38.1 ms | 30.7 ms | 38.1 ms | 86.7 ms |
| Frames per move | 3.3 | 3.1 | 3.3 | 3.9 |
| Frame interval, median | 16.7 ms | 16.7 ms | 16.7 ms | 16.7 ms |
| Frame interval, 95th percentile | 33.4 ms | 16.8 ms | 33.4 ms | 33.4 ms |

Light mode is cheaper than before. Space mode does a little over twice the
work per move, with the same frame intervals as before and one move in six
taking a frame longer to show. With the sky hidden the Space figure for all
tasks falls from 87 to 60 ms (two runs), so about 25 ms of it is the sky
being composited under nodes that move, in a browser with no GPU; the rest
is more nodes moving. Giving the sky its own layer changed nothing. It was
not traced further.

The first build did not meet the budget at all: script was 32 ms and style
31 ms per move, and the 95th percentile frame was 33 ms. A pull faded along
the wires but reached most of the graph, so every frame gave most nodes a new
transform a fraction of a pixel from the last, and a layout read in the same
frame recalculated their styles. Offsets are now drawn in steps of half a
screen pixel, and a pull stops three wires from where the motion started. The
second build met the budget in Space mode and missed it by 2.7 ms in Light
mode, with every moving wire routed anew on every frame.

## Review rounds

Each round a fresh reviewer (Claude Opus, report only) read the frame sheets
and screenshots of that round, drove the running page, and read the diff. The
evidence of each round is kept outside the repository.

| Round | Overall | Fun | DAG shape | Readability | Space visuals | Light calm | Performance | Code |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 6.5 | 7 | 7 | 5 | 6 | 5 | 8 | 8 |
| 2 | 7 | 6.5 | 8 | 5.5 | 7.5 | 6 | 8.5 | 7.5 |
| 3 | 7 | 7 | 8 | 6 | 7 | 8 | 8 | 8 |

Round 1 found that wires pulled free nodes onto each other during a drag,
that the nodes which stepped aside sprang back under the node just dropped,
that Organize's column-by-column glide ran wires backwards and drew them as
detours, that a drag swayed 64 of 66 nodes, that Light mode moved exactly as
Space mode did, and that nothing made the nodes read as stars. Each became a
change: keep apart, the slide to a free spot, the glide in step, the share
of the pull by distance in wires, the calm constants, and the star at each
out port with the glow at the far zoom.

Round 2 found that wires flipped between a curve and a square detour from
frame to frame while nodes moved, that a node the held one reached from the
side was shoved 160 units along its row, that Light mode was only a quarter
calmer than Space mode because stepping aside ignored the calm constants,
that letting go woke all 66 nodes because every wire then pulled at full
strength, and that the first draw's arrival was too slight to see. Each
became a change: a wire keeps its route and bends with its ends, and a
dragged node's own wires are plain curves until it is let go; the way out is
measured from the anchor; Light mode has a quarter of the pull, no stepping
aside, and no arrival; the shares of the pull last until the graph is at
rest; and the arrival in Space mode starts twice as far out. The reviewer
also saw nodes pass over each other's text during Organize's glide. That is
how a glide in step works and it lasts under a second, so it stays.

Round 3 found that a node set down on another could land 280 units away and
out of sight, that the wires of Organize's glide were routes with detours
bent into fences, that the arrival was still easy to miss, and that the wires
were a flat grey at normal zoom. Each became a change: the nearest free spot
on any side with the view following, plain curves for every wire during a
glide, an arrival from twice as far out with a fade, and wires in a pale
starlight blue with more stars in the near layer. Checking the reviewer's
drop also showed a fault that round 3's own make-room change had brought in:
a node pulled against one that had stepped aside was thrown back toward its
anchor every third frame, so a hold in a crowded spot never came to rest. It
now moves only as far as clears the other, and a unit test holds that.

The reviewer also saw a wire change shape as the view zoomed. That is the
overview redrawing nodes at other sizes, and `main` does the same: in a sweep
of 48 zoom steps the wire from goodPerformance to RetentionAward changed
shape six times on `main` and six times here.

