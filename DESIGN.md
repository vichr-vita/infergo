# Design language

This is the visual language of the pages Infergo serves, starting with the rule
editor (`infergen edit`). It is adapted from T3 Code
(`github.com/pingdotgg/t3code`, MIT), read from `apps/web/src/index.css` and
`apps/web/src/components/ui/` at commit `23e5b9aa`. The tokens below exist as
CSS custom properties in `internal/edit/web/src/ui/tokens.css`. Use the tokens
and the shared classes. Do not write a raw colour, radius, or font size in a
region's stylesheet.

## Principles

1. **Calm neutral surfaces.** The page is near-white or true black. Colour is
   spent on state (selected, error, warning) and on the one accent.
2. **Icons before words.** A control is an icon with a tooltip unless its
   meaning cannot be drawn. Labels are one or two words. No sentences sit on
   the page permanently. Explanations go in tooltips, the inspector, and the
   keys dialog.
3. **Compact controls.** 28 px controls with 16 px icons on a pointer device.
   Touch devices get a 44 px hit area without a larger visible control.
4. **Borders separate, shadows lift.** A 1 px low-contrast border draws every
   edge. Shadows are only for things that float above the canvas: nodes, the
   toolbar, popovers, toasts.
5. **State is never colour alone.** Every state also changes an icon, a border
   style, a shape, or text.
6. **Still unless touched.** No animation loops. Transitions run once, for
   120 to 200 ms, on hover, selection, and Organize.

## Tokens

The page follows `prefers-color-scheme`. Names match T3 Code's so its component
recipes translate directly.

### Colour

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--background` | `oklch(99.2% 0 0)` | `#000` | The canvas and the page. |
| `--foreground` | `#18181b` | `#f5f5f5` | Text. |
| `--card` | `#fff` | `#0a0a0a` mixed with 3% white | Raised surfaces: rule nodes, the top bar, the inspector. |
| `--popover` | `#fff` | same as `--card` | Popovers, tooltips, toasts, menus. |
| `--muted` | `#fafafa` | white at 3% | Flat fills: fact pills, inset areas. |
| `--muted-foreground` | `#71717b` | `#a1a1a1` | Secondary text, types, idle icons. |
| `--accent` | `#f4f4f5` | white at 6% | Hover and pressed fill of ghost controls. |
| `--border` | `#e4e4e7` | white at 8% | Every 1 px edge. |
| `--input` | `#d4d4d8` | white at 11% | Edges of fields and outline buttons. |
| `--primary` | `oklch(0.488 0.217 264)` | `oklch(0.571 0.21 264)` | The accent: selection, focus, the pending wire, requested outputs. |
| `--primary-foreground` | `#fff` | `#fff` | Text on `--primary`. |
| `--ring` | `--primary` | `--primary` | Focus ring. |
| `--error`, `--error-foreground`, `--error-surface` | red 500, red 700, 8% | red 500 lightened, red 400, 16% | Errors and destructive actions. |
| `--warning`, `--warning-foreground`, `--warning-surface` | amber 500, amber 700, 8% | amber 500, amber 400, 16% | Warnings and refusals. |
| `--success`, `--success-foreground` | emerald 500, emerald 700 | emerald 500, emerald 400 | The evaluator is current. |
| `--edge` | `#a1a1aa` | white at 40% | Wires at rest. |
| `--canvas-dot` | `#e4e4e7` | white at 9% | The canvas dot grid. |
| `--edge-far` | `--muted-foreground` | white at 60% | Wires below zoom 0.35, where `--edge` would fade into the dot grid. |
| `--shape-rule` | `--foreground` at 30% over `--card` | `--foreground` at 58% over `--card` | A rule as a plain shape below zoom 0.35. |
| `--shape-fact` | `--muted-foreground` at 30% over `--background` | `--muted-foreground` at 36% over `--background` | A fact as a plain shape. |
| `--shape-output` | `--primary` at 40% over `--background` | `--primary` at 75% over `--background` | A requested output as a plain shape. |

