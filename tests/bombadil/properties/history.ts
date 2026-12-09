// Undo writes the previous bytes of the Go files back, and Redo the bytes Undo took.
// Both are compared through the file hashes in the server's model, and through the graph on the canvas.
import { always, next } from '@antithesishq/bombadil'
import { audit, checkpointing, clickedRedo, clickedUndo, settleTag, settled } from '../checkpoint.ts'
import { graph, history, sameKeys } from '../models.ts'

const capture = () => ({
  files: JSON.stringify(audit.current?.files),
  graph: graph.current,
  history: history.current,
})
type Captured = ReturnType<typeof capture>

const same = (before: Captured, after: Captured) => before.files === after.files
  && sameKeys(before.graph.nodes, after.graph.nodes)
  && sameKeys(before.graph.wires, after.graph.wires)

// The sequence is settle -> Undo -> settle -> Redo -> settle (see checkpoint.ts).
// A refused Undo leaves the history where it was, and then nothing is compared.
export const redoRestoresWhatUndoTook = always(() => {
  if (!settled()) {
    return true
  }
  const before = capture()
  return next(() => !clickedUndo() || next(() => {
    if (!settled() || settleTag() !== 'undone' || history.current.current === before.history.current) {
      return true
    }
    return next(() => !clickedRedo() || next(() => {
      if (!settled() || history.current.current !== before.history.current) {
        return true
      }
      return same(before, capture())
    }))
  }))
})

// The sequence is settle -> one change -> settle -> Undo -> settle. The change
// counts when it added exactly one entry on top of the history and made it current.
export const undoRestoresTheChange = always(() => {
  if (!settled()) {
    return true
  }
  const before = capture()
  return next(() => checkpointing() || next(() => {
    const changed = history.current
    const [newest, previous] = changed.ids
    if (!settled() || newest === undefined || before.history.ids.includes(newest) || changed.current !== newest
      || (previous ?? null) !== before.history.current) {
      return true
    }
    return next(() => !clickedUndo() || next(() => {
      if (!settled() || history.current.current !== before.history.current) {
        return true
      }
      return same(before, capture())
    }))
  }))
})
