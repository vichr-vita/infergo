---
name: run-bombadil
description: Run Bombadil, the property-based web UI explorer, against the rule editor (`infergen edit`) with `npm run test:bombadil`, triage its violations, and add properties to its spec. Use when asked to run Bombadil, explore the editor for bugs, read a Bombadil trace, or write a Bombadil property.
---

# Running Bombadil

Bombadil (pinned to 0.8.1 in `package.json`) clicks, drags and types through the editor at random and checks properties after every action. It finds wrong state on action sequences nobody scripted. A violation is a lead to confirm with a Playwright test, not a test to rerun.

```bash
npm run test:bombadil > bombadil.log 2>&1                              # one 5-minute round
npm run test:bombadil -- --time-limit 20m > bombadil.log 2>&1
BOMBADIL_ROUNDS=3 npm run test:bombadil -- --time-limit 10m > bombadil.log 2>&1
npm run test:bombadil -- --exit-on-violation > bombadil.log 2>&1
npm run test:bombadil -- --width 390 --height 844 > bombadil.log 2>&1  # the narrow layout
make test-bombadil ARGS="--time-limit 10m"                             # the same through make
```

Save the output once and read the file. A round takes as long as its time limit.

`tests/bombadil/run.cjs` does the rest. It type-checks the spec, builds `infergen`, and for each round copies `ruleset/bonus` into `.edit-test/run-*`, starts `infergen edit` there with a fake code editor, and runs Bombadil headless against that server. A round never edits the repository's own rules and never opens a real editor. Run Bombadil only through this script, and only against the local editor it starts.

- Arguments after `--` go to `bombadil browser test`. The script adds `--headless`, a 1440 by 900 window unless you pass `--width` or `--height`, and `--time-limit 5m` unless you pass one. It sets `--output-path` itself.
- Under 720 px of width the inspector is a sheet at the bottom and the floating controls crowd each other. Run a round at 390 by 844 after a change to the page's layout. The first such round found the toast lying over the zoom buttons.
- `BOMBADIL_ROUNDS=N` runs N rounds, each on a fresh ruleset and server, so a long run keeps starting from the seeded ruleset.
- The browser is the Chromium of the repository's Playwright version (`npx playwright install chromium` if missing). `CHROME` names another binary.
- `npm run check:bombadil` only type-checks the spec. `make check` and CI run that. Rounds are local and on demand.

## Results

Each run gets a directory `.bombadil/<YYYYMMDD-HHMMSS>/` (gitignored, on disk because a 4-minute trace is about 15 MB). Round N writes `round-N.bin` (the trace) and `round-N.log` (Bombadil's output). A failed round also keeps `round-N-ruleset/`, the Go files and layout as the round left them, and `round-N.server.log`. A clean round's files are deleted unless `BOMBADIL_KEEP_TRACES=true`. Delete old run directories when you are done with them.

The run ends with one line per round:

```
--- Bombadil summary ---
round 1: exit 0, no violations
round 2: exit 2, violated wiresAttachToNodes, trace .bombadil/20261209-185028/round-2.bin
```

Bombadil exits 2 on a violation and 1 on any other error, for example a spec that fails to load. After each round the script also checks what no page property can see: the server still runs and did not panic, every Go file of the round still parses, and the layout file is JSON. Such a fault is added to the round's line. The script exits 1 if any round failed.

Known noise, until the canvas drawing is fixed. Both are product bugs with a reproduction in `tests/ui/editor-bombadil-findings.spec.cjs`, marked `test.fail`:

- `wiresAttachToNodes` with `read:<fact>><rule>: starts 20 from fact:<fact>` (any number well above 2), in the overview, between zoom 0.35 and 0.92. A fact that shows its whole name on demand is drawn wider, and its wires stay at that wider box after the name is shortened again. Two paths lead there: a zoom while the pointer is on such a fact, and a Find query typed while the pointer rests on a rule whose facts are named.
- `organizeLeavesNoOverlap` with `rule:TenureEligible / fact:employmentEligible`, between zoom 0.35 and 0.38, after a rule gained a read. A rule card that grows to hold its name is not kept off its neighbours there.

`WARN ... time limit reached while waiting for driver, stopping` is how a round ends when its time is up.

## Triage

In this order:

1. Read the round's log. Each violation prints the property, the time and every extractor's value at that state, and the action list above it is the path that led there.
2. Print the states around the violation, one line each, with the extractors the property reads:

   ```bash
   node tests/bombadil/trace.cjs .bombadil/<run>/round-1.bin --from 170 --to 190 --show looseWires,view
   ```

   Extractors are named after their constants in the spec. `npx bombadil trace <trace.bin> --json --screenshots <dir>` gives the raw states and a screenshot of each.
3. Decide whether the property or the product is wrong. The property is wrong when the page was allowed to be in that state: something still moving, a view that shows part of the truth, a refusal. Then add the guard, with the reason in a comment. Done when you can say which of the two it is and why.
4. For a product bug, find the shortest path by hand. `node tests/bombadil/replay.cjs <trace.bin> --to N` replays the round's actions with Playwright against a fresh editor and reports where the replay parts from the round. `--from`, `--drop a,b`, `--arranged-as N` (start from the round's saved layout and the view of state N), `--eval EXPR` and `--screenshot FILE` narrow it down. A whole round rarely replays to the end, because timing differs. The last twenty actions from a saved arrangement usually do.
5. Write the path as a failing Playwright test in `tests/ui/editor-bombadil-findings.spec.cjs`, then fix the bug. A bug you cannot fix now stays in that file under `test.fail`, and gets a line under "Known noise".

