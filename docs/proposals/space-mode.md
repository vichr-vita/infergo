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
- **Physics.** In Space mode, dragging a node tugs the nodes wired to it,
  pushes aside the ones in its way, and stretches its wires. Everything it
  disturbed springs back when it is released. A new wire pulls its two ends
  together for a moment and carries a spark, and a new node lands with a
  small shock and a ripple. In both modes Organize glides the graph into its
  new layout, and a node set down on top of another slides to the nearest
  free spot. Light mode is otherwise as it was.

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
| Wire coupling | For each wire, pulls the two bodies' offsets toward each other. The pull saturates, so however far the drag, a neighbour leans about 30 units after it and never 50 (until round 8 it could reach 90). Only the wires of the held body pull, so a drag moves the nodes wired to the dragged one and not the graph. A kicked body swings alone. That lasts until the graph is at rest again, so letting go does not wake the rest of it. No wire pulls in Light mode. | Both offsets are zero. |
| Make room | Only while a body is held: a body whose box, with a small margin, overlaps the held one leaves above or below, by whichever way out ends nearer its own anchor, if it would end clear of every other body there. With neither clear it stays under the held one, as it would on `main`. It never leaves sideways: a node is wide, and in round 9 one that did moved 129 units and broke the order of the flow. Nothing is pushed on: until round 8 a pushed body pushed the next, and nodes that had been apart lay over each other while one was held. It is a position correction, not a spring, so contacts do not jitter. Space mode only. | Nothing is held. Bodies whose anchors overlap are left alone. |
| Keep apart | A wire never pulls one free body into another. Of two whose boxes come within the margin, and whose anchors do not, the one further from its anchor backs up along its own offset until they are clear. Backing up only shortens an offset, so it pushes nothing on and contacts do not jitter. | No offset to shorten. |
| Flow order | A hard limit, not a force: a wire that runs left to right at rest never has its target's left edge pass its source's right edge while both wobble. A pair that would break it gives the excess back from the offsets that cause it, so a node on its anchor is never moved: until round 9 the pair was moved apart equally, and a node leaning after the held one pushed the node it was wired from. | It holds at rest by definition. |

The dragged body is pinned to the pointer. It takes part in the forces as a
source only, and the flow-order limit does not bind it, because where it goes
is the author's decision. Let go, it stays where it was put until the graph
is at rest: no wire pulls it and the flow-order limit does not move it. The
first versions set it free at once, and its neighbours, still trailing behind
it, pulled it 11 units off the spot and back.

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
each other. A node that appears pops in and pushes the nodes within 180 units
of it outward. A kicked node swings on its own spring and its wires pull
nothing along: until round 7 the push reached 340 units and each kicked node
pulled its own neighbours, so placing one rule moved 32 of 66 nodes. It now
moves 5, and a new wire 3. On the first draw the graph fades in as it gathers
from a spread about its middle. All three are Space mode only.

**Glide.** Organize and its Undo set every anchor, then give each node the
offset that leaves it where it was drawn. In this mode nodes do not collide or
couple, the spring is close to critically damped and at rest in about 0.4 s
(0.9 s until round 5, which left text lying over text for too long), and all
nodes move in step,
so a wire that runs forward before and after runs forward throughout. A first
version started the columns one after another from the left; wires then ran
backwards for a moment and were drawn as detours. During a glide every wire
is a plain curve from port to port (`looseRoute`), and takes its route when
the glide ends:
a route with a detour in it, bent across the distance a node travels in a
glide, drew fences of straight runs across the graph.

