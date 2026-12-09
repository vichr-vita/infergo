// Gestures the explorer makes on purpose because random clicks and typing
// almost never produce them: dragging a toolbar tile onto the canvas, pulling a
// wire from a port, moving a node, panning, selecting a node, the canvas keys,
// and typing a plausible name into a form. exploration.ts gives them a weight.
//
// Drags are real mouse drags and key presses real key presses, so the page
// gets the same trusted events a user's hand makes. Only the key chords are
// sent as events from inside the page, because Bombadil presses one key at a time.
import {
  actions,
  extract,
  registerCustomAction,
  weighted,
  type ActionTemplate,
} from '@antithesishq/bombadil/browser'
import { CANVAS, NODE, booted, click, inside, pressedAt, rectOf, targetOf, type Point, type Rect, type Target } from './models.ts'

// How far a node is moved or the canvas panned, in screen pixels.
const OFFSETS: Point[] = [
  { x: 140, y: 0 },
  { x: -140, y: 0 },
  { x: 0, y: 110 },
  { x: 0, y: -110 },
  { x: 90, y: 70 },
  { x: -200, y: -150 },
]

// A point on the node's own body where a press lands on it: not on its port or
// a button, and not on another node or a floating control drawn over it.
function bodyPoint(document: Document, node: Element): Point | null {
  const box = node.getBoundingClientRect()
  const y = box.top + box.height / 2
  const inset = Math.min(12, box.width / 4)
  for (const fraction of [0.5, 0.2, 0.8, 0]) {
    const x = box.left + inset + (box.width - 2 * inset) * fraction
    const hit = pressedAt(document, { x, y })
    if (hit !== null && hit.closest('[data-node]') === node && hit.closest('[data-port], button') === null) {
      return { x, y }
    }
  }
  return null
}

// Points on empty canvas: nothing but the background is under them or close by.
function emptySpots(document: Document, canvas: Rect): Point[] {
  const clear = (x: number, y: number) => [[0, 0], [-50, -20], [50, -20], [-50, 20], [50, 20]].every(([dx, dy]) => {
    const hit = document.elementFromPoint(x + (dx ?? 0), y + (dy ?? 0))
    return hit !== null && hit.matches(`${CANVAS}, .graph-scene, .graph-nodes, svg.graph-wires`)
  })
  const spots: Point[] = []
  for (let y = canvas.top + 90; y < canvas.bottom - 90; y += 130) {
    for (let x = canvas.left + 170; x < canvas.right - 170; x += 190) {
      if (clear(x, y)) {
        spots.push({ x, y })
      }
    }
  }
  return spots
}

type StageNode = {
  key: string
  rule: boolean
  // Where a press grabs the node, or null when it is covered or off screen.
  grip: Point | null
  // The centre of its out port, or null when a press there would miss it.
  port: Point | null
  // Its name, for a click that selects it.
  name: Target | null
}

// Everything on the canvas a gesture can start from or end on. Null while the page is booting.
const stage = extract(state => {
  const { document } = state
  const canvasElement = document.querySelector(CANVAS)
  if (!booted(state) || !canvasElement) {
    return null
  }
  const canvas = rectOf(canvasElement)
  const nodes = [...document.querySelectorAll<HTMLElement>(NODE)].flatMap((node): StageNode[] => {
    const box = rectOf(node)
    if (box.right < canvas.left || box.left > canvas.right || box.bottom < canvas.top || box.top > canvas.bottom) {
      return []
    }
    const portElement = node.querySelector('[data-port="out"]')
    const port = portElement ? targetOf(document, portElement)?.point ?? null : null
    return [{
      key: node.dataset.node ?? '',
      rule: node.dataset.rule !== undefined,
      grip: bodyPoint(document, node),
      port,
      name: targetOf(document, node.querySelector('.node-name')),
    }]
  })
  return {
    canvas,
    nodes,
    spots: emptySpots(document, canvas),
    tiles: [...document.querySelectorAll('[data-palette]')].flatMap(tile => targetOf(document, tile)?.point ?? []),
  }
})

