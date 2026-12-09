// Undo writes the previous bytes of the Go files back, and Redo the bytes Undo took.
import { always } from '@antithesishq/bombadil'
import { audit, settled } from '../checkpoint.ts'

// At rest, the Go files hash to what they hashed to the last time the same history entry was the newest applied one.
// `settle` keeps the first hashes seen at each entry (see `rewrittenSince` in checkpoint.ts), so this compares every
// Undo, Redo and step in the History popover with the state it claims to return to. The graph on the canvas follows
// from the files through graphMatchesServer.
export const historyStepsRestoreTheFiles = always(() => !settled() || audit.current === null || audit.current.rewritten === null)
