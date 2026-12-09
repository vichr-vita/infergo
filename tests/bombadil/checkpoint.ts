// Checkpoints: short forced action sequences that put the editor in a state a
// property can compare with an earlier one, or with the server.
//
//   change -> settle                      the page and the server agree after every change
//   settle -> Reload -> settle            what the page shows is what the server stored
//   settle -> Undo -> settle -> Redo -> settle    Redo brings back exactly what Undo took
//   settle -> Organize -> settle          the new arrangement is checked at rest
//   settle -> Organize -> toast Undo -> settle    the toast's Undo puts every node back
//
// `settle` waits until the page is at rest, then asks the server for its model
// (parsed from the Go files on disk) and for the saved positions
// (infergo.layout.json), and leaves both on `window` as the audit. A property
// reads `lastAction` through the predicates below to find out where in a
// sequence it is, and holds vacuously when the sequence it guards was not the
// one taken.
import { isAction } from '@antithesishq/bombadil/actions'
import { actions, extract, registerCustomAction, weighted, type Action } from '@antithesishq/bombadil/browser'
import { lastAction } from '@antithesishq/bombadil/browser/defaults/actions'
import {
  booted,
  canvasHook,
  click,
  inside,
  readGraph,
  readPositions,
  ready,
  rectOf,
  targetOf,
  toast,
  type Page,
  type Point,
  type Rect,
} from './models.ts'

// Bombadil moves on about 5 seconds after starting a custom action, finished or not.
const SETTLE_BUDGET_MILLIS = 3500
const IDLE_MILLIS = 600
// After this many settles in a row that found the page still busy, exploration goes on anyway.
const MAX_BUSY_SETTLES = 6

// What the server held when the page last came to rest.
export type Audit = {
  // The page came to rest before the settle ran out of time. False while the compiler is still checking.
  quiet: boolean
  // Settles in a row that did not find the page quiet.
  busy: number
  // Why the server did not answer, or null.
  error: string | null
  // Bumped by the server on every accepted change.
  revision: number
  // The hash of the bytes of each Go file the model was built from, by path.
  files: Record<string, string>
  // The node and wire keys the canvas should draw for the server's model, each sorted.
  nodes: string[]
  wires: string[]
  // The saved positions. Empty until the page first saves an arrangement.
  layout: Record<string, Point>
  // What the page showed at that moment, to notice a change since (see pageSignature).
  page: string
  // Where the canvas held every node at that moment.
  positions: Record<string, Point>
  // A node has moved between two settles since the page loaded, so the page must have saved the arrangement.
  rearranged: boolean
}

type AuditWindow = Window & { __bombadilAudit?: Audit }

type ServerModel = {
  revision: number
  files: { path: string; hash: string }[]
  inputs: { fields: { fact: string }[] }
  outputs: { fields: { fact: string }[] }
  rules: { id: string; reads: { name: string }[]; produces: { name: string }[] }[]
}

// Everything a change on the page can alter that a property compares: the graph, the positions, and the history.
function pageSignature(page: Page): string {
  const rows = [...page.document.querySelectorAll<HTMLElement>('#history-popover .history-row')]
    .map(row => `${row.dataset.key}${row.classList.contains('current') ? '*' : ''}`)
  return JSON.stringify([readGraph(page), readPositions(page), rows])
}

const pause = (window: Window, millis: number) => new Promise(resolve => window.setTimeout(resolve, millis))

// Returns true once the app has booted, the compiler's verdict is in, the view
// and the nodes have stopped gliding, and no request has finished for IDLE_MILLIS. Returns
// false when that takes longer than the budget.
async function atRest(page: Page): Promise<boolean> {
  const { document, window } = page
  const finishedRequests = () => window.performance.getEntriesByType('resource').length
  // Organize and its Undo glide the nodes to their places, and the view with them.
  const moving = () => JSON.stringify([canvasHook(window)?.transform(), canvasHook(window)?.positions()])
  const start = Date.now()
  let seen = finishedRequests()
  let seenView = moving()
  let stillSince = start
  while (Date.now() - start < SETTLE_BUDGET_MILLIS) {
    await pause(window, 100)
    const checking = document.querySelector('#evaluator')?.getAttribute('data-state') === 'checking'
    const requests = finishedRequests()
    const viewNow = moving()
    if (!booted(page) || checking || requests !== seen || viewNow !== seenView) {
      seen = requests
      seenView = viewNow
      stillSince = Date.now()
    } else if (Date.now() - stillSince >= IDLE_MILLIS) {
      return true
    }
  }
  return false
}

