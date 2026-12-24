# Edit rules in the browser

`infergen edit` serves a page on your machine that shows a ruleset as a graph
of rules and facts. Each change you make on the page edits the `.go` files in
place and leaves comments and other code as they were. You write rule bodies
in your own code editor. The editor is a prototype, so read [Limits](#limits)
before you depend on it.

## Start the editor

Run the command from the ruleset directory:

```sh
go tool infergen edit --rules rules.go --open
```

`--rules`, `--inputs`, `--outputs`, `--out`, and `--config` work as in
[generation](generator.md#flags-and-defaults). The ruleset does not have to
compile, so you can open a broken one and repair it in the page. The editor
writes to the files it opens, so to try it on `ruleset/bonus`, copy it to a
scratch module first, as the
[development guide](../CONTRIBUTING.md#use-a-local-checkout-from-another-module)
describes.

| Flag | Default | Meaning |
| --- | --- | --- |
| `--port` | `0` | Port on `127.0.0.1`. `0` picks a free one. |
| `--open` | `false` | Open the page in the default browser. |
| `--editor` | `code --goto {file}:{line}:{column}` | The command that Edit runs. |

The command prints a URL with a token that is new for each run, and serves
until you press Ctrl+C. Requests without the token are refused, so no other
user or website can drive your editor.

### Choose your code editor

`--editor` is a command template. `{file}` becomes the absolute path, `{line}`
the line, and `{column}` the column. The command runs without a shell, and a
path with spaces stays one argument. Set it with the flag or with
`INFERGEN_EDITOR`. The flag wins.

```sh
go tool infergen edit --rules rules.go --editor "cursor --goto {file}:{line}:{column}"
INFERGEN_EDITOR="zed {file}:{line}" go tool infergen edit --rules rules.go
```

A config file cannot set `--editor` or `--open`. The config file is committed
with the ruleset, so it would run a command for anyone who clicks Edit in a
clone.

## The page

Rules are cards and facts are pills, with wires flowing left to right. Drag
empty canvas or scroll to pan, and pinch or use Ctrl with the wheel to zoom.
Zoomed out, rules stay cards and facts stay pills, and their names stay a
readable size. A name with too little room is shortened with an ellipsis, a
rule's only as a last resort, and a fact with no room at all shows just an
ellipsis. Point at a node for its whole name. Zoomed out furthest, nodes are
small outlines without names.
Every wire is drawn whole, from its source to its target, at every zoom and
while you drag. Wires rest in a quiet grey and take the accent colour when you
point at a wire or one of its nodes. Selecting a rule, fact, or wire opens the inspector. Each change
shows a toast with Undo, and Undo gives back the selection the change took
away. When a change leaves something to finish in the body, the toast says
what, stays until you dismiss it, and offers Edit. A crossed-out signal icon in
the top bar means the page cannot reach the command. Hover over a control for
its name and key.

The page comes in two modes, Corpo and Space. Space mode is dark, with a field
of stars and two faint clouds of colour behind the graph. The stars shift a
little as you pan and zoom. Each node floats on a small cloud of lit dust,
which brightens when you point at the node and more when you select it, and
the pointer lights the part of the nearest wire around it like a flashlight.
Corpo mode is light and still.

The sun and moon switch in the top bar changes the mode with a short eclipse.
You can go on working while it runs, and pressing the switch again turns it
back. If your system asks for reduced motion, the mode changes at once. On
your first visit the page follows your system's light or dark setting, and once
you pick a mode with the switch, the browser remembers it.

## Compose rules

A rule reads a fact by having a parameter named like another rule's result, so
wiring is the same as editing a parameter list. Point at a fact to show the
port on its right edge, then drag from the port onto a rule. While you drag,
the rules that can take the fact get a dashed outline, and a rule that would
refuse it shows why. Dragging a node's body moves the node instead. The
examples come from the bonus ruleset.

**Create a rule.** Drag the Rule tile onto the canvas, click it, or press `N`,
then type a name and press Enter. The editor adds a documented stub at the end
of the first rule file, with one `bool` result named after the rule:
`LoyaltyTopUp` gives `loyaltyTopUp`. The stub returns an error until you write
its body. Dragging a fact's port onto empty canvas does the same and wires the
fact in.

**Create an input.** Drag the Input tile, click it, or press `I`, then type a
name and a type. The editor adds a field to `Inputs`, such as
``LoyaltyMonths uint64 `fact:"loyaltyMonths"` ``.

**Wire a fact.** Drag its port onto a rule, or press `A` on the rule and pick
the fact. The editor appends `name type` to the rule's parameters, such as
`financeRequired bool`, with the type of the fact's producer.

**Add a result.** Drag a rule's port onto empty canvas, or press + beside
Results in the inspector, and name it. Drop the port on a fact nothing
produces to make that fact the rule's result.

**Request an output.** Turn on Requested output in a fact's inspector. This
adds the fact to the `Outputs` struct.

**Delete.** Select a node or wire and press Delete, or use the inspector. A
wire's parameter or result is removed and the body is left alone, so a body
that still uses the name shows a compiler error. A rule loses its declaration
and doc comment. The page asks first only when other rules would lose a fact
they read or a requested output would lose its producer.

**Rename.** Press `F2` or use the inspector. A fact is renamed in its producer,
every reader, their bodies, and its `fact` tag, but the Go field name stays. A
rule is renamed with its doc comment and the references in its package and
tests, not in other packages.

**Edit the requirement.** Click it in the inspector. Enter saves, Shift+Enter
adds a line, and Esc cancels.

**Use the menu.** Right-click a rule, a fact, a wire, empty canvas, or a chip
in the inspector for the actions that apply to it, such as Rename, Copy name,
or Delete. Press Shift+F10 or the menu key to open it for the focused node;
a rule's menu opens beside the rule. On a touch screen, hold a finger on a
node or a wire for half a second. The menu opens clear of your finger and of
the node, and the node or wire is marked but not selected, so the inspector
stays closed until you choose a row. A row that cannot run stays in the menu
with the reason under its name.
Shift+right-click shows the browser's own menu.

## Edit the code

Edit opens a rule at its `func` line in your code editor. Press Edit on the
rule or in its inspector, double-click the rule, or focus it and press Enter.
Edit on a fact opens its field in `Inputs` or `Outputs`, or else the first rule
that produces it. A short toast shows where it opened, such as `bonus.go:29`,
or the error if the command could not start.

Saves from your editor show on the canvas within a quarter of a second. Save
in your editor before you change the same file on the page, or your editor
will warn about the file on its next save.

## Arrange the canvas

Drag a node to move it, or press Alt with an arrow key. Moving a rule also
moves the results stacked under it that only it produces. A new node dropped onto
another lands in the nearest free spot above or below. Organize lays out the
whole graph left to right, keeps the zoom, and offers Undo. The page remembers
your last pan and zoom for each ruleset.

In Space mode the graph has weight. While you drag a node, the whole chain
wired to it leans after it, the nearest nodes most, and a node in its way
steps aside. When you let go, only the node you dragged stays where you put
it. The others swing back to their own places, wobble for about a second, and
come to rest there. A new wire pulls its two ends together for a moment and
sends a spark along itself, and a new node lands with a small ripple. Corpo
mode has none of that: a drag moves only the node you hold. In both modes
Organize glides the graph into its new layout, and a node you let go on top
of another slides straight up or down to the nearest free spot in its column,
so it never covers another node. None of this changes a saved position, and no
node moves once the graph has settled. The sky behind the graph in Space mode
and the dust under the nodes are the only things that move by themselves: some
stars twinkle, now and then a shooting star crosses, and the motes of dust
drift and twinkle. They stop while the tab is hidden or the window is not in
front. If your system asks for reduced motion, the page skips all of it: a drag
moves only the node you hold, Organize jumps, and the sky and the dust are
still.

Positions are saved in `infergo.layout.json` in the directory you run the
command from, one node to a line, so diffs stay small. The page writes nothing
there until you first move a node, use Organize, or add a node. Commit the file
to share an arrangement, or add it to `.gitignore` to keep it to yourself.
Deleting it loses only the arrangement. Moving nodes never changes a Go file and is not in History.

## Undo and history

Undo writes the previous bytes of the Go files back. History, behind the clock
icon, lists every change the editor made to them, and each entry offers
"Undo to here" or "Redo to here". A save from another editor gets an entry marked "Outside",
and older entries for that file can no longer be undone. History ends when you
stop the command.

## Diagnostics and fixes

The compiler checks the ruleset after each change, and the graph keeps working
while the code does not compile. A rule with problems gets a count badge.
Problems and their fix buttons show in the inspector and the Problems popover,
and a fix can be undone like any change.

| Problem | Fixes |
| --- | --- |
| Nothing produces a fact | Rename to a similar fact, add an input, or create a rule |
| A reader's type differs from the producer's | Use the producer's type |
| A dependency cycle | Remove one of the wires |
| A Go type error or a file that does not parse | None. Fix it in your editor |
| A rule no output needs | Request its output, or delete the rule |
| An input nothing reads | Remove the input |

Whenever the ruleset is valid, the editor regenerates the evaluator so the
package keeps compiling. Its mark in the top bar is a warning triangle while an
error keeps the last good one.

## Keys

Press `?` for the full list. On macOS the page shows ⌘ for Ctrl. The canvas
keys work as soon as the page loads.

| Key | Does |
| --- | --- |
| Arrow keys | Move focus: Right and Left along wires, Up and Down to the nearest node |
| `Alt` and an arrow | Move the focused node |
| `Enter` | Edit the focused rule, or select the focused fact |
| `Space` | Select the focused node |
| `W` | Pick up a fact to wire; arrows choose a rule, `Enter` drops |
| `N`, `I` | New rule, new input |
| `A`, `F2`, `Delete` | Add a read, rename, delete |
| `Shift+F10` or the menu key | Open the menu for the focused node, wire, or chip |
| `+`, `-`, `0` | Zoom in, zoom out, fit |
| `/`, `Ctrl+F` | Find |
| `Esc` | Close a form or the inspector, or put a fact down |
| `Ctrl+Z`, `Ctrl+Shift+Z` or `Ctrl+Y` | Undo, redo |

## What gets written

The editor writes only the `--rules` files, the file that declares `Inputs`
and `Outputs`, the generated evaluator, and `infergo.layout.json`. Each write
goes through a temporary file renamed over the original, and symbolic links
are refused.

## Limits

- This is a prototype. Expect rough edges and report them.
- No rule runs in the page, so there are no live values.
- Edit reports a command that cannot start, but not one that starts and fails.
- It has been run only on Linux. It targets Linux and macOS; Windows is
  untested.
