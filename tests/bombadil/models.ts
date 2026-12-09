// What the editor page shows, read from the DOM and from window.infergoCanvas.
// Property modules compare these snapshots with each other across a reload,
// an undo or an Organize, and with what the server answers (checkpoint.ts).
//
// Every reader works on a page that is still booting and then returns an
// empty model, so a property never trips over a half-drawn page.
import { extract, getFingerprint, type ActionTemplate, type Fingerprint } from '@antithesishq/bombadil/browser'

// The part of Bombadil's state the readers need. A custom action has the same two objects.
export type Page = {
  document: Document
  window: Window
}

export type Point = { x: number; y: number }
export type Rect = { left: number; top: number; right: number; bottom: number }
export type View = { x: number; y: number; k: number }

type CanvasHook = {
  positions(): Record<string, Point>
  transform(): View
  tier(): string
}

// The canvas viewport: everything in it pans and zooms, and it takes drops.
export const CANVAS = '[data-drop-zone="canvas"]'
export const NODE = '.graph-nodes [data-node]'
// A wire. The copies drawn over the nodes while a wire shows whole carry no data-edge.
export const WIRE = '.graph-wires [data-edge]'
export const TOAST = '#toast:not([hidden])'

// The canvas's read-only snapshots, or undefined until the canvas has mounted.
export function canvasHook(window: Window): CanvasHook | undefined {
  return (window as Window & { infergoCanvas?: CanvasHook }).infergoCanvas
}

// The app has booted and drawn its canvas.
export function booted({ document, window }: Page): boolean {
  const app = document.querySelector<HTMLElement>('#app')
  return app !== null && !app.hidden && canvasHook(window) !== undefined
}

export function rectOf(element: Element): Rect {
  const { left, top, right, bottom } = element.getBoundingClientRect()
  return { left, top, right, bottom }
}

export function inside(point: Point, rect: Rect | null): boolean {
  return rect !== null && point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom
}

export function centreOf(rect: Rect): Point {
  return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 }
}

// Something to click: where, and what Bombadil should expect to find there.
export type Target = {
  fingerprint: Fingerprint
  point: Point
  rect: Rect
}

// What a press at the point lands on. Chrome answers for a point a fraction of a
// pixel left of or above the page, and Bombadil ends the round when an action
// holds a negative number, so such a point lands on nothing.
export function pressedAt(document: Document, point: Point): Element | null {
  return point.x < 0 || point.y < 0 ? null : document.elementFromPoint(point.x, point.y)
}

// A click target for an element, or null when a press at its centre would land on something else.
export function targetOf(document: Document, element: Element | null): Target | null {
  if (!element) {
    return null
  }
  const rect = rectOf(element)
  const point = centreOf(rect)
  const hit = pressedAt(document, point)
  return hit !== null && element.contains(hit) ? { fingerprint: getFingerprint(element), point, rect } : null
}

export const click = ({ fingerprint, point }: Target): ActionTemplate => ({ Click: { fingerprint, point } })

const round = (value: number) => Math.round(value * 100) / 100

export const ready = extract(booted)

// The keys of the nodes and wires on the canvas, each sorted. A key drawn twice is listed twice.
export function readGraph({ document }: Page) {
  const keys = (selector: string, attribute: string) => [...document.querySelectorAll(selector)]
    .map(element => element.getAttribute(attribute) ?? '')
    .sort()
  return { nodes: keys(NODE, 'data-node'), wires: keys(WIRE, 'data-edge') }
}
export const graph = extract(readGraph)

// Where the canvas holds every node, in canvas units, by node key.
export function readPositions({ window }: Page): Record<string, Point> {
  const positions = canvasHook(window)?.positions() ?? {}
  return Object.fromEntries(Object.entries(positions).map(([key, { x, y }]) => [key, { x: round(x), y: round(y) }]))
}
export const positions = extract(readPositions)

