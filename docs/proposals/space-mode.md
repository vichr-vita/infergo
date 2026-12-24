# Space mode and graph physics

The editor's dark theme already reads as a night sky: thin wires between small
bright shapes on black. This plan names it Space mode, puts a sky of stars
behind it, and gives the canvas the springy feel of Obsidian's graph view,
without giving up the promise that a node stays where its author put it.

This document records the decisions and the current state. The history of how
each one was reached is in the commits of the branch and in the evidence of
the review rounds, which is kept outside the repository.

## Decisions

The product owner's decisions, in the order they were taken:

1. The dark theme is called Space mode. A toggle in the top bar switches
   between Corpo and Space; a first visit follows `prefers-color-scheme` and
   the choice is kept in `localStorage`.
2. A node stays where its author puts it. A saved position is an anchor and
   motion never changes one, except for the node the author dragged and for
   every node on Organize.
3. Space mode is lively, "Obsidian-like": a drag pulls the whole chain wired
   to the dragged node, nodes have mass, and they overshoot and wobble for
   about a second before they rest on their anchors. The left-to-right order
   of the flow holds while they move.
4. Space mode may move while idle. Its sky twinkles and a shooting star
   crosses it now and then. This bends the editor's rule against running
   animation for Space mode only, and it has to be cheap: a capped rate,
   nothing while the tab is hidden or the window is unfocused, nothing under
   reduced motion.
5. A node set down on top of another slides to the nearest free spot in its
   own column, however far, in both modes, and that spot is saved. It never
   covers a name and never changes column.
6. Corpo mode is still: no forces and no ambient motion.
7. `prefers-reduced-motion` gets none of the motion.

## Positions stay the author's

`infergo.layout.json` holds one position per node. That position is the
node's **anchor**. The simulation holds a second, transient value per node,
its **offset** from the anchor, and the canvas draws a node at anchor plus
offset.

- Only anchors are saved, navigated by keyboard, fitted, found, and shown in
  the minimap. Offsets never leave `src/graph/physics.ts` except to be drawn.
- Every force is zero when every offset is zero, so the resting picture is
  the saved one to the pixel. The simulation ends by setting the remaining
  offsets to exactly zero.
- A dragged node has no offset: its anchor follows the pointer and is saved
  on release. Organize replaces every anchor at once and saves at once. The
  glide that follows is offsets returning to zero.

## The simulation

Hand-written, in `src/graph/physics.ts`, with no DOM access so it is unit
tested in Node. `Motion` in `src/graph/motion.ts` builds its world from the
canvas's anchors, steps it once per frame while it is awake, and draws.
d3-force was considered and not used: its bodies are circles and ours are wide
rectangles, its cooling cannot overshoot and the bounce is the point, and the
forces we need are all custom.

A **body** is one fact, or one rule together with the results docked under
it. In Space mode every body is in exactly one of four cases:

| Body | What it does |
| --- | --- |
| The held body | Goes where the pointer puts it and nowhere else. |
| A placed body | One the author let go of since the graph last rested. It glides to its anchor (the slide off a node it was set down on, a cancelled move). Nothing pulls, pushes, or stops it. |
| A body in the way | Of the held body, or of a placed one still sliding. It steps up or down, never sideways, where it would end clear of every other body and no more than 100 units from its anchor. With no such room it stays where it is. No wire pulls it. |
| Every other body | Swings on its anchor spring and, while a body is held, on its wires. |

Two limits bind every other body. A wire never pulls a body into another: of
two that come within the margin, the one further from its anchor backs up
along its own offset. And the flow never folds: along a wire that runs left to
right at rest, the source gains on the target by no more than the room the
wire has, and the excess is given back from the offsets that cause it. Both
only shorten offsets, so neither can push a body or keep the graph awake.

The springs, in canvas units and seconds:

| Spring | Value | What it gives |
| --- | --- | --- |
| Anchor stiffness and damping | 200 and 7 | A period of 0.44 s and a damping ratio of 0.25. A body that leaned 57 units swings 25 past its anchor, 9 back, 5 past again, and rests after about 1.3 s. |
| Wire coupling and reach | 360 and 70 | While a body is held every wire pulls its two ends' offsets together, and feels a difference of at most 70 units. With the held node 300 units from where it was picked up, a chain of nodes wired one to the next leans 57, 22, 10, 5, and 3 units. In a real graph a node leans less where its other wires hold it back or a neighbour stands in its way. |
| Glide stiffness and damping | 600 and 46, in Corpo mode 1600 and 80 | Close to critically damped. Organize, its Undo, the first draw, and a placed body rest in about 0.4 s, in Corpo mode 0.3 s, without passing their anchors. |

When the held body is let go the wires stop pulling, and every body swings
home on its own spring. All have the same period, so the graph wobbles in
step and comes to rest together. The step is fixed at 1/240 s with at most
twelve steps per frame, so the motion is the same at 60 and 144 Hz and a
stalled tab cannot throw the graph. While a body is held still the others
hang where the pulls balance, and the frame loop stops once three frames in a
row have moved nothing.