async function askServer(window: Window): Promise<Pick<Audit, 'revision' | 'files' | 'nodes' | 'wires' | 'layout'>> {
  const token = new URL(window.location.href).searchParams.get('token') ?? ''
  const get = async (path: string) => {
    const response = await window.fetch(`${path}?token=${encodeURIComponent(token)}`)
    if (!response.ok) {
      throw new Error(`${path} answered ${response.status}`)
    }
    return response.json()
  }
  const [model, layout] = await Promise.all([get('/api/model'), get('/api/layout')]) as [ServerModel, { nodes: Record<string, Point> }]
  // Every rule is a node, and so is every fact named anywhere. A wire joins a rule to each fact it reads or produces.
  const nodes = new Set<string>()
  const wires: string[] = []
  for (const field of [...model.inputs.fields, ...model.outputs.fields]) {
    nodes.add(`fact:${field.fact}`)
  }
  for (const rule of model.rules) {
    nodes.add(`rule:${rule.id}`)
    for (const fact of rule.reads) {
      nodes.add(`fact:${fact.name}`)
      wires.push(`read:${fact.name}>${rule.id}`)
    }
    for (const fact of rule.produces) {
      nodes.add(`fact:${fact.name}`)
      wires.push(`produce:${rule.id}>${fact.name}`)
    }
  }
  return {
    revision: model.revision,
    files: Object.fromEntries(model.files.map(file => [file.path, file.hash])),
    nodes: [...nodes].sort(),
    wires: wires.sort(),
    layout: layout.nodes,
  }
}

// `tag` says which sequence the settle belongs to; a checkpoint reads it back from `lastAction`.
const settle = registerCustomAction('settle', async (document, window, _tag: string) => {
  const page = { document, window }
  const store = window as AuditWindow
  const quiet = await atRest(page)
  const audit: Audit = {
    quiet,
    busy: quiet ? 0 : (store.__bombadilAudit?.busy ?? 0) + 1,
    error: null,
    revision: 0,
    files: {},
    nodes: [],
    wires: [],
    layout: {},
    page: '',
    positions: readPositions(page),
    rearranged: false,
  }
  const previous = store.__bombadilAudit
  audit.rearranged = previous !== undefined && (previous.rearranged || Object.entries(audit.positions).some(([key, now]) => {
    const before = previous.positions[key]
    return before !== undefined && (Math.abs(before.x - now.x) > 0.5 || Math.abs(before.y - now.y) > 0.5)
  }))
  try {
    Object.assign(audit, await askServer(window))
  } catch (error) {
    audit.error = error instanceof Error ? error.message : String(error)
  }
  audit.page = pageSignature(page)
  store.__bombadilAudit = audit
})

// The audit of the last settle on this page load, or null before the first one.
export const audit = extract(state => (state.window as AuditWindow).__bombadilAudit ?? null)

// The page changed since the last settle, or has not settled since it loaded, or was still busy when it did.
const unsettled = extract(state => {
  const last = (state.window as AuditWindow).__bombadilAudit
  if (!last) {
    return true
  }
  if (!last.quiet && last.busy < MAX_BUSY_SETTLES) {
    return true
  }
  return last.page !== pageSignature(state)
})

// Bombadil 0.8.1 types a custom action's arguments as `args` and hands them over as `arguments`.
function customArguments(action: Action | null, name: string): unknown[] | null {
  if (typeof action !== 'object' || action === null || !('Custom' in action) || action.Custom.name !== name) {
    return null
  }
  const custom = action.Custom as { args?: unknown[]; arguments?: unknown[] }
  return custom.arguments ?? custom.args ?? []
}