**Set down on another node.** In both modes a dragged node whose box overlaps
another when it is let go takes the nearest free spot on any side and slides
there, when one lies within 96 units: a nudge off the other node. With no
room that near it stays where it was let go, on the other node, as on
`main`. Until round 8 it went however far the nearest spot was, 132 units in
one drop the reviewer made, which is a move its author did not make. Under reduced
motion it jumps there. The mode is a display preference and does not decide
what is saved: rounds 6 and 7 had the slide in Space mode only, and the same
drop saved a position 74 units apart in the two modes. That is the one case where
the saved position is not the exact drop point. The alternative was worse:
the nodes that had stepped aside for it sprang back to their own anchors,
underneath it. The first version looked only above and below, as the
placement of a new node does, and in a crowded column a node could land 280
units from where it was let go. Before the limit of 96 units, five drops in
a row onto the same rule slid between 74 and 166 units. The node slides on
the glide's spring and passes over the node it was set down on. Until round 4
it slid on the anchor spring under the keep-apart rule, which threw it most
of the way in one frame and let it run 10 units past the spot.

**Light mode.** Still. No wire pulls, nothing steps aside, nothing is kicked,
and the first draw is in place: a drag moves the dragged node and nothing
else, as on `main`. Organize and its Undo glide, because the glide shows
where each node went, and so does a node set down on another, on a stiffer
spring that rests in 0.3 s. Light mode began with the same springs as Space
mode, then a quarter of the pull, then one wire's reach. Three reviewers in a
row still counted nodes moving in Light mode against "Light mode stays calm",
so it has none.

## Wires

A wire is routed between its two nodes' anchors, by the code that routed it
before, and then bent to where the nodes are drawn: its first stretch moves
with its source, its last with its target, and the points between by their
share of the way from one to the other (`bentPath`). A route keeps its
geometry for this (`Route.shape`: a curve's control points, or a line's
corners, which are rounded after they move). Until round 7 the bend parsed
the route's SVG path string on every frame. So a wire's shape holds
while the springs move its ends, it is exactly its route when they are at
rest, and a frame of motion routes nothing. The first two versions routed
every moving wire anew on every frame, around the boxes as drawn. A route
around obstacles is a decision, and a node swaying by a few units kept
tipping it: wires flipped between a curve and a detour from frame to frame.
Only a move of an anchor routes a wire anew now. While a node is dragged its
own wires go around nothing but their own two nodes (`heldRoute`): the
pointer decides where they go, so no node it passes changes their shape. A
forward one is a plain curve. A backward one, with the node left of what it
reads, turns round out of its port, runs back along the lane a detour would
take, and turns round into the other port, with no corner in it. Less than
48 units backward, where the two nodes lie over each other and two turns
would knot, it is one short curve behind the held node. Rounds 6
and 7 drew the square detour there, which read as a fence across the names
it passed. Until round 4 that was one
looping curve as well, which lay flat across both names when the two nodes
were level. Every other wire keeps the route it had when the drag began. When the node is let go, every wire is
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
animations on elements that remove themselves, in Space mode. The canvas
stays readable: text never moves relative to its node, nothing blurs, and
every effect ends within about a second. Light mode has the glide of
Organize and none of the rest. In Space mode each node carries a star at its out port and the
outlines glow at the far zoom, so the graph reads as the constellation.

## Measurements

Measured on 2026-12-10 in headless Chromium at 1440 by 900, with no GPU, on a
scratch copy of the bonus ruleset zoomed to Fit: one rule dragged through 120
pointer moves, out along a slant and back, then 120 wheel pans. The figures
are Chromium's `Performance.getMetrics` (script, style recalculation, layout,
and all task time) per pointer move or pan, and the page's own frame
intervals. Each is the median of five runs. "Before" is `main` at `b663a03`,
measured in the same sitting as "after", last after round 8. The script that measures is kept
with the evidence, as `perf.cjs`.

The script waits for the page's next frame after every move, so one move
spans two or three frames, and the row "Frames per move" says how many. That
is why task time per move can exceed a frame interval: it is the work of
more than one frame.

