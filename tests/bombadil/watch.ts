// Watching a toast: a run of actions that only wait, so a property can tell
// that a toast stayed longer than it lives. The explorer acts several times a
// second and every action may bring a new toast, so nothing else can.
import { actions, extract, registerCustomAction } from '@antithesishq/bombadil/browser'
import { TOAST, toast } from './models.ts'

// A toast leaves after 6 seconds (2 after Edit) unless the pointer or the focus holds it.
export const STALE_AFTER_MILLIS = 9_000
// Bombadil gives up on an action after about 5 seconds, so a watch is a run of short steps.
const WATCH_STEP_MILLIS = 3_000

type WatchWindow = Window & {
  // The toast under watch and when the watch began.
  __bombadilWatch?: { text: string; since: number }
}

// Keeps the page as it is until the toast is gone, or for one step. The
// explorer acts several times a second, and every action may bring a new
// toast, so only a run of watches can tell that one stayed too long.
const watch = registerCustomAction('watch', async (document, window) => {
  const store = window as WatchWindow
  const text = document.querySelector(TOAST)?.textContent ?? null
  if (text === null) {
    delete store.__bombadilWatch
    return
  }
  if (store.__bombadilWatch?.text !== text) {
    store.__bombadilWatch = { text, since: Date.now() }
  }
  const end = Date.now() + WATCH_STEP_MILLIS
  while (Date.now() < end && document.querySelector(TOAST)?.textContent === text) {
    await new Promise(resolve => window.setTimeout(resolve, 250))
  }
})

// How long the toast on screen has been watched without a break, in
// milliseconds. Zero when no watch is running, when the toast changed, and
// when it may stay: held by the pointer or the focus, or carrying a note.
export const watched = extract(state => {
  const store = state.window as WatchWindow
  const last = state.lastAction
  const running = typeof last === 'object' && last !== null && 'Custom' in last && last.Custom.name === 'watch'
  if (!running) {
    delete store.__bombadilWatch
    return 0
  }
  const element = state.document.querySelector<HTMLElement>(TOAST)
  const under = store.__bombadilWatch
  if (!element || !under || element.textContent !== under.text) {
    return 0
  }
  const held = element.matches(':hover') || element.contains(state.document.activeElement)
  const stays = element.querySelector('.toast-note:not([hidden])') !== null
  return held || stays ? 0 : Date.now() - under.since
})

// Starts a watch on a toast that should leave by itself. exploration.ts gives it a weight.
export const watchToast = actions(() => [watch()]).when(() => {
  const shown = toast.current
  return shown !== null && !shown.stays && !shown.held
})

// True while a watch runs: the next action is another step of it.
export const watchingToast = () => watched.current > 0 && watched.current < STALE_AFTER_MILLIS + WATCH_STEP_MILLIS
export const watching = actions(() => [watch()]).when(watchingToast)