Dark mode deviates from T3 Code in one value: `--accent` is 6% white, not 4%,
because a 28 px icon button on a black canvas needs a visible hover. `--edge`
is the canvas's own token; at 40% white a wire at rest reads on the black
canvas about as well as `#a1a1aa` does on the light one. The shape fills are
lighter in dark mode than a straight translation would give, so rules and facts
stay plainly visible on black, and rules stay lighter than facts.

### Type

| Token | Value | Use |
| --- | --- | --- |
| `--font-sans` | `-apple-system, BlinkMacSystemFont, "Inter Variable", "Segoe UI", system-ui, sans-serif` | All interface text, and rule names at weight 600 wherever they appear: the canvas, the inspector title, chips, and the rule's name fields. |
| `--font-mono` | `ui-monospace, "SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace` | Code: fact names, types, file paths. |
| `--text-base` | 14 px / 20 px | Inspector body, dialog text. |
| `--text-sm` | 13 px / 18 px | Control labels, toasts. |
| `--text-xs` | 12 px / 16 px | Node names, popover rows, tooltips. |
| `--text-2xs` | 11 px / 16 px | Types, counts, metadata. |
| `--text-3xs` | 10 px / 14 px | Toolbar tile labels, badges. |

Weights are 400 for text, 500 for control labels, 600 for rule names and
headings. There is no weight above 600 and no text above 14 px except the
package name in the top bar (14 px, 600).

### Shape and space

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
| `--inspector` | 280 px | Width of the inspector. |
| Spacing | 4, 8, 12, 16, 24 px | Gaps and padding. Nothing else. |

Shadows: `--shadow-xs` (`0 1px 2px` at 5% black) on nodes and outline buttons,
`--shadow-md` on the toolbar and toasts, `--shadow-lg` on popovers and dialogs.
Dark mode uses the same offsets at higher opacity, and floating surfaces rely
on their border there.

## Components

### Buttons

| Class | Look | Use |
| --- | --- | --- |
| `.btn` | Base: `--control` tall, `--radius`, 13 px, weight 500, 1 px transparent border, 8 px horizontal padding, 6 px gap. | Never alone. |
| `.btn-ghost` | Transparent. Hover fills `--accent`. Icon in `--muted-foreground`, full `--foreground` on hover. | The default. Top bar and toolbar. |
| `.btn-outline` | `--input` border, `--popover` fill, `--shadow-xs`. | The one emphasised action in a group, such as Edit in the inspector. |
| `.btn-primary` | `--primary` fill, white text. | Confirm in a form. At most one per surface. |
| `.btn-danger` | Ghost with `--error-foreground` text and the `--error-surface` fill on hover and keyboard focus. | Delete, in the inspector's action row and in the delete question. |
| `.btn-icon` | Square, `--control` by `--control`, no padding. | Icon-only buttons. Always has `aria-label` and `data-tip`. |
| `.btn-sm` | `--control-sm` tall, `--radius-md`, 12 px. | Inside nodes and rows. |

Pressed toggles (`aria-pressed="true"`) take the `--accent` fill and
`--foreground` colour. Disabled controls are 50% opaque and ignore the pointer.
A press scales the button to 0.97. The focus ring is 2 px of `--ring`, drawn
only for `:focus-visible`.

### Fields

`.field` is `--control` tall with `--radius`, an `--input` border, a `--popover`
fill, and 13 px text. Focus swaps the border for `--ring` and adds the ring. An
invalid field (`aria-invalid="true"`) uses `--error` for both. Placeholders are
`--muted-foreground`. Fact name and type fields add `.mono`; a rule name field adds `.rule-name` (sans, 600).

### Small parts

- `.badge` is 18 px tall, `--radius-sm`, 11 px, weight 500. Variants
  `.badge-error`, `.badge-warning`, `.badge-success`, and `.badge-info` use the
  matching `-surface` fill and `-foreground` text.