| Per pointer move | Before, Light | After, Light | Before, Space | After, Space |
| --- | --- | --- | --- | --- |
| Script | 8.9 ms | 2.4 ms | 8.8 ms | 3.1 ms |
| Style | 1.5 ms | 1.6 ms | 1.5 ms | 2.7 ms |
| Layout | 0.1 ms | 0.1 ms | 0.1 ms | 0.1 ms |
| All tasks | 13.2 ms | 6.9 ms | 13.0 ms | 10.9 ms |
| Frames per move | 2.2 | 2.0 | 2.2 | 2.0 |
| Frame interval, median | 16.7 ms | 16.7 ms | 16.7 ms | 16.7 ms |
| Frame interval, 95th percentile | 16.8 ms | 16.7 ms | 16.8 ms | 16.8 ms |

The same drag with Chromium's CPU throttled four times:

| Per pointer move, CPU four times slower | Before, Light | After, Light | Before, Space | After, Space |
| --- | --- | --- | --- | --- |
| Script | 25.8 ms | 6.8 ms | 25.7 ms | 11.2 ms |
| Style | 4.6 ms | 4.8 ms | 4.7 ms | 9.1 ms |
| All tasks | 38.7 ms | 20.0 ms | 38.6 ms | 38.1 ms |
| Frames per move | 3.2 | 2.9 | 3.2 | 3.4 |
| Frame interval, median | 16.7 ms | 16.7 ms | 16.7 ms | 16.7 ms |
| Frame interval, 95th percentile | 33.4 ms | 16.8 ms | 33.4 ms | 16.8 ms |

| Elsewhere | Before | After |
| --- | --- | --- |
| Settling after release, all tasks | 46 to 53 ms | 73 ms Light, 107 ms Space |
| The same, CPU four times slower | 148 to 152 ms | 182 ms Light, 273 ms Space |
| One pan step in Light mode, all tasks | 7.7 ms | 7.9 ms |
| One pan step in Space mode, all tasks | 7.9 ms | 10.6 ms |
| One pan step in Space mode, CPU four times slower | 21.4 ms | 31.8 ms |
| Two idle seconds, script | 0 ms | 0 ms |
| Two idle seconds, all tasks | 0.4 to 0.7 ms | 0.3 to 0.6 ms |

What this says:

- **Light mode costs half of what it did**, at either speed. Before the
  springs, every pointer move routed all 71 wires around all 66 nodes. Now a
  move routes only the dragged node's own wires and the frame loop draws once
  per frame.
- **Space mode costs less than `main` at full speed and the same on a CPU
  four times slower** (38.1 against 38.6 ms per move; 43.1 until round 8
  shortened the lean and ended the push). Its script is under half of
  `main`'s. It pays in style, 9.1 against 4.7 ms: about five nodes and their
  wires take a new place in a frame where `main` moves one. Its 95th
  percentile frame at that speed is 16.8 ms, against 33.4 ms on `main`.
- **The settle after a release costs about twice `main`'s in Space mode**
  (107 against 53 ms, and 273 against 152 on the slow CPU). It is a third of
  a second of drawn frames where `main` redraws once. That is the price of
  the bounce. Until round 8 it drew for a second: a body now rests once it
  is within half a unit of its anchor, which is under a pixel.
- **A pan in Space mode costs 2.7 ms more than on `main`, and half as much
  again on the slow CPU.** It redraws the sky once a frame, however many
  times the view changed in it (round 8 found it drew on every change). Under a
  third of the difference is the script that draws about a thousand stars
  (1.3 against 0.3 ms). The rest is the browser putting a changed
  full-window canvas on screen, which here it does without a GPU. Filling
  the stars as a few batched paths instead of one by one was tried in
  round 7: it took 1 ms off the script on the slow CPU and nothing
  measurable off the whole, so it was not kept.
- **Idle is unchanged.** Nothing runs.