## The spec

`tests/bombadil/spec.ts` re-exports everything Bombadil loads from the modules beside it, and the script adds every module in `properties/`.

| File | Holds |
| --- | --- |
| `models.ts` | Extractors that read the canvas: nodes, wires, positions, view, drawn boxes, toast. |
| `checkpoint.ts` | `settle`, the action that waits for the page to rest and then asks the server for its model and layout (the audit), and the forced sequences built on it: after a reload, an Undo, a Redo, an Organize, and a Find query or step. |
| `editorActions.ts` | The editor's own gestures: dragging a node, pulling a wire from a port, dragging a tile from the palette, panning, keys, typing into the naming forms. |
| `exploration.ts` | The weights that mix those with Bombadil's default clicks, and the one exported action generator. |
| `watch.ts` | Keeps the page still in 3-second steps while a toast is up. |
| `health.ts` | Errors, failed requests, stuck loading. |
| `properties/*.ts` | One concern each. |

Most properties hold only at rest. The page animates, saves layout late and checks rules in the background, so a property that looked at every state would fail on states the user never sees as final. `settled()` is true in the state right after a `settle` that found the page quiet, and the audit taken there is what the page is compared with. Sequences such as settle, Reload, settle are forced by `checkpoint.ts`: once the explorer picks the first step, the following steps are the only actions offered.

### Properties and the mutants that kill them

A property counts once a planted bug makes it fail. Each row is a bug that was planted in the product, caught, and reverted. The time is how far into a round the property fired, at 1440 by 900.

| Property | What it says | Planted bug that it caught | Caught after |
| --- | --- | --- | --- |
| `graphMatchesServer` | At rest the canvas draws the server's rules, facts and wires, each once. | `derive.ts` drops one produce wire. | 1 s |
| `graphSurvivesReload` | A reload brings back the same graph from the same bytes. | `store.ts` keeps the old model after a change. | 26 s |
| `positionsAreSaved` | Once a node has moved, every node is saved where the canvas holds it. | `#save` sends nothing. | 7 s |
| `positionsSurviveReload` | A reload puts every node where it was. | `#load` shifts one saved node by 40. | 13 s |
| `viewSurvivesReload` | A reload keeps the pan and the zoom. | `#rememberView` stores the zoom times 1.2. | 2 min 18 s |
| `historyStepsRestoreTheFiles` | Whenever the same history entry is the newest applied one, the Go files have the same bytes. | `workspace.go` `step` writes one extra line on undo. The same on redo. | 20 s, 51 s |
| `organizeLeavesNoOverlap` | After Organize, at rest, no two nodes overlap. | `#organize` puts the second node on the first. | 43 s |
| `organizeUndoRestoresPositions` | The Organize toast's Undo puts every node back. | That Undo restores one node 60 units off. | 48 s |
| `wiresAttachToNodes` | At rest every wire runs from its source's edge to its target's edge. | `#drawWires` starts each line 30 units off. | 1 s |
| `canvasStaysFinite` | No position, view or path is NaN or infinite. | `zoomTo` yields NaN under a zoom of 0.5. | 1 min 20 s |
| `toastLeaves` | A toast with nothing left to finish is gone 9 s after the last action. | The toast's lifetime is 60 s. | 2 min 49 s |
| `toastCoversNoControl` | A press on any control lands on that control, not on the toast. | The toast host sits over the right end of the top bar. | 2 s |
| `findMarksItsMatch` | A count of i/n marks exactly one node, whose name holds the query. Any other count marks none. | With no match, `#syncFind` marks the first node. | 7 min (in the second round) |
| `findShowsTheMatchItChooses` | After a new query or Enter in Find, the marked node is on screen. | `#syncFind` never reveals the match. | 45 s |
| `noApiErrors` | No request to `/api/` fails, apart from a refusal (409). | The layout save goes to a path that does not exist. | 7 s |
| `noStuckLoading` | The boot screen, "Checking" and a lost connection clear within 20 s. | The evaluator mark stays on "Checking". | 24 s |
| `serverAnswers` | The server answers the audit's questions. | `GET /api/layout` answers 500 after ten requests. | 20 s |
| `noUncaughtExceptions` | Bombadil's default. | The Fit button's handler throws. | 19 s |
| `noUnhandledPromiseRejections` | Bombadil's default. | The Organize button's handler rejects a promise. | 15 s |