- `.kbd` is 20 px tall, `--radius-sm`, 12 px sans, a 7% foreground fill.
- `.tooltip` is a `--popover` surface with a border, `--radius-md`,
  `--shadow-md`, 12 px text, and 4 by 8 px padding. It may end with a `.kbd`.
  A control asks for one with `data-tip="Undo"` and optionally
  `data-tip-kbd="Ctrl Z"`. It opens below the control, or above it with
  `data-tip-side="above"`, which a rule's Edit button uses so the tooltip
  stays off the name.
- `.popover` is a `--popover` surface with a border, `--radius`, `--shadow-lg`,
  and 4 px padding. Rows inside are `.menu-row`: 28 px, `--radius-md`, hover
  `--accent`.
- `.toast` is a `--popover` surface with a border, `--radius-xl`,
  `--shadow-md`, 13 px text, and at most one action. Toasts appear at the
  bottom centre of the canvas, one at a time, and leave after 6 seconds or on
  the next one. A receipt shows its label only; a note that comes with it
  sits behind a 14 px `info` icon after the label, in its tooltip. The toast
  is at most 480 px wide and keeps 202 px clear at both sides where the
  minimap can show, so it never runs into the minimap or the zoom group; a
  longer label ends in an ellipsis and is whole in a tooltip.
  After Edit, a toast confirms where the code editor opened with the
  `square-arrow-out-up-right` icon and `file:line` in mono, no other words,
  and leaves after 2 seconds. Pressing Edit again restarts its timer.
- Icons are Lucide, drawn at 16 px (14 px in `.btn-sm`) with a 2 px stroke in
  `currentColor`. Get one with `icon('undo-2')` from `src/icons.ts`.

## The canvas

The canvas fills the window below the top bar. Its background is
`--background` with a dot grid: 1 px dots of `--canvas-dot` every 20 canvas
units, which pan and zoom with the graph.

### Rule nodes and fact nodes

A rule and a fact must be told apart at a glance and at any zoom.

| | Rule | Fact |
| --- | --- | --- |
| Shape | Card, `--radius` (8 px) | Pill, `--radius-full` |
| Height | 36 px | 26 px |
| Surface | `--card`, 1 px `--border`, `--shadow-xs` | `--muted`, 1 px `--border`, no shadow |
| Lead | A 20 px tile, `--radius-sm`, `--accent` fill, with the `square-function` icon, findings or not | A 14 px icon, no tile: `log-in` for an input, `circle-dot` for a derived fact, `flag` for a requested output |
| Name | Sans, 12 px, weight 600 | Mono, 12 px, weight 400 |
| Second text | None | None. The type is in the tooltip and the inspector |
| Trailing | Nothing. The Edit button (`.btn-outline.btn-icon.btn-sm`, `square-pen`) sits on the card's top edge near its right end, half above the card and clear of the name, on hover, focus, and selection (on touch, selection) | Problem badge when it has findings |
| Findings | A `.badge` with the count on the card's top-left corner, half above it, in the `.badge-error` or `.badge-warning` colours over the card's surface. It takes no width and stays clear of the Edit button | The problem badge after the name |
| Width | Fits the whole name, 120 to 320 px, and never changes when a finding appears or the pointer arrives. Only a longer name gets an ellipsis | Fits the whole name, 72 to 320 px, plus the badge while there is one. Only a longer name gets an ellipsis |

Fact kinds:

- **Input.** `log-in` icon. Plain pill.
- **Derived.** `circle-dot` icon. Plain pill.
- **Requested output.** `flag` icon. `--primary` at 8% (16% in dark mode) as
  the fill, `--primary` at 32% as the border, and the icon in `--primary`.
- **No producer.** A dashed `--error` border and the `circle-alert` icon.

Node states:

| State | Look |
| --- | --- |
| Hover | Border `--input`. Ports appear. |
| Selected | Border `--primary` and a 2 px ring of `--primary` at 24%. |
| Keyboard focus | The focus ring, offset 2 px. The canvas itself shows an inset ring only while it holds the tab stop, when it has no node. |
| Being moved | `--shadow-md`, cursor `grabbing`. The results docked under a moved rule move with it and look the same. |
| Valid drop target while a wire is pulled | Border `--primary`, dashed. |
| Aimed drop target | Border `--primary`, solid, fill `--primary` at 8%. |
| Refused drop target | Border `--warning`, and a tooltip with the reason. |
| Out of play while a wire is pulled, or filtered out by Find | 40% opaque. |
| Current Find match | A 2 px dashed `--primary` outline, offset 3 px. |
| Has errors | Border `--error`, the count badge in `.badge-error` colours. |
| Has warnings only | The count badge in `.badge-warning` colours; the border stays. |
| Rule no output needs | Dashed border, name in `--muted-foreground`. Selected, the border is solid under the ring. |
| Placeholder for a new item | Dashed `--primary` border, holds the name field. |

### Zoom tiers

Nothing moves between tiers; only what a node draws changes. Each tier starts
where its text can be read.

- **Detail**, at zoom 0.8 and above: everything above. At 0.8 a 12 px name is
  9.6 px on screen, the smallest a name may be.
- **Overview**, from 0.35 to 0.8, is a working view at a smaller scale. Each
  rule name is drawn at 11 px on screen whatever the zoom, whole, weight 600,
  on at most two lines broken at a camel-case hump, in the card grown to hold
  it: the card's surface, border, and state from its top-left corner, at least
  the card's size. It covers the left part of the result stacked under it,
  which shows to its right, where its wire leaves. Borders stay 1 px on screen,
  rules in `--input`. Facts are bare pills: derived ones filled with
  `--muted-foreground` at 22%, inputs hollow with an `--edge` border, requested
  outputs `--primary` at 40% with their border. Ports work as in detail, at
  their detail size on screen. A fact shows its name on a plate at once, with
  no tooltip delay, while it is hovered, focused, selected, held, under a
  pulled wire, or a Find match, and while a rule it is wired to is hovered,
  focused, or selected; that rule's wires go to full strength and it paints
  above the plates. The plate is a pill at 11 px on screen, `--card` with an
  `--input` border and `--shadow-xs`, above the other nodes. It ends at the
  fact's out port, covering the pill; the plate of a result of that rule, or of
  a stacked result, starts just after the port instead, so a rule's reads and
  results are named away from it. The rule hovered last keeps its facts named
  while the pointer moves on to one of them, and leaving every node keeps the
  names for 250 ms, so nothing flickers between a rule and its facts. At rest
  a fact is also named wherever its plate fits, as a map places its labels:
  inputs first, then requested outputs, then facts away from their producer,
  then docked results, each on its usual side or else the other, and only
  where the plate stays on screen and covers no rule's grown card, no other
  pill or plate, and no floating control. These plates are quieter: a
  `--border` border, `--muted-foreground` text, no shadow, so the rule names
  lead. They are placed again once the zoom, the view, or the nodes settle,
  never during a gesture. A rule's out port sits on its grown card's right
  edge, clear of the name. The Edit
  button and counts hide; a rule with findings keeps an 8 px dot on its
  top-right corner, `--error` or `--warning`, and errors keep the red border.
- **Shapes**, below 0.35: names would collide, so nodes become plain
  shapes. The name, icon, badge, and Edit button hide, and the fill carries
  the kind: rules `--shape-rule`, facts `--shape-fact`, requested outputs
  `--shape-output`, and the selected node solid `--primary`. Wires take
  `--edge-far`. Tooltips add the node's name.

A naming form (new rule, new input, new result, rename) and the delete
question are drawn at screen size at any zoom and never move the view. A new
node's form opens where it was dropped, a rename over its node, each kept
inside the part of the canvas the inspector leaves free, and the node appears
where it was dropped.

### Ports and wires

- A port is an 8 px circle on the middle of a node's left edge (in) or right
  edge (out), `--background` fill, 1.5 px `--edge` border, the same size on
  screen in the overview tier. Ports show on hover, focus, and selection, and
  always on touch. The out port of a fact and of a
  rule is the wire handle. It grows to 12 px and turns `--primary` under the
  pointer, with cursor `crosshair`. Its hit area is 20 px.