**A drag through a crowd at the first view's zoom costs more than `main` on
the slow CPU.** Round 10 measured it and the figures here are a second
measurement of the same gesture, three runs each: RetentionAward dragged
through 120 moves across GoodPerformance and back, at the zoom the page
opens with, CPU four times slower. Space mode takes 61 ms a move against 38
on `main` (13 against 12 at full speed), and its 95th percentile frame is
33 ms, as on `main`. The sky's canvas is 16 ms of that: with the canvas
hidden the same drag takes 45 ms and the 95th percentile frame is 17 ms.
The canvas does not change during a drag. It costs because it is a second
layer the size of the window under a scene that repaints, and this browser
composites in software. Without the veil the drag takes 84 ms, so the veil
stays. Whether a browser with a GPU pays any of this was not measured: none
was available. Hiding the stars while a node is held would remove it and
was not done, because the sky is the feature.

The budget set at the start was script plus layout per move at or under the
figure before. Both modes meet it. It was the wrong budget for Space mode,
where the cost is style and compositing, and the rounds below found that
before the plan did.

How Space mode got here from 87 ms per move on the slow CPU:

- **The veil, 87 to 67 ms.** A trace of the main thread showed that the sky
  canvas is a compositor layer of its own, and that Chromium must put
  whatever paints over a layer into layers too. It grouped the wires and
  nodes over the sky into 11 of them by how near they lay, and those groups
  changed with every node that moved, so every frame laid the layers out
  again, committed them, and drew two of them at the full size of the graph.
  An unseen sheet over the sky (`.graph-veil`, black at one part in 255) now
  paints the whole window first, and everything over the sky merges into its
  one layer: 16 layers during a drag became 7. A test in
  `tests/ui/editor-theme.spec.cjs` counts the layers during a drag at Fit, so
  a browser that stops merging them shows up there. Drawing the sky as tiled
  CSS background images instead, with no canvas and no veil, was tried: it
  took 15% off the main thread and doubled the work of the raster threads,
  so the canvas stays.
- **A shorter reach, 67 to 53 ms.** The pull went from three wires deep to
  two and then to one.
- **Whole pixels, 53 to 43 ms.** A node off its anchor is drawn in steps of
  one screen pixel, not half of one, so a node that creeps the last few
  units home takes a new transform on fewer frames, and text is never drawn
  between two pixels.

The first build did not meet even the script budget: script was 32 ms and
style 31 ms per move at full speed, and the 95th percentile frame was 33 ms.
A pull faded along the wires but reached most of the graph, so every frame
gave most nodes a new transform a fraction of a pixel from the last, and a
layout read in the same frame recalculated their styles. The second build
routed every moving wire anew on every frame.

## Review rounds

Each round a fresh reviewer (Claude Opus, report only) read the frame sheets
and screenshots of that round, drove the running page, and read the diff. The
evidence of each round is kept outside the repository.

| Round | Overall | Fun | DAG shape | Readability | Space visuals | Light calm | Performance | Code |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 6.5 | 7 | 7 | 5 | 6 | 5 | 8 | 8 |
| 2 | 7 | 6.5 | 8 | 5.5 | 7.5 | 6 | 8.5 | 7.5 |
| 3 | 7 | 7 | 8 | 6 | 7 | 8 | 8 | 8 |
| 4 | 7 | 7 | 8 | 6 | 7 | 6 | 7 | 7 |
| 5 | 7.5 | 7 | 8.5 | 6.5 | 7.5 | 7 | 7.5 | 7.5 |
| 6 | 7 | 7 | 8 | 7 | 8 | 7 | 6 | 6 |
| 7 | 7 | 7 | 8 | 7 | 8 | 8 | 7 | 7 |
| 8 | 7.5 | 7 | 8 | 6.5 | 8 | 8.5 | 7 | 7 |
| 9 | 7.5 | 7 | 7.5 | 6.5 | 8 | 8.5 | 8 | 7 |
| 10 | 7.5 | 7 | 8.5 | 6.5 | 8 | 8.5 | 7 | 7.5 |
| 11 | 7.5 | 7 | 8.5 | 6.5 | 8 | 8.5 | 7 | 7.5 |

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

