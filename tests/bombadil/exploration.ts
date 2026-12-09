// What the explorer may do, and how often.
//
// Nothing is off limits: the ruleset is a throwaway copy, the code editor is a
// script that only logs, and the page has no link that leaves it. Delete and
// Organize stay rare so a round keeps a ruleset and an arrangement worth checking.
import { isAction, type Range } from '@antithesishq/bombadil/actions'
import { actions, extract, weighted, type Point } from '@antithesishq/bombadil/browser'
import { clicks, inputs, reload, scroll } from '@antithesishq/bombadil/browser/defaults/actions'
import {
  checkpoint,
  checkpointing,
  organizeRect,
  redoRect,
  settleChange,
  settledSteps,
  settleIdle,
  undoRect,
} from './checkpoint.ts'
import { canvasKeys, chords, finds, moves, opens, pans, selects, tileDrags, typing, typingFocus, wirings } from './editorActions.ts'
import { inside, toast, type Rect } from './models.ts'
import { watchToast, watching, watchingToast } from './watch.ts'

// A click template's point is a pair of numbers once Bombadil has found the element.
function within({ x, y }: Point<Range>, rect: Rect | null): boolean {
  return typeof x === 'number' && typeof y === 'number' && inside({ x, y }, rect)
}

// Bombadil's clicks on every button and field, split by where they land so each part gets its own weight.
function clicksIn(rect: () => Rect | null) {
  return clicks.filter(action => isAction(action, 'Click') && within(action.Click.point, rect()))
}
const toastRect = () => toast.current?.rect ?? null
const sequenceRects = [undoRect, redoRect, organizeRect, toastRect]
const toastClicks = clicksIn(toastRect)
const organizeClicks = clicksIn(organizeRect)
const undoRedoClicks = clicks.filter(action => isAction(action, 'Click')
  && (within(action.Click.point, undoRect()) || within(action.Click.point, redoRect())))
const otherClicks = clicks.filter(action => !(isAction(action, 'Click')
  && sequenceRects.some(rect => within(action.Click.point, rect()))))

// The dialog with the keyboard shortcuts is modal: until it closes, only its own button does anything.
const modal = extract(state => state.document.querySelector('dialog[open]') !== null)

// A state with no available action ends the round with "no actions available".
const idle = actions(() => ['Wait'])

const gestures = weighted([
  [30, otherClicks],
  [6, toastClicks],
  [1, organizeClicks],
  [4, undoRedoClicks],
  [12, selects],
  [2, opens],
  [16, moves],
  [16, wirings],
  [8, tileDrags],
  [3, pans],
  [10, canvasKeys],
  [3, chords],
  [4, finds],
  [3, scroll],
  [1, reload],
  [2, idle],
  [3, settleIdle],
  [2, watchToast],
])

// With the keyboard in a text field, the next move is mostly more text or
// Enter, so forms get finished. The rest keeps a field that Enter does not
// close, such as Find, from holding the explorer.
const filling = weighted([
  [12, typing],
  [1, inputs],
  [3, otherClicks],
  [3, gestures],
])

const exploring = weighted([
  [2, gestures.when(() => !typingFocus() && !modal.current)],
  [2, filling.when(() => typingFocus() && !modal.current)],
  [2, weighted([[4, otherClicks], [1, idle]]).when(() => modal.current)],
  // Right after a settle, one time in three the next step continues a sequence: a reload, an undo, or the redo after an undo.
  [1, settledSteps.when(() => !modal.current)],
])

// While the page has a change the server was not asked about, a settle is the
// likely next step. A little weight stays on exploring, so a second change
// sometimes lands before the first is checked.
const pending = weighted([
  [3, settleChange],
  [1, exploring],
])

// Bombadil ends the round with "value must not be negative" when a generator
// offers an action with a negative number in it. The generators take their
// points through `pressedAt`, which keeps such points out; this drops whatever
// still gets through, because one such action costs the whole round.
function hasNegative(value: unknown): boolean {
  if (typeof value === 'number') {
    return value < 0
  }
  return typeof value === 'object' && value !== null && Object.values(value).some(hasNegative)
}

// A running sequence or watch picks every step. Otherwise the explorer explores.
const everything = weighted([
  [200, checkpoint],
  [200, watching.when(() => !checkpointing())],
  [200, pending.when(() => !checkpointing() && !watchingToast())],
  [1, idle],
])

export const exploration = everything.filter(action => !hasNegative(action))