const drag = (from: Point, to: Point): ActionTemplate => ({ MouseDrag: { from, to, steps: 12, delayMillis: 15 } })

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

// A node dragged by its body to a place nearby, or onto empty canvas far away.
export const moves = actions(() => {
  const now = stage.current
  if (!now) {
    return []
  }
  return now.nodes.flatMap(node => {
    const from = node.grip
    if (!from) {
      return []
    }
    const nearby = OFFSETS.map(offset => ({ x: from.x + offset.x, y: from.y + offset.y })).filter(to => inside(to, now.canvas))
    return [...nearby, ...now.spots.slice(0, 2)].map(to => drag(from, to))
  })
})

// A fact or a result pulled out of a port: onto the rules nearest to it and the
// one farthest away (wire it in, or be refused), or onto empty canvas (a new rule or a new result).
export const wirings = actions(() => {
  const now = stage.current
  if (!now) {
    return []
  }
  const rules = now.nodes.flatMap(node => (node.rule && node.grip ? [node.grip] : []))
  return now.nodes.flatMap(node => {
    const from = node.port
    if (!from) {
      return []
    }
    const byDistance = [...rules].sort((a, b) => distance(a, from) - distance(b, from))
    const targets = [...byDistance.slice(0, 4), ...byDistance.slice(-1), ...now.spots.slice(0, 2)]
    return targets.map(to => drag(from, to))
  })
})

// A toolbar tile dragged onto empty canvas, which opens the form that names the new rule or input.
export const tileDrags = actions(() => {
  const now = stage.current
  return now ? now.tiles.flatMap(from => now.spots.slice(0, 6).map(to => drag(from, to))) : []
})

// Empty canvas dragged, which pans.
export const pans = actions(() => {
  const now = stage.current
  if (!now) {
    return []
  }
  return now.spots.slice(0, 3).flatMap(from => OFFSETS
    .map(offset => ({ x: from.x + offset.x, y: from.y + offset.y }))
    .filter(to => inside(to, now.canvas))
    .map(to => drag(from, to)))
})

// A click on a node's name selects it and opens the inspector.
export const selects = actions(() => (stage.current?.nodes ?? []).flatMap(node => (node.name ? [click(node.name)] : [])))

// A double click on a rule opens it in the code editor, which the harness replaced with a script that only logs.
export const opens = actions(() => (stage.current?.nodes ?? []).flatMap((node): ActionTemplate[] => (node.rule && node.name
  ? [{ DoubleClick: { fingerprint: node.name.fingerprint, point: node.name.point } }]
  : [])))

// Where the keyboard is: in a text field, or on the page.
const focus = extract(state => {
  const active = state.document.activeElement
  const typing = active !== null && active.matches('input, textarea')
  const names = [...state.document.querySelectorAll<HTMLElement>(NODE)].map(node => (node.dataset.node ?? '').replace(/^(rule|fact):/, ''))
  return {
    typing,
    // The form for a new input has a second field, for the type.
    type: active !== null && active.matches('input.placeholder-type'),
    find: active !== null && active.matches('#find'),
    empty: active instanceof HTMLInputElement && active.value === '',
    // A few names already on the canvas, to type a name that is taken.
    taken: names.slice(0, 40).filter((_, i) => i % 7 === 0),
    // Pieces of names from all over the canvas, to search for: each matches at least the node it was cut from.
    pieces: [...new Set(names.map(name => name.slice(1, 6)))].filter((_, i) => i % 3 === 0),
  }
})

export const typingFocus = () => focus.current.typing

const press = (code: number): ActionTemplate => ({ PressKey: { code } })

const KEY = {
  tab: 9, enter: 13, escape: 27, space: 32, left: 37, up: 38, right: 39, down: 40, delete: 46,
  zero: 48, a: 65, i: 73, n: 78, w: 87, f2: 113, equals: 187, minus: 189, slash: 191, backspace: 8,
}

