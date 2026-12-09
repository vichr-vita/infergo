// Find marks the match it counts, and shows it.
import { always } from '@antithesishq/bombadil'
import { extract } from '@antithesishq/bombadil/browser'
import { settled } from '../checkpoint.ts'
import { CANVAS, rectOf } from '../models.ts'

// The Find field while it is open: its count, and the node marked as the current match.
const find = extract(state => {
  const { document } = state
  const field = document.querySelector<HTMLInputElement>('#find')
  const canvas = document.querySelector(CANVAS)
  if (!field || !canvas || field.closest('[hidden]') !== null) {
    return null
  }
  const view = rectOf(canvas)
  return {
    query: field.value,
    // "3/7" for the third of seven matches, "0" for none, empty with no query.
    count: document.querySelector('#find-count')?.textContent ?? '',
    marked: [...document.querySelectorAll<HTMLElement>('[data-node][data-find-current]')].map(node => {
      const box = rectOf(node)
      return {
        key: node.dataset.node ?? '',
        onScreen: box.right > view.left && box.left < view.right && box.bottom > view.top && box.top < view.bottom,
      }
    }),
  }
})

// At rest, a count of "i/n" with i of 1 or more means exactly one node is
// marked, its name holds the query, and it is on screen. Any other count means none is marked.
export const findShowsItsMatch = always(() => {
  const now = find.current
  if (!settled() || now === null) {
    return true
  }
  const position = /^([1-9]\d*)\/\d+$/.exec(now.count)
  if (!position) {
    return now.marked.length === 0
  }
  const [match] = now.marked
  return now.marked.length === 1 && match !== undefined && match.onScreen
    && match.key.toLowerCase().includes(now.query.trim().toLowerCase())
})