// The pan and zoom, and the zoom tier the canvas draws in. Null until the canvas has mounted.
export const view = extract(state => {
  const hook = canvasHook(state.window)
  if (!hook) {
    return null
  }
  const { x, y, k } = hook.transform()
  const canvas = state.document.querySelector(CANVAS)
  const area = canvas ? rectOf(canvas) : null
  return {
    x: round(x),
    y: round(y),
    k: Math.round(k * 10000) / 10000,
    tier: hook.tier(),
    // At least one node is at least partly on screen.
    showsNode: area !== null && [...state.document.querySelectorAll(NODE)].some(node => {
      const box = rectOf(node)
      return box.right > area.left && box.left < area.right && box.bottom > area.top && box.top < area.bottom
    }),
  }
})

// The box each node is drawn in, in canvas units, so boxes compare the same at every pan and zoom.
export type NodeBox = Rect & {
  key: string
  // A fact showing its whole name on demand (hovered, focused, selected, found) is drawn over its neighbours.
  named: boolean
}

export function readBoxes({ document, window }: Page): NodeBox[] {
  const hook = canvasHook(window)
  const canvas = document.querySelector(CANVAS)
  if (!hook || !canvas) {
    return []
  }
  const { x, y, k } = hook.transform()
  const origin = canvas.getBoundingClientRect()
  return [...document.querySelectorAll<HTMLElement>(NODE)].map(node => {
    const box = node.getBoundingClientRect()
    return {
      key: node.dataset.node ?? '',
      named: node.classList.contains('named'),
      left: round((box.left - origin.left - x) / k),
      top: round((box.top - origin.top - y) / k),
      right: round((box.right - origin.left - x) / k),
      bottom: round((box.bottom - origin.top - y) / k),
    }
  })
}
export const boxes = extract(readBoxes)

// The two nodes a wire key joins, source first: `read:<fact>><rule>` or `produce:<rule>><fact>`.
export function wireEnds(key: string): { from: string; to: string } | null {
  const match = /^(read|produce):([^>]*)>(.*)$/.exec(key)
  if (!match) {
    return null
  }
  const [, kind, first, second] = match
  return kind === 'read'
    ? { from: `fact:${first}`, to: `rule:${second}` }
    : { from: `rule:${first}`, to: `fact:${second}` }
}

// Where each wire's line starts and stops, in canvas units. The line is null when the wire has no drawable path.
export const wires = extract(state => [...state.document.querySelectorAll(WIRE)].map(wire => {
  const line = wire.querySelector<SVGPathElement>('.wire-line')
  const length = line?.getAttribute('d') ? line.getTotalLength() : 0
  if (!line || !(length > 0)) {
    return { key: wire.getAttribute('data-edge') ?? '', line: null }
  }
  const start = line.getPointAtLength(0)
  const end = line.getPointAtLength(length)
  return {
    key: wire.getAttribute('data-edge') ?? '',
    line: { start: { x: round(start.x), y: round(start.y) }, end: { x: round(end.x), y: round(end.y) } },
  }
}))

// The toast, or null while none shows.
export const toast = extract(state => {
  const element = state.document.querySelector<HTMLElement>(TOAST)
  if (!element) {
    return null
  }
  const action = element.querySelector<HTMLElement>('[data-action="toast-action"]:not([hidden])')
  return {
    kind: element.dataset.kind ?? '',
    text: element.querySelector('.toast-message')?.textContent ?? '',
    // A receipt with a note stays until it is dismissed.
    stays: element.querySelector('.toast-note:not([hidden])') !== null,
    // The pointer rests on it or focus is in it, which pauses its timer.
    held: element.matches(':hover') || element.contains(state.document.activeElement),
    rect: rectOf(element),
    action: action ? { label: action.textContent ?? '', target: targetOf(state.document, action) } : null,
  }
})

// The History popover's entries, newest first. The list is drawn while the popover is closed too.
export const history = extract(state => {
  const rows = [...state.document.querySelectorAll<HTMLElement>('#history-popover .history-row')]
  return {
    ids: rows.map(row => row.dataset.key ?? ''),
    // The newest applied entry: what Undo takes back.
    current: rows.find(row => row.classList.contains('current'))?.dataset.key ?? null,
  }
})

export function samePositions(a: Record<string, Point>, b: Record<string, Point>, tolerance = 0.5): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => {
    const p = a[key]
    const q = b[key]
    return p !== undefined && q !== undefined && Math.abs(p.x - q.x) <= tolerance && Math.abs(p.y - q.y) <= tolerance
  })
}

export function sameKeys(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((key, i) => key === b[i])
}