// The tag of the settle that just ran, or null when the last action was something else.
export const settleTag = () => {
  const tag = customArguments(lastAction.current, 'settle')?.[0]
  return typeof tag === 'string' ? tag : null
}

// The state is settled: the page is at rest and the audit is the server's answer for it.
// A property may take it as one side of a comparison.
export const settled = () => {
  const last = audit.current
  return settleTag() !== null && last !== null && last.quiet && last.error === null
}

export const reloaded = () => lastAction.current === 'Reload'

// The last action was a click, a double click, or a press and release, inside `rect`.
export function clickedIn(rect: Rect | null): boolean {
  const action = lastAction.current
  if (typeof action !== 'object' || action === null) {
    return false
  }
  if (isAction(action, 'Click')) {
    return inside(action.Click.point, rect)
  }
  if (isAction(action, 'DoubleClick')) {
    return inside(action.DoubleClick.point, rect)
  }
  return false
}

// The controls the sequences press. The rectangle is kept while the control
// is disabled, so a click on it is still recognised in the state after.
const sequenceControls = extract(state => {
  const control = (selector: string) => {
    const element = state.document.querySelector<HTMLButtonElement>(selector)
    return element
      ? { rect: rectOf(element), target: element.disabled ? null : targetOf(state.document, element) }
      : null
  }
  return {
    undo: control('#undo'),
    redo: control('#redo'),
    organize: control('[data-action="organize"]'),
  }
})

export const undoRect = () => sequenceControls.current.undo?.rect ?? null
export const redoRect = () => sequenceControls.current.redo?.rect ?? null
export const organizeRect = () => sequenceControls.current.organize?.rect ?? null

export const clickedUndo = () => clickedIn(undoRect())
export const clickedRedo = () => clickedIn(redoRect())
export const clickedOrganize = () => clickedIn(organizeRect())

// The toast's Undo after Organize, when that is the toast on screen.
export const organizeUndo = () => {
  const shown = toast.current
  return shown !== null && shown.kind === 'info' && shown.action !== null && shown.action.label === 'Undo' ? shown.action.target : null
}

// True while a sequence has a forced next step and exploration has to wait.
export const checkpointing = () => reloaded() || clickedUndo() || clickedRedo() || clickedOrganize()

const afterReload = actions(() => [settle('reloaded')]).when(reloaded)
const afterUndo = actions(() => [settle('undone')]).when(clickedUndo)
const afterRedo = actions(() => [settle('redone')]).when(clickedRedo)
const afterOrganize = weighted([
  [1, actions(() => [settle('organized')])],
  [1, actions(() => {
    const undo = organizeUndo()
    return undo ? [click(undo)] : []
  })],
]).when(clickedOrganize)

// The forced next step of a running sequence.
export const checkpoint = weighted([
  [1, afterReload],
  [1, afterUndo],
  [1, afterRedo],
  [1, afterOrganize],
])

// A settle after a change. exploration.ts gives it most of the weight while the
// page is unsettled, and leaves a little for a second change before the first is checked.
export const settleChange = actions(() => [settle('change')]).when(() => unsettled.current)

// What a settled state offers next: a reload, an undo, an Organize, or the redo that completes a round trip.
export const settledSteps = weighted([
  [2, 'Reload'],
  [1, actions(() => {
    const organize = sequenceControls.current.organize?.target
    return organize ? [click(organize)] : []
  })],
  [2, actions(() => {
    const undo = sequenceControls.current.undo?.target
    return undo ? [click(undo)] : []
  })],
  [8, actions(() => {
    const redo = sequenceControls.current.redo?.target
    return redo && settleTag() === 'undone' ? [click(redo)] : []
  })],
]).when(settled)

// Starts a sequence without a change before it.
export const settleIdle = actions(() => [settle('idle')]).when(() => ready.current && !unsettled.current)
