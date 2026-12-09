// The toast tells and offers, and never gets in the way: it covers no control,
// and it leaves by itself unless it says something is left to finish.
import { always } from '@antithesishq/bombadil'
import { extract } from '@antithesishq/bombadil/browser'
import { TOAST, centreOf, inside, rectOf } from '../models.ts'
import { STALE_AFTER_MILLIS, watched } from '../watch.ts'

// Nothing was done for longer than a toast lives, and it is still there.
export const toastLeaves = always(() => watched.current < STALE_AFTER_MILLIS)

// The controls whose middle the toast covers. Nodes are left out, because the canvas pans under the toast.
const covered = extract(state => {
  const { document } = state
  const element = document.querySelector(TOAST)
  if (!element) {
    return []
  }
  const area = rectOf(element)
  return [...document.querySelectorAll<HTMLElement>('button, input, textarea, select, [role="switch"], [role="option"]')].flatMap(control => {
    if (element.contains(control) || control.closest('.graph-nodes') !== null || control.matches(':disabled') || !control.checkVisibility({ visibilityProperty: true })) {
      return []
    }
    const middle = centreOf(rectOf(control))
    const hit = inside(middle, area) ? document.elementFromPoint(middle.x, middle.y) : null
    return hit !== null && element.contains(hit)
      ? [control.getAttribute('aria-label') ?? control.dataset.action ?? control.id ?? control.tagName]
      : []
  })
})

// A press on any control lands on that control, not on the toast.
export const toastCoversNoControl = always(() => covered.current.length === 0)