- A wire is a 1.5 px solid curve in `--edge` from the source's right edge to
  the target's left edge, a horizontal cubic Bézier with a small arrowhead at
  the target. Wires have no labels. They paint under the nodes, and every
  node surface is opaque, dimmed ones too, so a wire never shows through.
- A wire into a result stacked under its rule (or over it) is an elbow, like
  a branch in a tree view: down the trunk 6 units in from the rule's left
  edge, then right into the result's in port.
- A forward wire whose curve would pass through a node it does not connect
  bends above or below that node instead, up or down to a level lane 16 units
  clear of it, along the lane, and back into the port, but only when the bend
  is clean: at least 12 units from every node it does not connect and from
  every other rule's elbow trunk along its whole length, so it never runs along
  a card's edge or a trunk, and at most 1.35 times as long as the plain curve.
  Otherwise the plain curve stays, and the wire rests as its two ends.
- A wire whose path is longer than 480 units (about two steps), or that runs
  under a node it does not connect, rests as its two ends: its stretch within
  32 units of each port (at least 16 px on screen) and the arrowhead, and
  nothing between, so it says where it leaves and arrives without a line
  across the graph or through a node. Only its ends take the pointer. It is
  whole, and can be clicked all along, while either end node is hovered,
  focused, selected, or lit, while the pointer is on one of its ends, while it
  is selected, and always when it is on a cycle or in error.
- The arrowhead has a 1.5 px outline in its own colour, so it stays visible
  however far the canvas is zoomed out.
- A wire into a result that sits below, above, or left of its rule but is not
  docked leaves the rule's bottom (or top) edge at the trunk, runs through the
  gap between the two (16 units below or above both when the result sits
  beside the rule), and enters the in port from the left. It never crosses
  the nodes it joins.
- Any other wire whose target sits left of its source leaves the out port to the
  right, turns with 8 px rounded corners, runs through the gap between the two
  nodes when one is stacked above the other, else 16 units above or below both,
  and enters the in port from the left. It never crosses the nodes it joins.
  When that lane would pass under another node, the lane moves above or below
  the nodes in the way, 16 units clear, as long as the route stays 12 units
  from every node and at most 1.6 times as long; otherwise it rests as its two
  ends.
- A wire touching the selected node, or carrying the hovered fact, is
  `--primary`. The selected wire is `--primary` at 2 px. A wire on a cycle or
  with a type mismatch is `--error`.
- The wire being pulled is `--primary`, dashed 4 2, from the port to the
  pointer.

### Toolbar

The toolbar floats at the left of the canvas, vertically centred: a `--card`
surface with a border, `--radius-xl`, `--shadow-md`, and 4 px padding. It holds
the two things that can be dragged onto the canvas, then a divider, then
Organize.

- The **Rule** tile shows a miniature rule card, and the **Input** tile a
  miniature fact pill, each over a 10 px label. A tile is 48 px wide, has
  cursor `grab`, and fills with `--accent` on hover.
- Dragging a tile carries a ghost of the naming form it opens, at screen size
  at any zoom: the kind's icon and the name field's placeholder in the card or
  pill shape with a dashed `--primary` border. Over the toolbar or off the
  canvas it cannot drop: the border turns `--muted-foreground`, it fades to
  50%, and the cursor is `no-drop`. Released on the canvas, the form opens
  exactly where the ghost was.
- **Organize** is a `.btn-icon.btn-ghost` with the `workflow` icon and the
  tooltip "Organize". It lays the graph out left to right. A rule and the
  facts it produces are one unit: the card, with its results stacked under it,
  indented 16 units and 6 apart. The gaps in canvas units are 40 between a
  fact and a rule that reads it, 16 between units stacked in a column, and 12
  of clear space between units packed side by side. An input moves right
  until it sits just before its first reader. A rule nothing reads sits one
  step after the last thing it reads, unless it produces a requested output:
  those end the flow together in the last column. A result that arrives later
  (from the inspector or the code editor) goes under its rule, below its
  other results; one pulled out of a rule's port goes where it was dropped, or
  to the nearest free spot above or below when that is on a node.

