// The contract between the shell (main.ts) and the regions: the graph, the
// inspector, and history. Each region directory exports `mount: Region` from
// its index.ts. main.ts calls every mount once, after the first model has
// loaded, with a root element the region owns for the page's lifetime.
import type { Store } from './store';

/** What the shell offers regions besides the store. */
export interface Shell {
  /** Speaks text through the page's polite live region. The shell already announces receipts, refusals, holds, and error counts. */
  announce(text: string): void;
}

/**
 * Mounts a region into `root`. The region subscribes with `store.watch`,
 * renders into `root` only, sends input to store actions, and never touches
 * another region's DOM. It must obey the focus rule in README.md.
 */
export type Region = (root: HTMLElement, store: Store, shell: Shell) => void;
