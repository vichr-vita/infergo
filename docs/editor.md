# Edit rules in the browser

`infergen edit` serves a page on your machine that shows a ruleset as a graph
of rules and facts, flowing left to right. You compose rules by dragging on the
canvas, and each gesture edits the `.go` files in place, so comments and
untouched code stay as they were. The Go files are the only source of truth for
rules and facts. Node positions live in a separate layout file, and you write
rule bodies in your own code editor, which the page opens for you.

The editor is a prototype. Read [Limits](#limits) before you depend on it. The
offline viewer described in the [visualization guide](visualization.md) is a
separate page and is unchanged.

## Start the editor

Run the command from the ruleset directory, with the same `--rules`, `--inputs`,
and `--outputs` settings you use for generation:

```sh
go tool infergen edit --rules rules.go --open
```

Inside the Infergo repository, copy `ruleset/bonus` to a scratch module first,
because the editor writes to the files it opens. Give the copy a `go.mod` that
requires `github.com/vichr-vita/infergo` and replaces it with your checkout, as
the [development guide](../CONTRIBUTING.md#use-a-local-checkout-from-another-module)
describes. Then run the command there:

```sh
go run github.com/vichr-vita/infergo/cmd/infergen edit --rules bonus.go
```

The command prints one line, a URL such as
`http://127.0.0.1:36339/?token=F2ICLDJ3OZKMZVMZQAKULAESHW`, and serves until you
press Ctrl+C. Open the URL in a browser. The editor binds `127.0.0.1` only. The
token in the URL is random for each run, and the page sends it with every
request. A request without it gets a 401 response, so another user on the same
machine cannot drive your editor and neither can another website.

| Flag | Default | Meaning |
| --- | --- | --- |
| `--rules` | None; required | Go rule files in the current package. |
| `--inputs`, `--outputs` | `Inputs`, `Outputs` | The contract struct types. |
| `--out` | `zz_infergo_gen.go` | The generated evaluator that the editor keeps current. |
| `--config` | `infergen.*` in the current directory | A config file. |
| `--port` | `0` | Port on `127.0.0.1`. `0` picks a free one. If the port is taken, the command exits with an error. |
| `--open` | `false` | Open the URL in the default browser. It exists only on the command line. |
| `--editor` | `code --goto {file}:{line}:{column}` | The command that Edit runs. See below. |

The ruleset settings come from the same flags, `INFERGEN_*` environment variables,
and config file as [generation](generator.md#flags-and-defaults). The command
does not compile the ruleset before it starts, so you can open a ruleset that
does not build and repair it in the page.

### Choose your code editor

`--editor` is a command template. The editor fills `{file}` with the absolute
path of the file, `{line}` with the line, and `{column}` with the column. It
splits the template on spaces before it fills the placeholders and runs it
without a shell, so a path with spaces stays one argument. The default opens VS
Code. Set the template with the flag or with `INFERGEN_EDITOR`; the flag wins:

```sh
go tool infergen edit --rules rules.go --editor "cursor --goto {file}:{line}:{column}"
INFERGEN_EDITOR="zed {file}:{line}" go tool infergen edit --rules rules.go
```

A config file cannot set the editor command. A config file is committed with the
ruleset, and a command read from it would run on the machine of anyone who
clicks Edit in a cloned repository. `--open` is command line only for the same
reason.

## The page

| Part | What it does |
| --- | --- |
| Canvas | Fills the window. Every rule and every fact is a node, and wires run from left to right. Drag empty canvas or scroll to pan. Pinch, or Ctrl with the wheel, zooms at the pointer. Zoomed out, rule names stay the same size on screen. A fact shows its name while you point at it or at a rule wired to it, and its port still pulls wires. Zoomed out further, every node is a plain shape. |
| Rule node | A card with a function icon and the rule's name in bold. When the rule has problems, the icon turns into their count. Its Edit button shows on the top edge of the card, near its right end, on hover, focus, and selection. |
| Fact node | A pill, flatter and smaller than a rule. Its icon tells the kind: an arrow into a box for an input, a dot in a circle for a derived fact, and a flag for a requested output, which also takes the accent colour. A fact that nothing produces has a dashed red border and an alert icon. |
| Toolbar | Floats at the left. It holds the Rule tile, the Input tile, and Organize. |
| Zoom buttons | Bottom left: zoom out, zoom in, and Fit, which shows the whole graph. |
| Top bar | The package and file names, then Find, the problems button, the evaluator mark, Undo, Redo, History, and the keys dialog. A crossed-out signal icon appears while the server cannot be reached. |
| Inspector | A panel at the right while a rule, fact, or wire is selected. Click a node to select it, and click empty canvas to close the panel. |
| Toasts | One at a time at the bottom centre: the newest change with Undo, a refusal, or an error. A toast leaves after six seconds or on the next one. |

Both the rule and the fact inspector start with Edit, Rename, and Delete. A
rule's inspector then holds the file and line, the requirement, its problems,
reads, and results. A fact's inspector holds its type, the Requested output
switch, its producers and readers, and its problems. Hover over a control for
its name and key. On a screen narrower than 720 px the inspector becomes a
sheet at the bottom of the window, and the canvas moves a selected node above
it.

## Compose rules

One rule reads a fact because it has a parameter named like another rule's
result. That is why wiring is the same as editing a parameter list.

To wire a fact into a rule:

1. Hover over the fact. A port appears on its right edge.
2. Press on the port and drag. Rules that can take the fact get a dashed
   outline, and the rest dim. A rule cannot take a fact that it already reads or
   produces, or whose producer depends on that rule.
3. Move over a rule. A rule that would refuse shows the reason above it.
4. Release. The rule gains the parameter.

A press on a node's body moves the node instead.

The table lists each gesture and what it writes to the Go source. The examples
come from the bonus ruleset.

| Gesture | What it writes |
| --- | --- |
| Drag the Rule tile onto the canvas, click it, or press `N`, then type a name and press Enter | A documented stub at the end of the first rule file. Its one result is a `bool` named after the rule with a lower-case first letter: `LoyaltyTopUp` gives `loyaltyTopUp`. The stub returns an error until you write its body. |
| Drag the Input tile onto the canvas, click it, or press `I`, then type a name and a type | A field with a `fact` tag in the `Inputs` struct. The field name is the fact name with a capital first letter, as in ``LoyaltyMonths uint64 `fact:"loyaltyMonths"` ``. |
| Drag a fact's port onto a rule | Appends `name type` to the rule's parameter list, as in `financeRequired bool`. The type is copied from the fact's producer. |
| Drag a fact's port onto empty canvas | A new rule, as with the Rule tile, that reads the fact. The stub goes after the fact's producer. |
| Drag a rule's port onto empty canvas, or press + beside Results in the inspector | Opens a name and type field, then appends `name type` to the rule's result list. |
| Drag a rule's port onto a fact that nothing produces | Appends that fact to the rule's results with the type its readers use. |
| Select a wire and press Delete, or press Remove in its inspector | Removes that parameter or result. The body is left alone. If the body still uses the name, the compiler's error appears on the rule. |
| Delete on a rule, or Delete in its inspector | Removes the doc comment and the declaration. Asks first only when another rule reads its result or a requested output would lose its producer. |
| Delete on an input, or Remove in its inspector | Removes that field from `Inputs`. |
| `F2` on a fact, or Rename in its inspector | Renames the result in its producer, the parameter in every reader, each use inside those bodies, and the `fact` tag in `Inputs` or `Outputs` when the fact is part of one. The Go field name does not change. |
| `F2` on a rule, or Rename in its inspector | Renames the function and the first word of its doc comment, and the references in the package and its tests. Callers in other packages are not updated, and the toast says so. |
| Click the requirement in the inspector | Rewrites the doc comment, wrapped at 80 columns. Enter saves, Shift+Enter adds a line, Esc cancels. |
| `A` on a rule, or + beside Reads in its inspector | Opens a list of every fact. Facts that cannot be wired stay listed, disabled, with the reason. Choosing one adds the read. |
| The Requested output switch in a fact's inspector | Adds a field with a `fact` tag to the `Outputs` struct, or removes it. |
| A fix button | Applies the fix it names. See [Diagnostics and fixes](#diagnostics-and-fixes). |

A drop that would close a cycle is refused before anything is written. Aiming at
the rule marks the wires of the loop it would close and shows "Would close a
cycle" above the rule. Releasing there shows a toast such as "No drop here. It
would create a cycle through ApprovalsSatisfied." Remove one of the wires on the
loop first, then drop again.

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
command from. It holds the top-left corner of each node in canvas units, keyed
by kind and name, one node to a line with the keys sorted, so a diff stays
small:

```json
{
  "version": 1,
  "nodes": {
    "fact:active": {"x":40,"y":120},
    "rule:FinalBonus": {"x":920,"y":310}
  }
}
```

- With no layout file, the page lays the graph out itself and writes nothing.
  The first move, the first Organize, or the first node you create writes the
  whole arrangement.
- Once the file exists, a new node, from the page or from your IDE, is placed
  and saved: a new result under its rule, below its other results, and any
  other node beside the nodes it is wired to. A renamed node keeps its position.
  A deleted node leaves the file. If the ruleset gained nodes while the editor
  was closed, opening the page places them and saves.
- Commit the file to share an arrangement with your team, or add it to
  `.gitignore` to keep it to yourself. Deleting it loses only the arrangement.
- If the file cannot be read, the page says so in a toast and saves no
  positions for the rest of the session, so a hand edit is never overwritten.
- Moving a node never changes a Go file and is not an entry in History.

## Edit the code

You write rule bodies in your code editor. To open a rule there, press Edit on
the rule node or in its inspector, double-click the rule, or focus it and press
Enter. The server finds the rule in the model and starts the `--editor` command
at the line of its `func`. Edit in a fact's inspector opens its field in
`Inputs` or `Outputs`, or else the first rule that produces it. The page never
sends a path.

If the command cannot start, a toast shows the error, for example `could not
start "code": executable file not found in $PATH; set --editor or
INFERGEN_EDITOR`. The editor does not try another program.

Saves from your editor appear on the canvas within a quarter of a second. Both
ways of saving are noticed: writing a new file and renaming it over the old one,
and writing in place. A gesture is resolved against the file as it is when you
drop, so a drag that follows a save still does the right thing.

Save in your editor before you edit on the canvas. If the editor holds unsaved
changes to a file and the page writes that file, the editor warns on its next
save. The writes are small and scoped to one declaration, so this is rare, but
the page cannot prevent it.

## Keys

Press `?` for the list. The canvas has one tab stop. Click a node or tab to it,
then use these keys:

| Key | Does |
| --- | --- |
| Arrow keys | Move to the next node along a wire: Right to what the node flows into, Left to what flows into it. Up and Down move to the nearest node that way. |
| `Alt` and an arrow key | Move the focused node |
| `Enter` | Open the focused rule in the code editor. A fact is selected |
| `Space` | Select the focused node |
| `W` | Pick up the focused fact, or the focused rule's first result. The arrow keys then step through the rules that can take it, `Enter` drops it there, and `Esc` puts it down and returns to the fact |
| `A` | Add a read to the focused rule |
| `F2` | Rename the focused rule or fact |
| `Delete` | Remove the selected wire, or the focused rule, input, or fact's one result |
| `N`, `I` | New rule, new input, at the centre of the view |
| `+`, `-`, `0` | Zoom in, zoom out, fit |
| `/`, `Ctrl+F` | Find. Nodes that do not match dim, and the field counts the matches. `Enter` and `Shift+Enter` move to the next and previous match, and `Esc` closes Find on the current match |
| `Esc` | Close a form or the inspector, or put a held fact down |
| `Ctrl+Z`, `Ctrl+Shift+Z` or `Ctrl+Y` | Undo and redo the newest change. In a text field they undo typing |
| `?` | Show the keys |

On macOS the page shows ⌘ for Ctrl.

## Diagnostics and fixes

The compiler checks the ruleset after each change. The graph is drawn from a
parse of the files, so it keeps working while the code does not compile.
Problems show in three places:

- On the canvas. A rule with an error gets a red border, and a badge counts its
  errors and warnings. A wire on a cycle or with a type mismatch is red.
- In the inspector of the rule or fact, with the fix buttons.
- In the problems popover behind the top bar's problems button, which counts
  errors and warnings. Click a row to select what it is about.

| Problem | Shown on | Fixes |
| --- | --- | --- |
| No input or rule produces a fact | The fact, with a dashed red border, and the rule that reads it. The message suggests a similar name when there is one | Rename to the suggested fact, Add input, Create a rule that produces it |
| A reader's type differs from the producer's | The reader and the wire | Use the producer's type in the rule |
| A dependency cycle | Every rule on the cycle and the wires between them | Remove the wire, one fix for each rule on the cycle |
| A Go type error | The rule that contains it, with the line number | None. Open the rule with Edit |
| A file that does not parse | The problems popover, with the file and line | None. Open the file in your editor |
| A rule that no output needs | The rule, with a dashed border and a warning | Request its output, Delete the rule |
| An input that nothing reads | A warning on the input | Remove the input |

A fix is an ordinary change. It shows a toast, it can be undone, and one click
applies it. After a missing producer is fixed with Rename, the file is back to
what it was before the misspelling.

## Undo and history

History, behind the clock icon in the top bar, lists every change the editor
made to the Go files: a sentence, the files with added and removed line counts,
and the time. The newest change also appears in a toast with Undo.

- Undo writes the previous bytes back, so the file is exactly what it was. Redo
  reapplies the change.
- A save from another editor is noticed and gets its own entry, marked
  "Outside". Entries older than it can no longer be undone for that file, and a
  lock marks them. Your IDE or git still has that history.
- Each entry offers "Undo to here" or "Redo to here" for several steps at once.
- Node moves and Organize are not in History. Organize has its own Undo in its
  toast.
- History lives in memory and ends when you stop the command.

## What gets written

The editor writes only the rule files named by `--rules`, the file that
declares `Inputs` and `Outputs`, the generated evaluator, and
`infergo.layout.json`. Each write goes to a temporary file and is renamed over
the original. It refuses symbolic links.

It regenerates the evaluator whenever the ruleset is valid, so the package keeps
compiling in your IDE after a rename. The evaluator mark in the top bar is a dot
when the evaluator is current or was just updated, a warning triangle when the
ruleset has an error and the file on disk is the last good one, and a ring while
the compiler runs. The evaluator is never overwritten with output from a ruleset
that fails its check.

Opening the page writes no Go file, and neither does aiming at a rule. It writes
the layout file only in the case described in
[Arrange the canvas](#arrange-the-canvas).

## Limits

- This is a prototype. Expect rough edges and report them.
- There are no live values. No rule runs in the page.
- The page edits structure, names, and requirements. Bodies, helpers, and types
  are edited in your code editor.
- Renaming a rule does not update callers in other packages.
- The Edit button reports a command that cannot start, but not one that starts
  and then fails.
- The stub rule that a new rule inserts returns an error on purpose, so it fails
  loudly until you write its body.
- It has been run only on Linux. The design targets Linux and macOS, and Windows
  is untested.