Zoom in, zoom out, and Fit sit in a second floating group at the bottom left,
built the same way.

Both groups and the minimap stay in the part of the canvas the inspector sheet
leaves free. When that part is short, the toolbar moves to its top, then the
zoom group hides, then the toolbar hides, so no control is ever half covered.

Moving a rule, by dragging it or with Alt and an arrow key, also moves the
results docked under or over it that only it produces, so the unit keeps its
shape; dragging a result moves only that result.

### The view

The first view is a working view. It is Fit when Fit's zoom is in the detail
tier, so every name can be read and every port hit. Otherwise it is Actual
size at the graph's left end, where the flow starts, centred on the graph's
height when that fits, else on the band of that left part that holds the most
nodes; the minimap shows the rest. Fit (the button and `0`) shows everything.
The last pan and zoom are remembered per ruleset in the browser and come back
on reload while they still show at least one node.

Organize keeps the zoom. The selected node, or else the node nearest the middle
of the view, stays at its spot on screen while the others move around it; with
no node in view, the first view follows. Its Undo puts back the positions and
the view from before.

### Minimap

The minimap sits at the bottom right of the canvas while part of the graph is
out of view and the canvas is at least 720 px wide. It is 180 px wide and 48 to
100 px tall: a `--card` surface with a border, `--radius`, and `--shadow-xs`.
Every node is a small rectangle, rules in `--foreground` and facts in
`--muted-foreground`, both at 55%, the selected node in `--primary`. The part
in view is a `--primary` outline over a `--primary` tint. A press or drag in it
pans the view there. It takes no focus: the arrow keys and Fit are the
keyboard path.

### Top bar

44 px, `--card`, 1 px bottom border. Left: the package name (14 px, 600) and
the file names (12 px mono, muted, hidden under 720 px). Right, as ghost icon
buttons with tooltips: Find, the problems badge, the evaluator dot, Undo, Redo,
History, Keys. Find opens a field in place with the match count at its
right end (`3/7`, or `0`). Under 480 px the file names and the
evaluator dot hide, and nothing wraps to a second row.

### Inspector

A 280 px `--card` panel at the right edge of the canvas with a 1 px left
border, shown while a rule, fact, or wire is selected. Under 720 px it is a
sheet at the bottom of the window, at most 50% of the height. It has a header
(kind icon, name, close button), then the action row: Edit as a `.btn-outline`
with the `code` icon, then Rename (`pencil`) and Delete (`trash`) as icon
buttons, the same in the rule and the fact view. Short sections follow,
separated by 1 px borders.
Section headings are 11 px, weight 500, `--muted-foreground`.

The wire view's header is the `arrow-right` icon, Read or Result, and the
fact's type in mono. Its action row holds Remove (`trash`). Below it the two
ends sit as chips in flow order, fact then rule for a read and rule then fact
for a result, with an `arrow-right` icon between them; when they do not fit on
one line, the arrow and the second chip wrap together. A chip selects its
node. The wire's findings (a type mismatch, a cycle, a second producer, a
missing producer) follow in a Problems section, as in the other views.

### Deleting

A delete, from the canvas or the inspector, asks first only when more than
the node goes with it (rules left reading a fact nobody produces, or a
requested output left without a producer), with focus on Keep, and otherwise
deletes at once, because Undo brings it back. On the canvas the question opens
beside the node, right of it or else left, never over it. After a delete,
focus moves to the nearest node the deleted one was wired to, else the
nearest node.

## Do not

- No continuously running animation: no pulse, shimmer, spinner, or marching
  dashes.
- No gradients, glows, or blur.
- No full sentences as permanent page text. No hint lines.
- No raw hex colours, pixel radii, or font sizes outside `ui/tokens.css`.
- No horizontal page scroll at any width down to 320 px. The canvas pans inside
  its own box. Everything else wraps or collapses. Do not hide overflow to make
  a layout fit.
- No em dashes in copy.
