// Organize lays out the whole graph, and its Undo puts every node back.
import { always, next } from '@antithesishq/bombadil'
import { extract } from '@antithesishq/bombadil/browser'
import { clickedIn, clickedOrganize, organizeUndo, settleTag, settled } from '../checkpoint.ts'
import { positions, readBoxes, samePositions } from '../models.ts'

// Pairs of nodes whose drawn boxes overlap by more than half a canvas unit. A
// fact that shows its whole name on demand is drawn over its neighbours on
// purpose, so it is left out.
const overlaps = extract(state => {
  const drawn = readBoxes(state).filter(box => !box.named)
  const found: string[] = []
  for (const [i, a] of drawn.entries()) {
    for (const b of drawn.slice(i + 1)) {
      if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) {
        found.push(`${a.key} / ${b.key}`)
      }
    }
  }
  return found
})

// The sequence is Organize -> settle (see checkpoint.ts): once the page is at rest, no two nodes overlap.
export const organizeLeavesNoOverlap = always(() => !settled() || settleTag() !== 'organized' || overlaps.current.length === 0)

// The sequence is settle -> Organize -> the toast's Undo -> settle: every node
// is back where it was before Organize. The nodes glide for 200 ms both ways,
// so the positions are compared at rest.
export const organizeUndoRestoresPositions = always(() => {
  if (!settled()) {
    return true
  }
  const before = positions.current
  return next(() => {
    const undo = clickedOrganize() ? organizeUndo() : null
    if (undo === null) {
      return true
    }
    return next(() => !clickedIn(undo.rect) || next(() => !settled() || samePositions(before, positions.current)))
  })
})