Round 4 found that the dropped node itself wobbled 11 units after a fast
drag, pulled by neighbours still catching up; that a backward wire on a held
node was a flat line through two names; that a drag in Space mode cost over
twice what it did on `main` with the CPU throttled; that Organize's glide in
Light mode took 0.7 s where `main` took 0.2 s, and Light mode still sparked,
rippled and kicked; and that a node dropped on another ran 25 units past its
free spot. Each became a change: a node let go is exempt from the pull until
the graph rests; a held backward wire takes the detour around its two nodes;
the veil over the sky and one sky draw per frame; a stiffer glide in Light
mode, 0.3 s to rest, and no spark, ripple, pop or kick there; and the slide
on the glide's spring, passing over the node beneath. Measured after: the
dropped node moves 0 units on every frame after release, and the slide ends
within a thousandth of a unit of its spot.

The reviewer also saw the dragged node cover a neighbour's name for a frame
or two before the neighbour had stepped aside, which is the price of stepping
aside smoothly rather than at once and is less than `main`, where it covers
it for as long as it is held there. That stays.

Round 5 confirmed those by measurement and found three things left. Holding
one node still left 28 of 66 nodes off their anchors in Space mode, most of
them by under two units, and a quick drag in Light mode moved 28. Organize's
glide took 0.9 s in Space mode, so nodes lay over each other's names for
four times as long as on `main`. And a drag in Space mode still cost 1.7
times `main` with the CPU throttled. Each became a change: the pull reaches
two wires instead of three, and one wire in Light mode; the glide's spring
is four times as stiff and rests in 0.4 s; and the shorter reach took the
throttled cost from 66.5 to 61.9 ms per move. Measured after: a hold moves
19 nodes in Space mode and 5 in Light mode, and a quick drag 17 and 7. The
reviewer also asked for a guard on the veil, which is the layer test named
under Measurements.

Round 6 measured `main` again and found the plan's "before" figures stale:
they came from an earlier sitting on a busier machine, and against a fresh
`main` a drag in Space mode cost 0.7 ms more per move, not less, and 1.6
times as much with the CPU throttled. It also counted 21 nodes moved by one
held node in Space mode and three in Light mode, and called the veil and the
layers of rules in `physics.ts` hard to maintain. What changed: the pull
reaches only the nodes wired straight to the dragged one, which also removed
the search over wires that shared it out; Light mode has no pull and no
slide off another node, so a drag there moves one node, as on `main`;
offsets are drawn in whole pixels; a wire's copy above the nodes is updated
in place and not rebuilt each frame; and Measurements is rewritten from one
sitting, with the budget's blind spot named. Measured after: a held node
moves 12 others in Space mode, 8 of them by more than two units, and none in
Light mode, and the throttled drag in Space mode costs 42.8 ms per move
against `main`'s 38.9.

Round 7 found the motion of round 6 undone at the busiest moment: placing a
rule kicked every node within 340 units and each kicked node pulled its own
neighbours, so 32 of 66 nodes moved, and a new wire moved 10. It found the
same drop saved at y 515 in Space mode and y 441 in Light mode, because
Light mode skipped the slide. And it found the push of a held node spreading
with no limit, the bend of a wire parsing path strings each frame, and the
mode read from the page in three places. What changed: a kicked node swings
alone and the push of a placed node reaches 180 units; a node set down on
another slides to the same free spot in both modes; the push of a held node
stops two bodies out; a route carries its geometry and the bend moves
points; and the mode is read through `currentTheme`. Measured after: a
placed rule moves 5 nodes and a new wire 3, and one test drops the same rule
in both modes and compares the saved layouts. A held node in a crowd still
moves about 12 others, 8 by more than two units: most of those are wired to
it and lean after it, which is the pull the feature is, not the push.

