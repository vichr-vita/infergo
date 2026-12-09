// What the page shows is what the server stored: after the page has settled, a
// reload brings back the same graph, the same arrangement and the same view.
//
// The sequence is settle -> Reload -> settle (see checkpoint.ts).
import { always, next, type Formula } from '@antithesishq/bombadil'
import { audit, reloaded, settled } from '../checkpoint.ts'
import { graph, positions, sameKeys, samePositions, view } from '../models.ts'

// `capture` returns what a reload must restore, or null while the page is not in such a state.
function survivesReload<Shown>(capture: () => Shown | null, same: (before: Shown, after: Shown) => boolean): Formula {
  return always(() => {
    const before = settled() ? capture() : null
    if (before === null) {
      return true
    }
    // The explorer may do something else than reload.
    return next(() => !reloaded() || next(() => {
      if (!settled()) {
        return true
      }
      const after = capture()
      return after !== null && same(before, after)
    }))
  })
}

// The same rules, facts and wires, built from the same bytes on disk.
export const graphSurvivesReload = survivesReload(
  () => ({ graph: graph.current, files: JSON.stringify(audit.current?.files) }),
  (before, after) => before.files === after.files
    && sameKeys(before.graph.nodes, after.graph.nodes)
    && sameKeys(before.graph.wires, after.graph.wires),
)

// Every node where it was. Before the page first saves an arrangement there is
// no layout file, and a reload lays the graph out afresh, so nothing is compared.
export const positionsSurviveReload = survivesReload(
  () => (Object.keys(audit.current?.layout ?? {}).length > 0 ? positions.current : null),
  (before, after) => samePositions(before, after),
)

// The same pan and zoom. The page keeps its view per ruleset and uses it on
// load only while it still shows a node.
export const viewSurvivesReload = survivesReload(
  () => (view.current?.showsNode ? view.current : null),
  (before, after) => Math.abs(before.x - after.x) <= 1 && Math.abs(before.y - after.y) <= 1 && Math.abs(before.k - after.k) <= 0.001,
)
