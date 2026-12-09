// Find's matches on the canvas: which nodes match, in what order Enter steps
// through them, and the count the Find field shows. Pure, so it is unit
// tested; index.ts marks and reveals the current match.
import type { Rect } from './layout';

/** The matching node keys in reading order: left to right by column, then top to bottom. */
export function orderMatches(rects: ReadonlyMap<string, Rect>, matches: Iterable<string>): string[] {
  const far = { x: Infinity, y: Infinity };
  return [...matches].sort((a, b) => {
    const p = rects.get(a) ?? far, q = rects.get(b) ?? far;
    return p.x - q.x || p.y - q.y || (a < b ? -1 : a > b ? 1 : 0);
  });
}

/** The match `delta` steps from `current`, wrapping around. With no current match, the first (or the last, stepping back). */
export function stepMatch(matches: readonly string[], current: string | undefined, delta: 1 | -1): string | undefined {
  if (!matches.length) return undefined;
  const at = current === undefined ? -1 : matches.indexOf(current);
  if (at < 0) return delta > 0 ? matches[0] : matches[matches.length - 1];
  return matches[(at + delta + matches.length) % matches.length];
}

/** The Find field's count: "3/7" for the third of seven matches, "0" for none, empty with no query. */
export function matchCount(query: string, matches: readonly string[], current: string | undefined): string {
  if (!query) return '';
  if (!matches.length) return '0';
  return `${current === undefined ? 0 : matches.indexOf(current) + 1}/${matches.length}`;
}