Round 8 confirmed those and the plan's figures by its own measurement, and
found what was left in how a drag reads. A held node's backward wires were
square detours across the names they passed. A neighbour leaned up to 89
units and a pushed node pushed the next, so nine pairs of nodes that were
apart at rest lay over each other during one hold. A node set down on
another slid 132 units into a cramped gap. And the sky was drawn on every
change of view, 40 times in 14 frames for a burst of wheel events, where
this plan said once a frame. What changed: a held backward wire is two half
turns and a straight; the pull's reach went from 190 to 60, so a neighbour
leans about 30 units; a node in the way moves only to a side where it ends
clear of every other node, and pushes nothing; the slide is a nudge of at
most 96 units, and with no room that near the node stays where it was let
go; the sky is drawn once a frame; and a body rests within half a unit of
its anchor, which ends the settle after 0.36 s where it took 0.86 s.
Measured after: holding the reviewer's node moves four bodies, three that
lean at most 27 units along their wires and one that steps 42 units aside,
and the only node under the held one is one that had nowhere to go.

Round 9 measured the plan's figures again and agreed with them, and found
one defect that round 8's change had made. A node in the held one's way
whose ways up and down were taken left sideways, by 129 units, and the
flow-order limit then moved the node it was wired from 88 to 97 units, under
the toolbar, though that node was neither wired to the held one nor in its
way. It also found that a held node's backward wire knots when the two nodes
are nearly level and lie over each other. What changed: a node steps aside
up or down only; the flow-order limit takes the excess back from the
offsets that cause it and never moves a node on its anchor; and a wire less
than 48 units backward is one short curve. Measured after, on the
reviewer's own gesture: three bodies move, the node in the way by up to 93
units up or down and two wired neighbours by 35 and 41, and nothing else.

Round 10 found the flow order whole in every sample and the plan's figures
right for the drag they describe, and three things besides. A node under
the held one with no room to step aside was still pulled toward it by its
wire, further under. A placed rule was pushed 11 units by the shock of its
own result. And a drag the plan had not measured, at the first view's zoom
through the most crowded spot, cost 57 ms a move on the slow CPU against 38
on `main`. What changed: no wire pulls a node that lies under the held one;
a new rule's own results do not push it; the motion of the canvas (the
springs, the frame loop, the glide, the one-shot effects) moved out of
`index.ts` into a `Motion` class in `motion.ts`, which four reviewers had
asked for; and the crowded drag is in Measurements, with its cause.

Round 11 measured everything again and found nothing broken: idle draws
nothing, saved positions change only for the dragged node, the flow order
holds, and the plan's figures agree with its own within a few percent. Its
score was the same as the three rounds before it, for the same three
reasons, and each now waits on someone other than the builder:

- **Where a node goes when it is set down on another in a crowded spot.**
  Round 8 found a slide of 132 units too far and the limit of 96 came from
  that. Round 11 would look up to 200 units away, in the same column, before
  leaving the node on the other. Round 7 would have had it slide in neither
  mode. That is a product decision and three reviewers made it three ways.
- **What the sky's layer costs with a GPU.** Every figure here is from a
  browser that composites in software. Rounds 10 and 11 both say the
  crowded drag is the measurement that matters and that it has to be made
  on real hardware.
- **How lively Space mode may be.** Rounds 10 and 11 both put fun at 7 and
  say that "nothing animates at rest" and "calm" hold it near there:
  Obsidian's graph never stops moving, and this one must.

Round 11's smaller findings are open: the slide passes over the node it
leaves, with text on text for a few frames; a node in the way of a rule
with a result steps up to 130 units aside to clear both rows; a held node's
backward wires are bright loops; and the rules of `physics.ts` have grown
an exemption a round.

Left as it is, with the reason: the veil (the alternative was measured and
is worse), the cost of the sky's layer in a pan and in a crowded drag on a
slow CPU without a GPU (see Measurements), and the slide of a node set down
on another. The slide moves
the author's own node off the spot it was let go on, by up to 96 units,
which nobody asked for. Without it the node lies over another one's name,
as on `main`, and it still does where there is no room nearby. That is the
product owner's call and is flagged for them.
