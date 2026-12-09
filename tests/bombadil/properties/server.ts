// The page and the server agree. The server's model is parsed from the Go
// files on disk and its layout is infergo.layout.json, so these two say that
// creating, wiring, renaming and deleting reach the Go source and the canvas
// alike, and that moving a node reaches the layout file.
import { always } from '@antithesishq/bombadil'
import { extract } from '@antithesishq/bombadil/browser'
import { settled, type Audit } from '../checkpoint.ts'
import { readGraph, readPositions } from '../models.ts'

// The audit and the page it describes are compared inside the page, so a trace shows what differed.
const drift = extract(state => {
  const server = (state.window as Window & { __bombadilAudit?: Audit }).__bombadilAudit
  if (!server) {
    return null
  }
  const page = readGraph(state)
  const difference = (drawn: string[], expected: string[]) => ({
    // Drawn twice, or drawn without being in the server's model.
    extra: drawn.filter((key, i) => !expected.includes(key) || drawn.indexOf(key) !== i),
    missing: expected.filter(key => !drawn.includes(key)),
  })
  const positions = readPositions(state)
  // The page writes no layout until the first move, Organize or new node, and then it writes every node.
  const arranged = server.rearranged || Object.keys(server.layout).length > 0
  const unsaved = arranged
    ? page.nodes.filter(key => {
      const saved = server.layout[key]
      const shown = positions[key]
      return !saved || !shown || Math.abs(saved.x - shown.x) > 0.5 || Math.abs(saved.y - shown.y) > 0.5
    })
    : []
  return { nodes: difference(page.nodes, server.nodes), wires: difference(page.wires, server.wires), unsaved }
})

const empty = (difference: { extra: string[]; missing: string[] }) => difference.extra.length === 0 && difference.missing.length === 0

// At rest, the canvas draws exactly the rules, facts and wires of the server's model, each once.
export const graphMatchesServer = always(() => {
  const now = drift.current
  return !settled() || now === null || (empty(now.nodes) && empty(now.wires))
})

// At rest, once a node has moved or an arrangement has been saved, every node on the canvas is saved where the canvas holds it.
export const positionsAreSaved = always(() => {
  const now = drift.current
  return !settled() || now === null || now.unsaved.length === 0
})
