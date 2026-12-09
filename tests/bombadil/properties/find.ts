// Find marks the match it counts, and shows the match it chooses.
import { always } from '@antithesishq/bombadil'
import { extract } from '@antithesishq/bombadil/browser'
import { settleTag, settled } from '../checkpoint.ts'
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

const counted = (count: string) => /^[1-9]\d*\/\d+$/.test(count)

// At rest, a count of "i/n" with i of 1 or more means exactly one node is
// marked and its name holds the query. Any other count means none is marked.
export const findMarksItsMatch = always(() => {
  const now = find.current
  if (!settled() || now === null) {
    return true
  }
  if (!counted(now.count)) {
    return now.marked.length === 0
  }
  const [match] = now.marked
  return now.marked.length === 1 && match !== undefined && match.key.toLowerCase().includes(now.query.trim().toLowerCase())
})

// The sequence is a new query or Enter in Find -> settle (see checkpoint.ts): the match Find chose is on screen.
// Later the author may pan away from it, so only this settle is judged.
export const findShowsTheMatchItChooses = always(() => {
  const now = find.current
  return !settled() || settleTag() !== 'found' || now === null || !counted(now.count) || now.marked.every(match => match.onScreen)
})