**One-shot impulses**, Space mode only. A new wire kicks its two ends toward
each other and carries a spark. A new node pops in, sends out a ripple, and
pushes the nodes within 180 units outward. A kicked body swings alone. On the
first draw the graph fades in as it gathers from a wider spread.

**Glide.** Organize and its Undo set every anchor, then give each node the
offset that leaves it where it was drawn. Nodes do not collide or couple in a
glide and all move in step, so a wire that runs forward before and after runs
forward throughout.

**Set down on another node.** In both modes a dragged node whose box overlaps
another when it is let go takes the nearest spot straight above or below where
it clears every node, and slides there on the glide's spring. In Space mode
the nodes it passes step aside for it where they have room. That is the one
case where the saved position is not the exact drop point. The mode is a
display preference and never decides what is saved.

**Corpo mode.** No wire pulls, nothing steps aside, nothing is kicked, and the
first draw is in place. A drag moves the dragged node and nothing else. Only
Organize, its Undo, and the slide off another node move.

## Wires

A wire is routed between its two nodes' anchors and then bent to where the
nodes are drawn: its first stretch moves with its source, its last with its
target, and the points between by their share of the way (`bentPath`). So a
wire keeps its shape while the springs move its ends, it is exactly its route
at rest, and a frame of motion routes nothing. Only a move of an anchor
routes a wire anew.

While a node is dragged, its own wires go around nothing but their own two
nodes (`heldRoute`), so no node the pointer passes changes their shape. A
forward one is a plain curve. A backward one turns round out of its port, runs
back along the lane a detour would take, and turns round into the other port.
They show at half the strength of the selection colour while the node is in
hand. During a glide every wire is a plain curve from port to port. Wires stay
whole and on their ports throughout, and a Playwright test checks that in the
middle of a wobble.

## The sky

A canvas behind the graph (`src/graph/starfield.ts`) draws about a thousand
stars in three depths from a fixed seed. Each depth follows a small share of
the pan and spreads a little with the zoom, so moving the view gives parallax.
Two faint clouds of colour sit behind the stars as a CSS background. In Space
mode each node also carries a star at its out port, so the graph reads as the
constellation.

**The veil.** Over the sky lies `.graph-veil`, a sheet nobody can see. The sky
canvas is a compositor layer, and without one full-window paint above it
Chromium splits the nodes and wires into a dozen layers that change with every
frame of motion.

**A layer per node.** In Space mode every node is a compositor layer of its
own. A drag there moves some twenty nodes in a frame, and in one shared layer
each of those frames painted most of the layer again. With a GPU that cost 61
ms of GPU-process time per pointer move and dropped every second frame; with a
layer each it costs 20 ms and drops none (see Measurements). Text is as sharp
at every zoom as before. A test counts the layers during a drag. With a layer
per node the veil measured neither better nor worse on that drag; it stays
because the other gestures were not measured without it.

**Ambient motion.** About one star in seven twinkles, the bright ones more
often. Three times a second about a dozen of them take a new brightness,
between a quarter and all of their light. A shooting star crosses a quarter
of the sky in 0.7 s, first 7 s after the sky comes alive and then every 22
to 48 s. Nothing drifts, and no node moves at rest.

A beat draws only the small boxes around the stars that changed, and a
shooting star only the box around its streak, 30 times a second while it
lasts. The first version drew the whole sky 12 times a second for a smooth
twinkle, and that cost an eighth of a CPU core with a GPU and a third
without (see Measurements): every draw made the browser put the whole
window together again. The loop is a timer, not a frame loop, so the page
runs no code between beats. It stops while the tab is hidden, the window is unfocused, the user
prefers reduced motion, or the mode is Corpo, and it skips a draw while the
author is dragging or the canvas is moving nodes, so the sky never adds to a
frame of motion. Tests in `tests/ui/editor-theme.spec.cjs` check each of
those.

## Reduced motion

With `prefers-reduced-motion: reduce` the simulation never starts: a drag
moves only the dragged node, Organize and Undo jump, nothing pops or settles
in, the theme switch does not cross-fade, and the sky does not twinkle. The
sky still shifts with the view, because it moves only with the author's own
pan.

## Measurements

All numbers are medians of five runs on build `bf20e13` against `main` at
`02a9aeb`, taken in one sitting on the 66-node bonus ruleset in a 1440x900
window. "Task" is main-thread time; "CPU" adds the GPU process and every
other browser process. "4x" slows the page's CPU four times with Chromium's
throttle.

**With and without a GPU.** Headless Chromium composites on the hardware when
started with `--enable-gpu`; the page reports the NVIDIA renderer and
`chrome://gpu` lists compositing, rasterization, and canvas as hardware
accelerated. Without the flag it runs the software renderer.

Crowded drag at the first-view zoom, RetentionAward dragged across
GoodPerformance, per pointer move:

| | Space, GPU | main, GPU | Space, software | main, software |
| --- | --- | --- | --- | --- |
| Task | 20.3 ms | 16.6 ms | 19.6 ms | 17.5 ms |
| of which script | 5.3 ms | 10.6 ms | 4.6 ms | 10.8 ms |
| of which style | 7.0 ms | 1.4 ms | 5.9 ms | 1.5 ms |
| Frame, median / p95 | 16.7 / 16.8 ms | 16.7 / 16.7 ms | 16.7 / 16.8 ms | 16.7 / 16.8 ms |
| GPU-process CPU | 21.2 ms | 26.5 ms | 19.1 ms | 6.6 ms |
| CPU, all processes | 53.4 ms | 51.0 ms | 59.9 ms | 47.6 ms |
| Task at 4x | 75.1 ms | 36.7 ms | 88.1 ms | 36.7 ms |
| Frame at 4x, median / p95 | 16.7 / 33.4 ms | 16.7 / 33.3 ms | 16.7 / 33.4 ms | 16.7 / 16.8 ms |

At full speed Space mode holds 60 frames a second with or without a GPU and
costs about as much as `main`. On a CPU four times slower a drag costs twice
what it does on `main`, because the chain pull moves about four times as many
nodes and wires in a frame, and style and paint follow the count. The median
frame still holds; the slow frames double.

Before every node had its own layer, the same drag with a GPU ran at a median
frame of 33.3 ms, every second frame dropped, with 62 ms of GPU-process CPU
per move.

**The sky at rest.** Ten untouched seconds in Space mode draw the sky 38
times and include one shooting star.

| | Task | CPU, all processes |
| --- | --- | --- |
| Space, GPU | 5.8 ms/s | 35.9 ms/s, 3.6% of one core |
| Space, software | 9.6 ms/s | 41.9 ms/s, 4.2% of one core |
| main | 0.2 ms/s | 2 ms/s |

Corpo mode at rest runs nothing, as on `main`.

**The standing drag.** EmploymentEligible dragged 120 moves with the whole
graph in view, software renderer, the measure every earlier round used:

| | Space | Corpo | main |
| --- | --- | --- | --- |
| Task per move | 21.0 ms | 8.8 ms | 18.6 ms |
| Frame, median / p95 | 16.7 / 16.7 ms | 16.7 / 16.7 ms | 16.7 / 16.8 ms |
| Settle after release | 199 ms | 88 ms | 77 ms |
| Task per pan step | 13.3 ms | 12.2 ms | 11.4 ms |
| Task per move at 4x | 77.7 ms | 19.2 ms | 37.6 ms |
| Frame at 4x, p95 | 33.4 ms | 16.8 ms | 33.4 ms |
| Settle at 4x | 473 ms | 176 ms | 148 ms |

Corpo mode costs half of `main` per move, because the canvas now writes only
the nodes and wires that moved. The settle is longer than on `main` in both
modes: it is the wobble itself, spread over about a second in Space.

The scripts and raw results sit beside the review evidence, outside the
repository: `perf.cjs` for the standing drag, `gpu/perf-gpu.cjs` for the rest.

## Review rounds

Each round a fresh reviewer (Claude Opus, report only) read the frame sheets
and screenshots of that round, drove the running page, and read the diff.

| Round | Overall | Fun | DAG shape | Readability | Space visuals | Corpo calm | Performance | Code |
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
| 12 | 8 | 8 | 9 | 7.5 | 8.5 | 9 | 7 | 7.5 |

Rounds 1 to 11 were judged against a brief that asked for calm: nothing
moving at rest, and a pull that reached only the nodes wired straight to the
dragged one. The score settled at 7.5 with fun at 7, and rounds 10 and 11
both said that the brief itself held fun there. They also disagreed with
earlier rounds on where a dropped node should go. Those were product
decisions, and the product owner took them: decisions 3, 4, and 5 above.
From round 12 the reviewer's brief asks for the lively Space mode.

Round 12 reached the 8 that was asked for. The reviewer measured on the page
that the canvas draws nothing at rest, that every node returns exactly to its
anchor, and that the sky stops when it should. What it still marked down, in
its order:

- **The sky at rest costs 18 times what `main` does at rest**, 3.6 to 4.2% of
  one core. A slower beat, or a pause after some minutes without input, would
  lower it.
- **A drag on a four times slower CPU costs twice `main`**, most of it style.
  Skipping the bend of wires whose ends moved less than a drawn pixel is the
  first thing to try.
- **A node can cover a name for a moment**: a held node where the others have
  no room left to step aside, a dropped node passing the one it was dropped
  on for about 20 ms, and nodes crossing in the Organize glide.
- **The pull is a gentle sway**, 35 units one hop away on a 250-pixel drag.
  More `reach` or `coupling` would make it read at a glance.
- **A twinkle is a step, not a fade.**
- **The rules in `physics.ts` depend on the order they run in.** A test that
  drags at random and checks every step for folds and new overlaps would
  guard them better than the scenario tests do.
