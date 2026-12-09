// Wires and nodes are drawn where the canvas holds them.
import { always } from '@antithesishq/bombadil'
import { extract } from '@antithesishq/bombadil/browser'
import { settled } from '../checkpoint.ts'
import { NODE, WIRE, canvasHook, readBoxes, wireEnds, type Point, type Rect } from '../models.ts'

// A wire's line leaves its source's edge and stops an arrowhead (6 units) short of its target's edge.
const START_SLACK = 2
const END_SLACK = 8

const distanceTo = (point: Point, box: Rect) => Math.hypot(
  Math.max(box.left - point.x, 0, point.x - box.right),
  Math.max(box.top - point.y, 0, point.y - box.bottom),
)

// The wires that do not join the two nodes their key names, each with what is wrong.
const looseWires = extract(state => {
  const boxes = new Map(readBoxes(state).map(box => [box.key, box]))
  return [...state.document.querySelectorAll(WIRE)].flatMap(wire => {
    const key = wire.getAttribute('data-edge') ?? ''
    const ends = wireEnds(key)
    const from = ends && boxes.get(ends.from)
    const to = ends && boxes.get(ends.to)
    if (!from || !to) {
      return [`${key}: a node it joins is not on the canvas`]
    }
    const line = wire.querySelector<SVGPathElement>('.wire-line')
    const length = line?.getAttribute('d') ? line.getTotalLength() : 0
    if (!line || !(length > 0)) {
      return [`${key}: no line`]
    }
    const start = distanceTo(line.getPointAtLength(0), from)
    const end = distanceTo(line.getPointAtLength(length), to)
    return start > START_SLACK || end > END_SLACK
      ? [`${key}: starts ${Math.round(start)} from ${ends.from}, ends ${Math.round(end)} from ${ends.to}`]
      : []
  })
})

// At rest, every wire runs from the node that is its source to the node that is its target.
export const wiresAttachToNodes = always(() => !settled() || looseWires.current.length === 0)

// Positions, the view and the drawn paths that are not finite numbers.
const notFinite = extract(state => {
  const hook = canvasHook(state.window)
  if (!hook) {
    return []
  }
  const found: string[] = []
  const { x, y, k } = hook.transform()
  if (![x, y, k].every(Number.isFinite) || k <= 0) {
    found.push(`view ${x},${y},${k}`)
  }
  for (const [key, point] of Object.entries(hook.positions())) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      found.push(`position of ${key}`)
    }
  }
  for (const node of state.document.querySelectorAll<HTMLElement>(NODE)) {
    if (/NaN|Infinity/.test(node.style.transform)) {
      found.push(`transform of ${node.dataset.node}`)
    }
  }
  for (const path of state.document.querySelectorAll('.graph-wires path')) {
    if (/NaN|Infinity/.test(path.getAttribute('d') ?? '')) {
      found.push(`path of ${path.closest('[data-edge]')?.getAttribute('data-edge') ?? 'a wire shown whole'}`)
    }
  }
  return found
})

// The canvas never computes a position, a view or a path that is not a number.
export const canvasStaysFinite = always(() => notFinite.current.length === 0)
