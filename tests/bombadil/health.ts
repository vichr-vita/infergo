// Bombadil's default properties, with replacements where the defaults do not fit the editor.
import { always, eventually, now } from '@antithesishq/bombadil'
import { extract } from '@antithesishq/bombadil/browser'
import { audit } from './checkpoint.ts'

export {
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
} from '@antithesishq/bombadil/browser/defaults/properties'

// The default noConsoleErrors, minus a reviewed ignore list. Every entry says why it is there.
const consoleErrors = extract(state => state.console
  .filter(entry => entry.level === 'error')
  .map(entry => entry.args
    .map(arg => (typeof arg === 'string' ? arg : JSON.stringify(arg)))
    .join(' ')))

const KNOWN_CONSOLE_NOISE: RegExp[] = [
  // Chrome logs every response with an error status. A refusal is the 409 the protocol
  // defines, and the page shows it as a toast.
  /^Failed to load resource: the server responded with a status of 409 /,
]

export const noUnexpectedConsoleErrors = always(() => consoleErrors.current
  .every(message => KNOWN_CONSOLE_NOISE.some(pattern => pattern.test(message))))

// The default noHttpErrorCodes only checks the page load, never an API call. A
// refusal is status 409 and a normal answer; any other error status means the
// page sent something the server could not take, or the server failed.
// Chrome keeps 250 resource timings by default, so the extractor drains the buffer.
const apiErrors = extract(state => {
  const performance = state.window.performance
  const failed: string[] = []
  for (const entry of performance.getEntriesByType('resource') as PerformanceResourceTiming[]) {
    if (entry.responseStatus >= 400 && entry.responseStatus !== 409 && entry.name.includes('/api/')) {
      failed.push(`${entry.responseStatus} ${new URL(entry.name).pathname}`)
    }
  }
  performance.clearResourceTimings()
  return failed
})

export const noApiErrors = always(() => apiErrors.current.length === 0)

// The server answered the last settle with its model and its saved positions.
export const serverAnswers = always(() => audit.current === null || audit.current.error === null)

// What the page shows while it waits: the boot screen, the compiler still
// checking, or the mark for a lost connection.
const waiting = extract(state => {
  const { document } = state
  const waits: string[] = []
  const boot = document.querySelector<HTMLElement>('#boot')
  if (boot && !boot.hidden) {
    waits.push(`boot: ${boot.textContent}`)
  }
  if (document.querySelector('#evaluator')?.getAttribute('data-state') === 'checking') {
    waits.push('checking')
  }
  const connection = document.querySelector<HTMLElement>('#connection')
  if (connection && !connection.hidden) {
    waits.push('connection lost')
  }
  return waits
})

// Whatever the page waits for arrives.
export const noStuckLoading = always(
  now(() => waiting.current.length > 0).implies(eventually(() => waiting.current.length === 0).within(20, 'seconds')),
)