`noHttpErrorCodes` and `noUnexpectedConsoleErrors` are Bombadil's defaults too and were not given a bug of their own. The first fires with `noApiErrors`.

Two of these rows were hard-won. The first version of the undo property needed settle, one change, settle, Undo, settle in a row, which three rounds never produced, so its planted bug survived. It became `historyStepsRestoreTheFiles`, which judges every settle. And Find's planted bug survived while the explorer typed nonsense into Find, because a query that matches nothing reveals nothing. `editorActions.ts` now types pieces of real names there.

### Adding a property

Add one file, `tests/bombadil/properties/<concern>.ts`. The script loads it without further wiring.

1. Write the invariant as one sentence a user would agree with, and take both sides of the comparison from the running system: the same page later, the server's model, the layout file. An expected value computed the way the code under test computes it proves nothing.
2. Pick the shape. A fact about one resting state is `always(() => !settled() || ...)`. A before and after captures at `settled()` and compares inside `next(...)` after the step, as `properties/reload.ts` does. A time limit is measured in the page, as `watch.ts` does.
3. Read the page through `models.ts`, and return `true` whenever the page may rightly show something else. Done when every guard names its reason in a comment.
4. Kill it with a mutant. Plant a small bug in the code the property guards, run `npm run build:editor` if you touched `internal/edit/web/src`, and run rounds with `--exit-on-violation` until the log prints `<property> was violated`. Read the states in the trace to confirm it saw the bug you planted. Revert, rebuild the bundle, and record the mutant in the table above. Done when `git status --short internal` is empty again.
5. If the mutant survives ten minutes, count how often the round reached the property's checkpoint (`trace.cjs` prints the actions). Usually the explorer never got there, and the fix is an action or a weight in `exploration.ts`. Delete a property no mutant kills. A change to `checkpoint.ts` or `exploration.ts` can starve another property, so rerun the mutants of the properties that share the changed sequence.
6. Run several clean rounds. A violation is a product bug to confirm with Playwright, or a missing guard from step 3.

Rules of the files:

- A module in `properties/` exports only properties and action generators. Any other export fails the load with `export "..." is of unknown type (function)`. Helpers that two modules share live beside `spec.ts`.
- Relative imports need the `.ts` extension.
- Exported names are unique across all modules. `export *` drops a clashing name silently, and `npm run check:bombadil` catches the clash as TS2308.

### What the explorer sees

Bombadil's headless Chromium reports no hover and no fine pointer, so the editor draws its touch look, with every port always visible. The mouse look, where ports appear under the pointer, is not explored. The events are still mouse events.

Bombadil's default clicks reach buttons, inputs and labels. Nodes, ports and empty canvas are reached only through `editorActions.ts`. `PressKey` sends a real key without modifiers, so shortcuts with Ctrl, Alt or Shift go through the `chord` action, which dispatches the keyboard event itself.

### Spec language traps

- `guard.implies(now(...))` evaluates the consequent even when the guard is false. Write one thunk with the guard inside it and return `true` early.
- A custom action's arguments arrive in `lastAction.current.Custom.arguments`, although the types say `args`. `customArguments` in `checkpoint.ts` reads them. Reading the wrong field once made `settled()` false forever, and every property passed without checking anything.
- An action that holds a negative number ends the round with exit 1 and `value must not be negative`. Chrome answers `elementFromPoint` for a point a fraction of a pixel off the page, so take points through `pressedAt` in `models.ts`. `exploration.ts` also drops such an action.
- A state with no available action ends the round with `no actions available`. Keep the low-weight `Wait` in `exploration.ts`.
- Bombadil moves on about 5 seconds after starting a custom action, finished or not. Split a longer wait into steps, as `watch` does.
- Extractors and custom actions run inside the page with the whole spec bundle loaded there. State they keep between calls lives on `window` and dies with a reload. What must outlive one, such as the file hashes `settle` remembers for each history entry, goes in `sessionStorage`.
- Weights are integers from 0 to 65535.
- Bombadil does not print a property's `console.log`. Read extractor values from the trace.
