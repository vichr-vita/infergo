# Edit rules in the browser

`infergen edit` serves a page on your machine that shows a ruleset as a graph
of rules and facts, flowing left to right. Each gesture on the canvas edits the
`.go` files in place, and comments and untouched code stay as they were. The Go
files are the only source of truth. Node positions live in a separate layout
file, and you write rule bodies in your own code editor. The editor is a
prototype: read [Limits](#limits) before you depend on it.

## Start the editor

Run the command from the ruleset directory:

```sh
go tool infergen edit --rules rules.go --open
```

`--rules`, `--inputs`, `--outputs`, `--out`, and `--config` work as in
[generation](generator.md#flags-and-defaults), from the same flags, `INFERGEN_*`
variables, and config file. The ruleset does not have to compile, so you can
open a broken one and repair it in the page. To try the editor on
`ruleset/bonus`, copy it to a scratch module first, as the
[development guide](../CONTRIBUTING.md#use-a-local-checkout-from-another-module)
describes, because the editor writes to the files it opens.

| Flag | Default | Meaning |
| --- | --- | --- |
| `--port` | `0` | Port on `127.0.0.1`. `0` picks a free one. A taken port is an error. |
| `--open` | `false` | Open the URL in the default browser. Command line only. |
| `--editor` | `code --goto {file}:{line}:{column}` | The command that Edit runs. |

The command prints a URL such as
`http://127.0.0.1:36339/?token=F2ICLDJ3OZKMZVMZQAKULAESHW` and serves on
`127.0.0.1` only until you press Ctrl+C. The token is new for each run, and a
request without it gets a 401 response, so no other user or website can drive
your editor.

### Choose your code editor

`--editor` is a command template. `{file}` becomes the absolute path, `{line}`
the line, and `{column}` the column. The template is split on spaces before the
placeholders are filled and runs without a shell, so a path with spaces stays
one argument. Set it with the flag or with `INFERGEN_EDITOR`; the flag wins:

```sh
go tool infergen edit --rules rules.go --editor "cursor --goto {file}:{line}:{column}"
INFERGEN_EDITOR="zed {file}:{line}" go tool infergen edit --rules rules.go
```

A config file cannot set the editor command or `--open`, because it is committed
with the ruleset and would run a command for anyone who clicks Edit in a clone.

## The page

| Part | What it does |
| --- | --- |
| Canvas | Fills the window. Every rule and every fact is a node, and wires run from left to right. Drag empty canvas or scroll to pan. Pinch, or Ctrl with the wheel, zooms at the pointer. Zoomed out, rule names stay the same size on screen. A fact shows its name while you point at it or at a rule wired to it, and its port still pulls wires. Zoomed out further, every node is a plain shape. |
| Rule node | A card with a function icon and the name in bold. A badge on its top-left corner counts its problems. Its Edit button shows on the card's top edge on hover, focus, and selection. |
| Fact node | A pill. Its icon tells the kind: an arrow into a box for an input, a dot in a circle for a derived fact, a flag in the accent colour for a requested output. A fact nothing produces has a dashed red border and an alert icon. |
| Toolbar | At the left: the Rule tile, the Input tile, and Organize. Zoom out, zoom in, and Fit sit at the bottom left. |
| Top bar | The package and file names, Find, the problems button, the evaluator mark, Undo, Redo, History, and the keys dialog. A crossed-out signal icon shows while the server cannot be reached. |
| Inspector | A panel at the right while a rule, fact, or wire is selected; a sheet at the bottom on screens narrower than 720 px. Click empty canvas to close it. |
| Toasts | One at a time at the bottom centre: the newest change with Undo, a refusal, or an error. A toast leaves after six seconds or on the next one. |

The rule and fact inspectors start with Edit, Rename, and Delete, then a rule's
file and line, requirement, problems, reads, and results, or a fact's type,
Requested output switch, problems, producers, and readers. A wire's inspector
shows Remove, the fact and the rule it joins in flow order, the fact's type,
and the wire's problems. A chip selects its node. Hover over a control for its
name and key.

## Compose rules

A rule reads a fact by having a parameter named like another rule's result, so
wiring is the same as editing a parameter list. Hover over a fact to show the
port on its right edge, then drag from the port onto a rule. While you drag,
rules that can take the fact get a dashed outline and the rest dim, and a rule
that would refuse shows the reason above it. A rule cannot take a fact it
already reads or produces, or whose producer depends on it, such as one that
would close a cycle. A press on a node's body moves the node instead. Each
gesture writes this, with examples from the bonus ruleset:

| Gesture | What it writes |
| --- | --- |
| Drag the Rule tile onto the canvas, click it, or press `N`, then type a name and press Enter | A documented stub at the end of the first rule file. Its one result is a `bool` named after the rule with a lower-case first letter: `LoyaltyTopUp` gives `loyaltyTopUp`. The stub returns an error until you write its body. |
| Drag the Input tile onto the canvas, click it, or press `I`, then type a name and a type | A field with a `fact` tag in the `Inputs` struct. The field name is the fact name with a capital first letter, as in ``LoyaltyMonths uint64 `fact:"loyaltyMonths"` ``. |
| Drag a fact's port onto a rule | Appends `name type` to the rule's parameter list, as in `financeRequired bool`. The type is copied from the fact's producer. |
| Drag a fact's port onto empty canvas | A new rule, as with the Rule tile, that reads the fact. The stub goes after the fact's producer. |
| Drag a rule's port onto empty canvas, or press + beside Results in the inspector | Opens a name and type field, then appends `name type` to the rule's result list. |
| Drag a rule's port onto a fact that nothing produces | Appends that fact to the rule's results with the type its readers use. |
| Select a wire and press Delete, or press Remove in its inspector | Removes that parameter or result. The body is left alone. If the body still uses the name, the compiler's error appears on the rule. |
| Delete on a rule, or in its inspector | Removes the doc comment and the declaration. Asks first only when another rule reads its result or a requested output would lose its producer. |
| Delete on an input, or Remove in its inspector | Removes that field from `Inputs`. |
| `F2` on a fact, or Rename in its inspector | Renames the result in its producer, the parameter in every reader, each use inside those bodies, and the `fact` tag in `Inputs` or `Outputs`. The Go field name does not change. |
| `F2` on a rule, or Rename in its inspector | Renames the function, the first word of its doc comment, and the references in the package and its tests. Callers in other packages are not updated, and the toast's info icon says so. |
| Click the requirement in the inspector | Rewrites the doc comment, wrapped at 80 columns. Enter saves, Shift+Enter adds a line, Esc cancels. |
| `A` on a rule, or + beside Reads in its inspector | Opens a list of every fact; facts that cannot be wired are disabled with the reason. Choosing one adds the read. |
| The Requested output switch | Adds or removes a field with a `fact` tag in the `Outputs` struct. |
| A fix button | Applies the fix it names. See [Diagnostics and fixes](#diagnostics-and-fixes). |

## Arrange the canvas

Drag a node's body to move it, or press Alt with an arrow key. Dragging near
the edge of the canvas pans it. Moving a rule also moves the results stacked
under it that only it produces; drag a result on its own to take it out of the
stack. Organize in the toolbar lays the whole graph out again, left to right,
with each rule's results stacked under it. It keeps the zoom, and the selected
node, or else the node nearest the middle, stays where it is on screen. Its
toast has Undo, which puts every node and the view back.
A rule whose results nothing reads goes one step after
the facts it reads, unless it produces a requested output: those end the flow
together at the right.

The page opens on the whole graph when every name can be read that way. A
larger graph opens at actual size at its left end, where the flow starts, and
the minimap shows the rest. Fit shows the whole graph. The page remembers where
you last panned and zoomed for each ruleset and opens there next time.

Positions are saved in `infergo.layout.json` in the directory you run the
command from. It holds each node's top-left corner keyed by kind and name, such
as `"rule:FinalBonus": {"x":920,"y":310}`, one node to a line with the keys
sorted, so a diff stays small.

Without the file the page lays the graph out itself and writes nothing until
the first move, Organize, or new node. After that, new nodes from the page or
your IDE are placed and saved, and renamed nodes keep their place. Commit the
file to share an arrangement, or add it to `.gitignore` to keep it to yourself;
deleting it loses only the arrangement. If it cannot be read, a toast says so
and the page saves no positions that session. Moving a node never changes a Go
file and is not in History.

## Edit the code

To open a rule in your code editor at its `func` line, press Edit on the rule
node or in its inspector, double-click the rule, or focus it and press Enter.
Edit on a fact opens its field in `Inputs` or `Outputs`, or else the first rule
that produces it. A short toast with the file and line, such as `bonus.go:29`,
confirms where it opened. If the command cannot start, a toast shows the error.

Saves from your editor appear on the canvas within a quarter of a second, and a
gesture is resolved against the file as it is when you drop. Save in your
editor before you edit on the canvas: if it holds unsaved changes to a file the
page writes, it warns on its next save.

## Keys

Press `?` for the list. On macOS the page shows ⌘ for Ctrl. The canvas has one
tab stop, and its keys also work after the page loads, before you click.

| Key | Does |
| --- | --- |
| Arrow keys | Move along a wire: Right to what the node flows into, Left to what flows into it. Up and Down move to the nearest node that way |
| `Alt` and an arrow key | Move the focused node |
| `Enter` | Open the focused rule in the code editor, or select the focused fact |
| `Space` | Select the focused node |
| `W` | Pick up the focused fact, or the focused rule's first result. The arrows then step through the rules that can take it, `Enter` drops it, and `Esc` puts it down |
| `A`, `F2`, `Delete` | Add a read, rename, or delete, as in the table above. `Delete` removes the selected wire first |
| `N`, `I` | New rule, new input, at the centre of the view |
| `+`, `-`, `0` | Zoom in, zoom out, fit |
| `/`, `Ctrl+F` | Find. Nodes that do not match dim. `Enter` and `Shift+Enter` step through the matches, and `Esc` closes Find on the current one |
| `Esc` | Close a form or the inspector, or put a held fact down |
| `Ctrl+Z`, `Ctrl+Shift+Z` or `Ctrl+Y` | Undo and redo. In a text field they undo typing |

## Diagnostics and fixes

The compiler checks the ruleset after each change, and the graph keeps working
while the code does not compile. A rule with an error gets a red border, and a
badge counts its errors and warnings.
A wire on a cycle or with a type mismatch is red. Problems show with their fix
buttons in the inspector and in the problems popover, where a row selects what
it is about. A fix is an ordinary change that can be undone.

| Problem | Shown on | Fixes |
| --- | --- | --- |
| No input or rule produces a fact | The fact and its readers. The message suggests a similar name when there is one | Rename to the suggested fact, Add input, Create a rule that produces it |
| A reader's type differs from the producer's | The reader and the wire | Use the producer's type in the rule |
| A dependency cycle | Every rule on the cycle and the wires between them | Remove the wire, one fix for each rule on the cycle |
| A Go type error | The rule that contains it, with the line | None. Open the rule with Edit |
| A file that does not parse | The problems popover, with the file and line | None. Open the file in your editor |
| A rule that no output needs | The rule, with a dashed border and a warning | Request its output, Delete the rule |
| An input that nothing reads | A warning on the input | Remove the input |

## Undo and history

History, behind the clock icon, lists every change the editor made to the Go
files. Undo writes the previous bytes back, and each entry offers "Undo to
here" or "Redo to here". A save from another editor gets an entry marked
"Outside", and older entries for that file can no longer be undone. Node moves
and Organize are not in History, and History ends when you stop the command.

## What gets written

The editor writes only the `--rules` files, the file that declares `Inputs` and
`Outputs`, the generated evaluator, and `infergo.layout.json`, each through a
temporary file renamed over the original. It refuses symbolic links. Opening
the page or aiming at a rule writes no Go file.

The evaluator is regenerated whenever the ruleset is valid, so the package keeps
compiling in your IDE. Its mark in the top bar is a dot when it is current, a
warning triangle when an error kept the last good one, and a ring while the
compiler runs.

## Limits

- This is a prototype. Expect rough edges and report them.
- No rule runs in the page, so there are no live values.
- The page edits structure, names, and requirements. Bodies, helpers, and types
  are edited in your code editor.
- Edit reports a command that cannot start, but not one that starts and fails.
- It has been run only on Linux. It targets Linux and macOS; Windows is
  untested.
