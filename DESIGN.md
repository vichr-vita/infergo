# Design language

This is the visual language of the pages Infergo serves, starting with the rule
editor (`infergen edit`). It is adapted from T3 Code
(`github.com/pingdotgg/t3code`, MIT), read from `apps/web/src/index.css` and
`apps/web/src/components/ui/` at commit `23e5b9aa`. Every token below is a CSS
custom property in `internal/edit/web/src/ui/tokens.css`, which is the source
of truth. Use the tokens and the shared classes, and never write a raw colour,
radius, or font size in a region's stylesheet. How the canvas computes layout,
routing, and labels is in the
[editor page notes](internal/edit/web/README.md#the-page).

## Principles

1. **Calm neutral surfaces.** The page is near-white in Corpo mode and true
   black in Space mode. Colour marks state (selected, error, warning) and the
   one accent.
2. **Icons before words.** A control is an icon with a tooltip unless its
   meaning cannot be drawn. Labels are one or two words. Explanations go in
   tooltips, the inspector, the keys dialog, and the hints in Settings, never
   on the page.
3. **Compact controls.** 28 px controls with 16 px icons. Touch devices get a
   44 px hit area without a larger visible control.
4. **Borders separate, shadows lift.** A 1 px low-contrast border draws every
   edge. Only things that float above the canvas have a shadow.
5. **State is never colour alone.** Every state also changes an icon, a border
   style, a shape, or text.
6. **Still unless touched.** No animation loops. Transitions run once, for
   120 to 200 ms. The canvas answers a hand with springs that come to rest
   within about a second (see [Motion](#motion)), and one-shot effects there
   last up to 640 ms. The switch between Corpo and Space mode is the one long
   transition: an eclipse of about 4.3 s, which the author can work through
   (see [The eclipse](#the-eclipse)).

## Tokens

The page has two modes, Corpo and Space. Corpo mode is the light theme, and
its value in the code and in storage is `light`. Space is the dark theme, with a sky
behind the canvas (see [Space mode](#space-mode)). Its values live under
`:root[data-theme="space"]`, written once. A first visit follows
`prefers-color-scheme` until the author picks a mode. Names match T3 Code's so
its component recipes translate directly.

### Colour

| Token | Corpo | Space | Use |
| --- | --- | --- | --- |
| `--background` | `oklch(99.2% 0 0)` | `#000` | The canvas and the page. |
| `--foreground` | `#18181b` | `#f5f5f5` | Text. |
| `--card` | `#fff` | `#0a0a0a` with 3% `#fff` | Rule nodes, the top bar, the inspector. |
| `--popover` | `#fff` | `#0a0a0a` with 3% `#fff` | Popovers, tooltips, toasts. |
| `--muted` | `#fafafa` | white at 3% | Flat fills: fact pills, inset areas. |
| `--muted-foreground` | `#71717b` | `#a1a1a1` | Secondary text, types, idle icons. |
| `--accent` | `#f4f4f5` | white at 6% | Hover and pressed fill of ghost controls. |
| `--border` | `#e4e4e7` | white at 8% | Every 1 px edge. |
| `--input` | `#d4d4d8` | white at 11% | Edges of fields and outline buttons. |
| `--primary` | `oklch(0.488 0.217 264)` | `oklch(0.571 0.21 264)` | The accent: selection, focus, requested outputs. |
| `--primary-foreground` | `#fff` | `#fff` | Text on `--primary`. |
| `--primary-surface` | `--primary` at 8% | `--primary` at 16% | Fill of a requested output and an aimed drop target. |
| `--primary-ring` | `--primary` at 24% | `--primary` at 32% | The ring around a selected node. |
| `--primary-border` | `--primary` at 32% | `--primary` at 48% | Border of a requested output. |
| `--ring` | `--primary` | `--primary` | Focus ring. |
| `--error-surface`, `--warning-surface`, `--success-surface`, `--info-surface` | the colour at 8% | the colour at 16% | Badge fills, danger hover. |
| `--edge` | `#a1a1aa` | `oklch(0.86 0.07 255)` at 38% | Wires at rest. In Space mode a pale starlight blue. |
| `--canvas-dot` | `#e4e4e7` | white at 9% | The canvas dot grid. Space mode draws no grid. |
| `--star`, `--star-warm`, `--star-cool` | none | `#fff`, `#ffe3c2`, `#c9dcff` | Stars in the sky, mostly `--star`. |
| `--nebula-cool`, `--nebula-warm` | none | `oklch(0.3 0.12 264)` at 42%, `oklch(0.3 0.1 318)` at 30% | The two clouds of colour behind the stars. |
| `--glow` | none | `oklch(0.8 0.08 264)` at 28% | The glow of a node in hand. |
| `--star-glow` | none | `oklch(0.86 0.07 255)` at 50% | The light around a node's star, around its outline at the far zoom, and around a node under the pointer. |
| `--dust-cool`, `--dust-warm` | none | `oklch(0.74 0.11 262)` at 85%, `oklch(0.72 0.11 318)` at 75% | The haze under every node, mostly cool with about one puff in five warm. |
| `--wire-light` | none | `oklch(0.94 0.06 255)` | The core of the light the pointer casts on the nearest wire, and of the wave through the wires. |
| `--overlay` | black at 24% | black at 60% | The page behind a modal dialog. |

The status colours have a base for fills, borders, and dots, and a
foreground for text and icons:

| Tokens | Base, Corpo and Space | Foreground Corpo | Foreground Space | Use |
| --- | --- | --- | --- | --- |
| `--error`, `--error-foreground` | `#fb2c36`; Space mixed with 10% `#fff` | `#c10007` | `#ff6467` | Errors, destructive actions. |
| `--warning`, `--warning-foreground` | `#fe9a00` | `#bb4d00` | `#ffb900` | Warnings, refusals. |
| `--success`, `--success-foreground` | `#00bc7d` | `#007a55` | `#00d492` | The evaluator is current. |
| `--info`, `--info-foreground` | `#2b7fff` | `#1447e6` | `#51a2ff` | Neutral notices. |

Space mode departs from T3 Code's dark theme in one value: `--accent` is 6%
white, not 4%, so a hover shows on black. `--edge` is the canvas's own token,
tuned so wires stay visible but quiet on black.

The mode switch shows both modes at once while it changes, so its colours are
the same in both:

| Tokens | Value | Use |
| --- | --- | --- |
| `--eclipse-track-day`, `--eclipse-edge-day` | `#f4f3f2`, `#d6d2ce` | The track by day. |
| `--eclipse-glass-day`, `--eclipse-glass-day-low`, `--eclipse-bevel-day`, `--eclipse-shadow` | `#f1eeeb`, `#dcd7d2`, `#aaa29b`, `rgb(60 52 45)` at 14% | The glass thumb by day: its fill from top to bottom, its edge, and its shadow. |
| `--eclipse-track-night`, `--eclipse-edge-night` | `#0e0d0c`, `#6f6963` | The track by night. |
| `--eclipse-glass-night`, `--eclipse-glass-night-high`, `--eclipse-idle-night` | `#141311`, `#383430`, `#d8d2cb` | The glass by night, its lit end, and the outline sun beside it. |
| `--eclipse-sun`, `--eclipse-disc` | `#3c342d`, `#14120f` | The sun and the outline moon by day; the dark disc of totality. |
| `--eclipse-gold`, `--eclipse-gold-low`, `--eclipse-gold-deep`, `--eclipse-gold-shimmer` | `#ffeed7`, `#fbd39d`, `#e1ad75`, `#f7c877` | The gilt rays, the ring from its bright to its dim side, the glow, and the shimmer on the moon. |
| `--eclipse-glint`, `--eclipse-moon` | `#fff9ec`, `#fcf7f4` | The glint and the rim's highlights; the moon. |
| `--eclipse-shade` | `#000` | The sheet that dims Space mode at totality. |

### Type

| Token | Value | Use |
| --- | --- | --- |
| `--font-sans` | `-apple-system, BlinkMacSystemFont, "Inter Variable", "Segoe UI", system-ui, sans-serif` | Interface text and rule names. |
| `--font-mono` | `ui-monospace, "SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace` | Code: fact names, types, file paths. |
| `--text-base` | 14 px / 20 px | Inspector body, dialog text. |
| `--text-sm` | 13 px / 18 px | Control labels, toasts. |
| `--text-xs` | 12 px / 16 px | Node names, popover rows, tooltips. |
| `--text-2xs` | 11 px / 16 px | Types, counts, metadata. |
| `--text-3xs` | 10 px / 14 px | Toolbar tile labels, badges. |
| `--text-touch` | 16 px | Fields on touch screens, so iOS does not zoom. |

Weights are 400 for text, 500 for control labels, and 600 for rule names,
headings, and the package name in the top bar. Nothing is heavier than 600 or,
outside touch fields, larger than 14 px.

### Shape, space, and depth

| Token | Value | Use |
| --- | --- | --- |
| `--radius` | 8 px | Controls, rule nodes, panels, popovers. |
| `--radius-sm` | 4 px | Badges, `kbd`, the icon tile inside a rule node. |
| `--radius-md` | 6 px | Compact buttons, fields inside a panel. |
| `--radius-xl` | 12 px | The toolbar, toasts, dialogs. |
| `--radius-full` | 999 px | Fact pills, ports, dots. |
| `--control` | 28 px | Height of buttons and fields. |
| `--control-sm` | 24 px | Controls inside a node or a dense row. |
| `--topbar` | 44 px | Height of the top bar. |
| `--theme-switch` | 36 px | Height of the mode switch; its width is 2.32 times that. |
| `--theme-switch-sm` | 28 px | The same on a window up to 380 px wide. Up to 340 px it is `--control-sm`. |
| `--inspector` | 280 px | Width of the inspector. |
| Spacing | 4, 8, 12, 16, 24 px | Gaps and padding. Nothing else. |
| `--ease` | `cubic-bezier(0.32, 0.72, 0, 1)` | Transitions that move something. |

| Shadow | Corpo | Space | Use |
| --- | --- | --- | --- |
| `--shadow-xs` | `0 1px 2px` 5% | `0 1px 2px` 40% | Nodes, outline buttons. |
| `--shadow-md` | `0 4px 12px -2px` 10%, `0 1px 2px` 6% | `0 6px 16px -4px` 70% | The toolbar, toasts, tooltips. |
| `--shadow-lg` | `0 12px 32px -8px` 18%, `0 2px 4px` 6% | `0 16px 40px -12px` 85% | Popovers, dialogs. |

Shadows are black at the given opacity.

## Components

### Buttons

| Class | Look | Use |
| --- | --- | --- |
| `.btn` | `--control` tall, `--radius`, 13 px, weight 500, transparent 1 px border, 8 px side padding, 6 px gap. | The base of every button. |
| `.btn-ghost` | Transparent, `--muted-foreground` icon. Hover fills `--accent` and darkens the icon. | The default. |
| `.btn-outline` | `--input` border, `--popover` fill, `--shadow-xs`. | The one emphasised action in a group, such as Edit. |
| `.btn-primary` | `--primary` fill, white text. | Confirm in a form. At most one per surface. |
| `.btn-danger` | Ghost with `--error-foreground` text and `--error-surface` on hover and keyboard focus. | Delete. |
| `.btn-icon` | Square, no padding. Needs `aria-label` and `data-tip`. | Icon-only buttons. |
| `.btn-sm` | `--control-sm` tall, `--radius-md`, 12 px. | Inside nodes and rows. |

A pressed toggle (`aria-pressed="true"`) takes the `--accent` fill. A disabled
control is 50% opaque. A press scales the button to 0.97. The focus ring is
2 px of `--ring`, drawn only for `:focus-visible`.

### Fields and small parts

- `.field` is `--control` tall with `--radius`, an `--input` border, a
  `--popover` fill, and 13 px text. Focus turns the border `--ring` and adds
  the ring, and `aria-invalid="true"` uses `--error` for both. Fact names and
  types add `.mono`, and rule names add `.rule-name` (sans, 600).
- `.switch` is an on/off control: a 32 by 18 px `--radius-full` track, `--input`
  when off and `--primary` when on, with a 14 px knob that slides to the
  right. It is a button with `role="switch"` and `aria-checked`.
- `.segmented` is a choice of a few: a row of equal segments in an inset of
  `--muted` with a `--border` edge and `--radius-md`, 2 px of padding, each
  segment 20 px tall with 11 px labels at weight 500 in
  `--muted-foreground`. The chosen one takes the `--accent` fill, a 1 px inset
  `--input` edge, and `--foreground`. Each segment is a label around a
  visually hidden native radio, so the arrow keys move through them and the
  focus ring is the radio's.
- `.badge` is 18 px tall, `--radius-sm`, 11 px, weight 500. `.badge-error`,
  `.badge-warning`, `.badge-success`, and `.badge-info` use the matching
  surface and foreground.
- `.kbd` is 20 px tall, `--radius-sm`, 12 px sans, on a 7% foreground fill.
- `.tooltip` is a `--popover` surface with a border, `--radius-md`,
  `--shadow-md`, 12 px text, and 4 by 8 px padding, optionally ending in a
  `.kbd`.
- `.popover` is a `--popover` surface with a border, `--radius`,
  `--shadow-lg`, and 4 px padding. Its rows are `.menu-row`: 28 px,
  `--radius-md`, `--accent` on hover.
- `.menu` is the context menu: a `.popover` at the pointer, 184 to 320 px
  wide, above the toast and below tooltips. Its rows are `.menu-row` with a
  16 px icon, a label, and the row's key as a 16 px `.kbd` at the right. The
  lit row is the focused one: a pointer entering a row focuses it and fills
  it with `--accent`, and the keyboard fills it with 8% `--foreground` and
  a 1 px inset `--ring`, which the pointer's row never shows. A destructive row comes last, after a separator,
  and takes `--error-surface` and `--error-foreground` while lit. A row
  that cannot run fades its icon, label, and key to 50%, keeps focus, lights
  as a plain row, and gives its reason under the label in 11 px
  `--muted-foreground`. Separators are 1 px of `--border` across the menu.
  A long press selects nothing, so the node or chip the menu is about
  carries `.menu-opener`, a 2 px `--ring` outline, while it is open, and a
  wire is drawn as a selected one, 2 px of `--primary`. A target the menu
  selected keeps only its selection ring. It appears at once. On touch screens rows are
  36 px and keys hide.
- `.toast` is a `--popover` surface with a border, `--radius-xl`,
  `--shadow-md`, and 13 px text. One toast shows at a time, at the bottom
  centre of the canvas, clear of the floating controls, with at most one
  action. On a canvas under 720 px wide it has no room beside the zoom group,
  so it sits above that group and to the right of the toolbar. The exception is a change that leaves something for the author to
  finish: that toast takes the warning icon, shows the remark as a second line
  in `--muted-foreground`, offers Edit and Undo, and stays until dismissed.
- Icons are Lucide at 16 px (14 px in `.btn-sm`) with a 2 px stroke in
  `currentColor`.

## The canvas

The canvas fills the window below the top bar. Its background is
`--background` with 1 px `--canvas-dot` dots every 20 canvas units, which pan
and zoom with the graph. In Space mode the sky takes the dots' place.

### Nodes

A rule and a fact must be told apart at a glance and at any zoom.

| | Rule | Fact |
| --- | --- | --- |
| Shape | Card, `--radius` | Pill, `--radius-full` |
| Height | 36 px | 26 px |
| Width | 120 to 320 px, fitted to the name | 72 to 320 px, fitted to the name and badge |
| Surface | `--card`, `--border`, `--shadow-xs` | `--muted`, `--border`, no shadow |
| Lead | `square-function` on a 20 px `--accent` tile | A 14 px type icon, centred in the round end |
| Name | Sans, 12 px, 600 | Mono, 12 px, 400 |
| Findings | Count badge on the top-left corner, half above the card | Badge after the name |
| Edit | `square-pen` outline button on the top edge near the right end, on hover, focus, and selection | None |

Finding badges and the Edit button never change a rule's width. Only a name
longer than the maximum ends in an ellipsis. A fact's type is spelled in its
tooltip, with its kind added where the spelling does not say it, such as
`Role (string)`; on the node, the lead icon says what kind of Go value the
fact holds. The compiler's check decides the kind, so aliases, generic
instantiations, and other packages' types resolve. Until a check arrives, or
while the package does not type-check, the spelling and the package's own
type declarations stand in, and a type they cannot place gets `circle-dashed`.
A pointer has the kind of what it points to.

| Type kind | Go types | Icon |
| --- | --- | --- |
| Struct | Structs, generic structs, aliases of either | `braces-dots`, `{…}`, drawn here: braces narrower than Lucide's `braces`, with three 2.8-unit dots 4.5 units apart, which stay apart at 14 px on a 1x screen |
| String | `string` and named strings | `type` |
| Number | Integers, floats, complex numbers, named numbers | `hash` |
| Bool | `bool` and named bools | `square-check`: a checkbox reads as yes or no at 14 px, where a toggle reads as an eye |
| Time | `time.Time`, `time.Duration` | `clock` |
| Slice | Slices and arrays | `brackets-lines`, `[≡]`, drawn here: square brackets with 4-unit arms and mitred corners around three 5-unit lines, so at 1x it reads as a list and never as the dots of `{…}` |
| Map | Maps | `key-round` |
| Func | Function types | `lambda` |
| Interface | `any` and interfaces | `shapes`: many concrete types behind one; `*` would read as a Go pointer, and in red as a required field |

The role of a fact never rests on colour alone:

| Fact role | Look |
| --- | --- |
| Input | A 12 px `log-in` role mark at the end of the pill, centred in the round end. No in port. |
| Derived | No role mark. |
| Requested output | A 12 px `flag` role mark; the type icon and mark in `--primary`, `--primary-surface` fill, `--primary-border` border. |
| No producer | Dashed `--error` border, the type icon in `--error-foreground`. |

The inspector's header keeps the role icon (`log-in`, `circle-dot`, `flag`, or
`circle-alert`), and the chips and menu rows that stand for a fact lead with
its type icon, as its pill does. An inspector chip also ends in a 12 px role
mark: `flag` in `--primary` for a requested output, `log-in` in
`--muted-foreground` for an input, and `circle-alert` in `--error-foreground`
for a fact nothing produces or a chip with an error. A derived fact's chip has
none. A rule's read and result chips spell that rule's own declaration, so
their icon and tooltip follow its spelling, and the check's kind fills in only
where the spelling cannot tell. A foldable hub's wire count sits left of an
input's or requested output's role mark.

| Node state | Look |
| --- | --- |
| Hover | Border `--input`, ports appear. |
| Selected | Border `--primary`, 2 px `--primary-ring`. |
| Keyboard focus | The focus ring, offset 2 px. |
| Being moved | `--shadow-md`, cursor `grabbing`. |
| Valid drop target | Dashed `--primary` border. |
| Aimed drop target | Solid `--primary` border, `--primary-surface` fill. |
| Refused drop target | `--warning` border and a short note with the reason. |
| Dimmed by a drag or by Find | Contents at 40%. The surface stays opaque. |
| Current Find match | 2 px dashed `--primary` outline, offset 3 px. |
| Has errors | `--error` border, error count badge. |
| Has warnings only | Warning count badge. |
| Rule no output needs | Dashed border, muted name. Solid while selected. |
| New item being named | Dashed `--primary` border around the name field. |

### Zoom tiers

Nodes never move when the zoom changes. Only what they draw changes, and
zooming out is one look that loses detail gradually, never a second mode.

- **Detail**, from zoom 0.92, draws everything above at its natural size.
- **Overview**, from 0.35 to 0.92, keeps the same cards and pills and stops
  shrinking their text. Rule names hold 11 px on screen, centred, on one line
  or on two broken at a capital, and the card grows to hold them. A fact's
  name holds 10 px inside its own pill, which grows where it has room. Where
  the whole name does not fit, the pill shows a shortened name or none, inputs
  and requested outputs first. A pill with no room for a name keeps its
  detail size and quiet pill look (retaining requested-output tint and finding
  dots), with no ellipsis noise. No two nodes overlap at any zoom, and the
  looks never change while panning.
  Pointing at, focusing, or selecting a fact shows its whole name at once,
  above its neighbours. Doing so to a rule names those of its facts whose
  whole names have room. Parts drop out as they become too small to read or
  press: type icons and role marks, then the icon tile, and below 0.8 the Edit button and the
  finding count, which leaves a small `--error` or `--warning` dot.
- **Shapes**, below 0.35, draws each node as a small outline of itself: its
  own fill and a border kept at 1 px on screen, `--muted-foreground` for a
  rule, `--edge` for a fact, and `--primary` for a requested output and for
  the selected, lit, or aimed node. Text, icons, badges, and Edit hide, and the
  tooltip names the node.

Naming forms, the delete question, and the toolbar's drag ghost are drawn at
screen size at any zoom. The delete question opens beside its node.

### Ports and wires

- A port is an 8 px circle with a `--background` fill and a 1.5 px `--edge`
  border, centred on a node's left edge (in) or right edge (out). Ports show on
  hover, focus, and selection, and always on touch. The out port pulls a wire:
  under the pointer it grows to 12 px, fills with `--primary`, and shows cursor
  `crosshair`. Its hit area is 20 px.
- A wire is a 1.5 px `--edge` line from the source's right edge to the target's
  left edge, with a small arrowhead (only a hint in Space mode, where a wave of
  light shows the direction) and no label. Every wire is one smooth
  curve, with no straight leg ending in a corner: it leaves its port level (or
  straight down or up out of a rule's edge, for a result) and arrives level.
  Forward wires are horizontal S-curves, hubs' wires included, and bend over or
  under a node in their way. A wire into a result stacked under its rule runs
  down a short trunk and turns smoothly into the result, like a branch in a
  tree view. A backward wire sweeps back in one curve when its target lies
  well above or below, else turns round in narrow half turns along a lane
  between or around the two nodes. Wires at rest paint under the nodes and
  never cross the nodes they join.
- Every wire is drawn whole, from port to port, at every zoom and during every
  drag: never cut into ends, never hidden at rest unless the author explicitly
  folds a high-degree hub (6+ fan-out or fan-in). A foldable hub carries a
  corner degree badge (and an inspector header toggle) that hides its resting
  read wires; error/cycle wires stay visible, and hovering, focusing, or
  selecting the hub or a connected node (or tracing a lineage through it)
  immediately unfurls the relevant wires above the nodes. Resting wires
  (including those that run under a node they do not join) paint beneath the
  nodes; only active wires (lit, selected, pointed at, in a selected lineage,
  fresh, in error, or on a cycle) are also drawn above the nodes at 60%, so they
  never disappear under one.
- Multi-file rulesets organize each Go file's rules into coherent vertical
  bands and draw whisper-quiet passive frames (`1 px` `--border`, `10 px` mono
  label in the top-left corner that toggles file scope, plus a collapse button
  beside it) beneath the wires. Any frame that overlaps another file's frame or
  encloses a rule from another file auto-hides, so manual node placement never
  produces broken boxes.
- Collapsing a file in a multi-file ruleset folds its rules and exclusively
  produced derived facts into one 44 px cluster card (`file-code-2` tile, mono
  filename, rule count pill, diagnostic badge if any member has problems, and an
  expand button; double-click also expands). Shared inputs remain outside on the
  left. External wires touching a collapsed cluster group by endpoint pair into
  a single port-to-port wire with a midpoint count pill when multiple edges
  merge, carrying error or cycle styling whenever any member edge does. Dragging
  a cluster card translates every member's saved layout anchor together, and
  selecting, finding, or editing a hidden member auto-expands its cluster.
- Compact results (toolbar toggle `fold-vertical`, shortcut `C`, off by default)
  is a view-only density toggle that folds 1:1 derived facts (neither inputs nor
  requested outputs) into an inline strip of mono chips, each led by its 12 px
  type icon in the chip's round end, inside their producer
  rule card (54 px tall), hiding the produce elbows and routing downstream reads
  from the producer rule's right edge. Clicking a chip opens the Fact inspector
  and hovering highlights that fact; dragging a compact rule carries its folded
  facts' layout anchors unchanged. Compact results, collapsed files, and folded
  hubs persist per ruleset in browser preferences without changing
  `infergo.layout.json`.
- A wire under the pointer, touching the selected node, or touching the hovered
  node is `--primary`, and the
  selected wire is `--primary` at 2 px. A wire on a cycle or with a type
  mismatch is `--error`. While a dragged fact is refused because it would close
  a cycle, that loop is `--warning` at 2 px.
- The wire being pulled is `--primary`, dashed 4 2.

### Motion

In Space mode the canvas has weight. A node's saved position is its anchor,
and the canvas may draw it a little away from that anchor while something is
moving, and a few units away as it floats at rest. Neither ever changes the
saved position.

- In Space mode a dragged node tugs the whole chain wired to it: the nodes
  wired straight to it lean after it by up to about 57 units, theirs by
  less than half that, and so on down. A node leans less where others hold
  it by their wires or stand in its way. The left-to-right order of the
  flow holds throughout. A node in the held one's way steps aside, above or
  below and never sideways, by 100 units at most, where it has room, and
  stays where it has none. No node is pushed or pulled onto another, and
  one that lies under the held node is not pulled at all.
- On release the wires pull no more. Everything but the dragged node swings
  home on its own spring, all in step: past its anchor by a little under
  half of how far it leaned, back, and past again, and it rests exactly on
  its anchor after about a second. The dragged node itself stays exactly
  where it was let go.
- In both modes a node set down on top of another slides to the nearest free
  spot in its own column, straight up or down, however far that is, and that
  is the position saved. It covers no name and keeps its place in the flow.
  The mode never decides where a node ends up.
- While a node is in hand its wires show at half the strength of
  `--primary`, mixed with `--edge`, so the loops a backward wire makes
  around it are quieter than the node.
- A new wire is `--primary` and 4 px for a moment. In Space mode it also
  pulls its two ends together once and carries one spark from its source to
  its target: a 6 px `--foreground` dot in an 18 px `--primary` halo at 35%,
  for 640 ms.
- A placed node fades in. In Space mode it also pops from 80% to 106% to
  full size in 320 ms and sends out one `--primary` ring that fades as it
  grows, for 560 ms, and the nodes within 180 units of it are pushed outward
  once. A pushed node swings alone: it pulls nothing along its wires.
- Organize, its Undo, and the first draw in Space mode glide every node to
  its place with no bounce, all in step, so no wire turns round on the way.
  The glide rests in about 0.4 s in Space mode and 0.3 s in Corpo mode.
  On the first draw in Space mode the graph also fades in over 200 ms as it
  gathers from a wider spread.
- A wire keeps the shape of its route and bends with its two nodes while they
  move; it never changes route in the middle of a motion. The wires of a
  dragged node go around nothing but their own two nodes until it is let go,
  and then every wire takes its route again. Text never moves
  inside its node, and nothing blurs.
- In Corpo mode no node or wire moves at rest. The canvas draws frames only
  while a node is away from its anchor, and every effect on the graph is
  one-shot. The things that move by themselves are Space mode's: the sky, the
  dust under the nodes, and the float of the nodes (see Space mode).
- With `prefers-reduced-motion: reduce` there is none of this: a drag moves
  only the dragged node, Organize jumps, and nothing pops, sparks, or ripples.
- Corpo mode is still. A drag moves only the dragged node. Nothing steps
  aside, sparks, ripples, pops, or is pushed, and the first draw is in place.
  Only Organize, its Undo, and a node sliding off the one it was set down on
  glide.

### Floating controls

The toolbar floats at the left of the canvas, vertically centred: a `--card`
surface with a border, `--radius-xl`, `--shadow-md`, and 4 px padding. It
holds the Rule and Input tiles, a divider, Organize (`workflow`), and Compact
results (`fold-vertical`). A tile is
48 px wide, a miniature rule card or fact pill over a 10 px label, with cursor
`grab`. Dragging one carries a ghost of its naming form with a dashed
`--primary` border. Where it cannot drop, the ghost turns
`--muted-foreground` at 50% and the cursor is `no-drop`.

Zoom in, zoom out, and Fit form a second group at the bottom left, built the
same way. The minimap sits at the bottom right while part of the graph is out
of view: a `--card` surface with a border, `--radius`, and `--shadow-xs`, with
the part in view in `--primary`. All three stay in the part of the canvas the
inspector leaves free and hide rather than sit half covered. The minimap also
hides while the selected or newly made node would lie under it.

## Space mode

Space mode is the dark theme. The graph already reads as a constellation, thin
wires between small bright shapes on black, so the canvas puts a sky behind
it. The sky is a backdrop: a reader notices it and then stops noticing it.

- The sky is a canvas (`.graph-sky`) under the graph that never takes the
  pointer. It replaces the dot grid, which would read as noise among the stars.
  Over it lies `.graph-veil`, black at one part in 255, which nobody can see:
  it keeps the wires and everything else over the sky in one compositor
  layer. Each node is a layer of its own in Space mode, so a node that moves
  is not painted again.
- Its stars are the same on every load. They lie in three depths: many small
  faint ones far away, fewer and brighter ones near. Radii run from about
  0.5 to 1.7 px and opacity from about 25% to 95%. About one star in seven is
  faintly warm (`--star-warm`) or cool (`--star-cool`). A near star of 1.2 px
  or more has a soft halo seven times its radius, in its own colour.
- Behind the stars are two wide, faint clouds of colour, `--nebula-cool` from
  the top left and `--nebula-warm` from the bottom right. They stay fixed to
  the window like a far background and never move.
- Each depth follows a small share of the pan, 3% for the far stars, 8% and
  16% for the nearer ones, and spreads slightly with the zoom, so moving the
  view shows parallax. The sky repeats in tiles larger than the screen, so it
  has no edge.
- The sky is alive, quietly. About one star in seven twinkles, the bright
  ones more often: three times a second about a dozen of them take a new
  brightness, between a quarter and all of their light. A shooting star
  crosses a quarter of the sky in 0.7 s, the first one 7 s after the sky
  comes alive and then one every 22 to 48 s: a 1.2 px line of `--star` that
  fades in and out. No star drifts.
- That, the motes of the dust, the float of the nodes, and the wave through
  the wires are the only motion in the editor that nobody started, and the only exceptions to the
  rule against running animation. Each can be turned down in
  [Settings](#settings). It is kept cheap: a beat draws only the small boxes around the stars that changed, three times a
  second (30 for a shooting star, and only the box around its streak), never
  the whole sky and never at the display's rate. It stands still while the tab is hidden, the
  window has lost the focus, the author is dragging, or the canvas is moving
  nodes, and always under `prefers-reduced-motion: reduce` and in Corpo
  mode. Otherwise it draws only when the view or the mode changes.
- Everything above it is opaque: nodes, the toolbar, the zoom group, the
  minimap, the inspector, popovers, and toasts. No star shows through, and
  text contrast is the same as on black.
- Every node floats on a small cloud of dust: a soft, uneven haze of
  `--dust-cool` with a few `--dust-warm` puffs, reaching about 22 units past
  its edges onto the sky, with a few motes of `--star` and `--star-cool` light
  in it, about 20 units out at most. A node's cloud is the same on every load
  and lies under the wires. It follows its node through a drag and every
  spring, and floats with it. The motes drift a few units on slow loops of 16
  to 30 s and twinkle every 4 to 8 s; they move on the sky's beat, three times
  a second, and stand still whenever the sky does. The haze itself moves only
  with its node. The
  motes hide below zoom 0.5, where they would crowd into noise. Each haze is
  painted once into a small canvas that the compositor moves and fades; the
  motes of all nodes share one canvas over the view, like the stars. What
  costs at rest is how much of the window changes and how often, so the haze
  stays still and the motes take no frame of their own (`graph/dust.ts` has
  the measurements).
- Every node floats, as if nothing held it up. At rest each card wanders 2.4
  to 3.4 units from its anchor along each axis and back, on a loop of 20 to
  30 s that crosses itself (two swings across to three up and down), from a
  phase of its own, so no two cards move in step. A rule and the results
  docked under it float as one. Nothing turns or tilts, the text stays
  sharp enough to read, and the saved position never changes. The card's
  dust floats with it and its wires stay on its ports, each still one smooth
  curve that bends with its two cards as it does in a drag. A card the author is
  working with holds still: selected, pressed or dragged with what it
  carries, being renamed, or at either end of a wire in hand, it eases onto
  its anchor in 0.5 s, and when let go it eases back into its float. The
  float moves only compositor layers, so the page does no style, layout, or
  paint for it between beats; the wires and the dust follow on the sky's
  beat, three times a second, bent to where their cards will be half a beat
  later, so a wire's end is never more than about half a unit off its card.
  The compositor still draws every frame while the cards float, and that
  costs about a fifth of a core at rest (`graph/float.ts` has the
  measurements). While the canvas moves nodes (a drag, the springs, a glide)
  the float holds where it is and goes on from there once they settle, and it
  stands still where the sky does for the page: in a hidden tab or an
  unfocused window. Corpo mode and `prefers-reduced-motion: reduce` have none
  of it. Settings can make the float stepped: the same float, but no loop
  runs, and each beat that bends the wires puts every card where it floats
  then, so the cards, their wires, and their dust move together three times a
  second and the compositor draws a frame only then. A card moves about a
  unit on a beat at most. Settings can also turn the float off.
- A node lights up under the pointer, in keyboard focus, and in hand, and
  more when selected: the pointer gives it an `--input` border and an 18 px
  `--star-glow`, the hand `--glow`, the selection a 22 px `--primary-border`
  shadow around its ring, 28 px under the pointer. Its haze brightens with
  it, to 1.9 times its light at rest and 2.8 times when selected, and spreads
  5 and 11% further, easing there in about 0.2 s (at once under reduced
  motion). A dimmed node's dust fades to 30%, and a node isolated out of a
  lineage loses its dust with it. A node folded into a compact rule or a
  collapsed file takes its dust along. The far zoom keeps its thin ring.
- The pointer lights the nearest wire, like a flashlight held over the canvas.
  Of the wires within 72 screen pixels of it at any zoom, the nearest one
  shows the part of itself inside that disc in light: a 2 px `--wire-light`
  core in an 8 px `--primary` glow, brightest at the pointer and gone at the
  disc's edge. It is a copy of the wire stroked with radial gradients centred
  on the pointer, so a move of the pointer only moves their centre. No other
  wire changes, even where it crosses the disc, and with no wire in reach
  nothing lights. Wires that run together at the nearest point, as the wires
  into a rule's docked results do along their trunk, are one line there and light together. A dimmed
  wire, one faded by a hovered node, and one folded into its hub never
  light; a collapsed file's bundle lights as one wire. It is only a look: it
  changes no selection and takes no pointer events. It shows for a fine pointer over
  the canvas, not over a floating control, and puts itself out while
  anything is dragged, panned, or moving, and when the pointer leaves. It
  fades in and out in 160 ms, at once under reduced motion, where it still
  shows.
- A wave of light runs through the wires, which shows which way the graph
  flows. It leaves the sources (the nodes no wire comes into) along each of
  their wires, and a node that every wire into it has reached sends it on
  along its own, 0.08 s later, a layer at a time, until it has reached the
  last nodes. A new wave starts every 5 s, whether or not the last has
  finished, so a wave that takes longer to cross the graph is joined by the
  next and several are in flight at once; the first starts 1.5 s after the
  sky comes alive. A
  wire takes about 0.65 s to carry it, from 0.4 s for the shortest to 1.6 s
  for the longest (the square root of its length, 0.65 s at 100 units), so
  a wave crosses the bonus ruleset in about 16 s. The wires into a rule's
  docked results carry it at one speed, so it runs down their trunk as one
  light and parts where each turns into its result. The light is the flashlight's, a 2 px
  `--wire-light` core in an 8 px `--primary` glow, 44 units around a point
  that comes out of the source node and goes into the target, at 65% of the
  flashlight's strength so the pointer's light still stands out. A wire
  faded by a selection, Find, or a hovered node carries it at 35%, one on a
  file scope's boundary at 55%, and one faded out of sight or folded into its
  hub not at all; it still runs through them, and through a compact rule or
  a collapsed file, so it never waits for what is not drawn. The cards do not
  light up. The light follows the wires as they bend with the float. It
  moves 30 times a second, only while a wave is in flight (between waves, none runs), and holds with its
  lights out while the canvas moves nodes. That costs about a tenth of a core
  at rest, over waves and the gaps between them together (`graph/wave.ts` has the
  measurements). It stands still where the sky
  does, and Corpo mode and `prefers-reduced-motion: reduce` have none of it.
  The interval between waves, the wave's speed, and how often its lights move are
  settings, and so is the wave itself; the values above are their defaults.
  Since the wave shows the direction, a wire's arrowhead in Space mode is
  only a hint, at 40%.
- The graph is the constellation. At rest every node shows its out port as a
  star: a 5 px `--star-cool` point with a 6 px `--star-glow`, where its wires
  leave it. Under the pointer, on focus, and on selection it grows into the
  port. Touch screens keep the port. At the far zoom, where a node is only an
  outline, the outline has the same glow.

### The eclipse

The switch between Corpo and Space mode is a small eclipse, and the light of
the whole page follows it. The motion was measured on a reference film, and
its keyframes are in `eclipse/timeline.ts`.

- The switch is a glass pill in the top bar, 2.32 times as wide as tall. A
  lozenge thumb holds the icon of the current mode, solid: a sun at the left
  in Corpo mode, a crescent moon at the right in Space mode. The icon of the
  other mode waits at the other end as an outline.
- By night the thumb's rim is a broken hairline. It catches the light at the
  upper left, along the top, and in gold at the lower right, with a hot spot
  where each straight edge meets its curve, and is almost gone between them.
  The rim and the ring are about a pixel wide on an ordinary screen. On a
  screen with finer pixels the ring is 7% of its radius, as in the film.
- **To Space mode, 4.3 s.** The thumb dips under the press and sets off
  slowly. The sun's disc swells to 1.8 times its size, while the outline moon
  fades. At about 1.55 s the rays turn gold from their tips inwards and go
  out, and an uneven gold ring closes around the dark disc. At 2.1 s, with the
  thumb almost still at the middle, one glint flares at the ring's upper
  right. The dark disc then slides off to the upper right at 46° and leaves a
  crescent moon, which cools from gold to white. The thumb speeds up again,
  overshoots by under 1% of the switch's height, and its rim flashes once as
  it lands.
- **To Corpo mode, 4.6 s.** This way has its own keyframes and is not the
  other one played backwards. A gold band runs along the inside of the moon's
  outer edge at the press, from the upper horn to the lower, the dark disc covers the moon again, the glint flares at 2.5 s, and
  the rays grow out of the ring.
- The page's light changes from 0.7 s to 2 s on the way to Space mode, and
  from 2.6 s to 4.1 s on the way back. Darkness closes in from the far corners
  and reaches the switch last; light opens out from the switch. It is one
  smooth gradient as wide as the page, an ellipse around the switch, so no
  edge ever shows. The content does not move, scale, or blur.
- Space mode is dimmed while the sun is covered: to 60% of its light on the
  way there and 44% on the way back. It brightens as the crescent opens.
- The page works all the time. A press on the switch picks the mode at once,
  and the switch says so to a screen reader. The canvas pans, drags, and takes
  keys, in the new mode. The old mode is a still picture on top of it, and
  fades in 200 ms if the author acts on the page while it shows, because it is
  out of date then. A modifier key alone does not count. If a press has turned
  the eclipse round, the picture shows the mode picked last. It then first
  covers the page, in up to 200 ms, and fades once the page under it is back in
  that mode. The page never swings to the other mode and back.
- The switch is always as light as the page shows itself around it, also when
  the picture fades early or a resize ends it. Its gold rays show only in the
  dark.
- Popovers, menus, tooltips, toasts, and dialogs lie over the switch and are
  not dimmed.
- A second press turns the eclipse round from where it is, easing over 240 ms.
  However many presses, the page ends in the mode picked last.
- So that no frame is lost to them, the sky, the dust, the float, and the wave
  stand still until the moon has landed. On the way to Corpo mode the floating
  cards ease to their anchors during the near-stop, before the light returns.
- With `prefers-reduced-motion: reduce`, where the browser has no View
  Transitions API, and when the system changes its own light or dark setting,
  the mode changes at once. A tab that is hidden mid-way finishes at once.
- At rest nothing is left of it: no frame, timer, or layer.

## Top bar and inspector

The top bar is 44 px of `--card` with a 1 px bottom border. On the left are the
package name (14 px, 600) and the file names (12 px mono, muted). On the right,
as ghost icon buttons: Find, the connection indicator (`wifi-off`, only while
the server is unreachable), problems, the evaluator mark, Undo, Redo, History,
the mode switch, Settings (`settings`, the gear), and Keys. The mode switch is
a 36 px glass pill (see [The eclipse](#the-eclipse)), pressed in Space mode;
its tooltip names the mode and the one a press picks: "Corpo mode. Press for
Space mode". Under 720 px the file names hide and an open Find field shrinks,
under 480 px the evaluator hides, and up to 380 px wide the switch is 28 px
tall, up to 340 px 24 px, where the Find field also drops its magnifier. Nothing wraps.

The inspector is a 280 px `--card` panel at the canvas's right edge with a 1 px
left border, shown while something is selected. Under 720 px it is a sheet at
the bottom, at most half the window's height. Its header holds the kind icon (a fact's role icon),
the name, and a close button. The action row follows: Edit as a
`.btn-outline` with `code`, then Rename (`pencil`) and Delete (`trash`). A wire
has Remove (`trash`) and shows its two ends as chips with an `arrow-right`
between them. Sections are separated by 1 px borders, with 11 px headings at
weight 500 in `--muted-foreground`.

## Settings

Settings, the gear in the top bar, opens a `.popover` under it, 300 px wide
(less on a narrow window), like History. It holds the Space mode effects
that cost CPU or GPU while the editor is left alone or the pointer moves, so
an author on a weaker machine can turn them down. Its heading is "Space mode
effects", with a note at its right in Corpo mode ("Off in Corpo mode") and
under reduced motion ("Reduced motion on"): both still win over every
setting. Groups are split by 1 px of `--border`. Each setting has a 12 px
label and, under it, an 11 px `--muted-foreground` hint that says what it
costs next to the others, in words, never in numbers. An effect that is on
or off has a `.switch` at the right of its label; one with more choices has a
`.segmented` row under it. The wave's own choices turn off with the wave. Reset to defaults,
a `.btn-ghost.btn-sm` with `rotate-ccw`, closes the popover's foot. A change
applies at once and is kept in the browser.

| Setting | Choices | Default | Hint |
| --- | --- | --- | --- |
| Floating cards | Off, Stepped, Smooth | Smooth | Smooth costs the most; Stepped about half |
| Wave | on, off | on | Moderate cost |
| Interval | 5 s, 15 s, 30 s, 1 min | 5 s | Longer costs less |
| Speed | 1×, 2×, 4× | 1× | Faster costs less |
| Smoothness | 20, 30, 60 fps | 30 fps | Higher costs more |
| Dust | on, off | on | Moderate while cards float smoothly |
| Twinkling stars | on, off | on | Light |
| Flashlight | on, off | on | Only while the pointer moves |

The defaults are the full show described under [Space mode](#space-mode).
Twinkling stars off stills the stars and the shooting stars; the sky's beat
goes on for what moves on it. The springs, the glow of a node, and the
one-shot effects of a gesture are not settings: they cost only while the
author acts.

## Do not

- No continuously running animation: no pulse, shimmer, spinner, or marching
  dashes. The springs of the canvas stop when the graph is at rest. The one
  exception is Space mode's sky, the dust and float of its nodes, and the
  wave through its wires, which move under the sky's limits. The eclipse runs
  once for each press and ends.
- No gradients, glows, or blur, outside the Space sky, the dust, the glow of
  a node pointed at, selected, or held, the flashlight on a wire, and the
  wave through the wires, all in Space mode, and outside the mode switch and
  its eclipse.
- No full sentences as permanent page text. No hint lines.
- No raw hex colours, pixel radii, or font sizes outside `ui/tokens.css`.
- No horizontal page scroll at any width down to 320 px. The canvas pans inside
  its own box. Everything else wraps or collapses. Do not hide overflow to make
  a layout fit.
- No em dashes in copy.