// The canvas keys, pressed while the keyboard is on the page and not in a text field.
// Delete gets one share in twenty so a round does not empty the ruleset.
export const canvasKeys = weighted([
  [8, actions(() => [KEY.left, KEY.up, KEY.right, KEY.down].map(press))],
  [3, actions(() => [KEY.enter, KEY.space, KEY.escape, KEY.tab].map(press))],
  [4, actions(() => [KEY.n, KEY.i, KEY.w, KEY.a, KEY.f2].map(press))],
  [3, actions(() => [KEY.zero, KEY.equals, KEY.minus, KEY.slash].map(press))],
  [1, actions(() => [press(KEY.delete)])],
]).when(() => !focus.current.typing)

// Key chords, sent as the page's own shell sends keys to the canvas: Undo, Redo, and moving the focused node.
const chord = registerCustomAction('chord', async (document, _window, key: string, modifier: string) => {
  const target = document.activeElement ?? document.body
  target.dispatchEvent(new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ctrlKey: modifier.includes('ctrl'),
    shiftKey: modifier.includes('shift'),
    altKey: modifier.includes('alt'),
  }))
})

// Find opened from the keyboard. The canvas keys include it too; this gives it a weight of its own.
export const finds = actions(() => [press(KEY.slash)]).when(() => !focus.current.typing)

export const chords = weighted([
  [2, actions(() => [chord('z', 'ctrl'), chord('Z', 'ctrl+shift'), chord('y', 'ctrl')])],
  [3, actions(() => ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].map(key => chord(key, 'alt')))],
]).when(() => !focus.current.typing)

// Selects the focused field's text, so what is typed next replaces it.
const selectAll = registerCustomAction('selectAll', async document => {
  const active = document.activeElement
  if (active instanceof HTMLInputElement) {
    active.select()
  }
})

// What gets typed into Find: first a piece of a name on the canvas, which matches, then mostly Enter or Shift+Enter
// to step through the matches. A second piece typed after the first usually matches nothing, which Find must count as 0.
const pieces = actions(() => focus.current.pieces.map((piece): ActionTemplate => ({ TypeText: { text: { Regexp: piece } } })))
const finding = weighted([
  [1, pieces.when(() => focus.current.empty)],
  [1, weighted([
    [8, actions(() => [press(KEY.enter), chord('Enter', 'shift')])],
    [2, actions(() => [selectAll()])],
    [2, pieces],
    [1, actions(() => [press(KEY.escape), press(KEY.backspace)])],
  ]).when(() => !focus.current.empty)],
])

// What gets typed into the focused field: mostly a fresh rule or fact name, now
// and then a name that is taken or a Go type, then Enter to submit. Bombadil's
// own input generator adds arbitrary text at a low weight (exploration.ts).
const naming = weighted([
  [5, actions((): ActionTemplate[] => (focus.current.type
    ? [{ TypeText: { text: { Regexp: 'bool|string|uint64|int|Role|\\*uint64|\\[\\]string|map\\[string\\]int' } } }]
    : [
        { TypeText: { text: { Regexp: '[A-Z][a-z]{3,7}([A-Z][a-z]{2,5})?' } } },
        { TypeText: { text: { Regexp: '[a-z]{3,7}([A-Z][a-z]{2,5})?' } } },
      ]))],
  [1, actions(() => focus.current.taken.map((name): ActionTemplate => ({ TypeText: { text: { Regexp: name } } })))],
  [6, actions(() => [press(KEY.enter)])],
  [1, actions(() => [press(KEY.escape), press(KEY.tab), press(KEY.backspace)])],
])

export const typing = weighted([
  [1, finding.when(() => focus.current.find)],
  [1, naming.when(() => !focus.current.find)],
]).when(() => focus.current.typing)
