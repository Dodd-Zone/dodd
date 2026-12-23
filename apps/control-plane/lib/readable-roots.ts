// The module folders that can be opened. A folder that is there and can't be (no permission, a file in its place) ends the discovery of
// every other pack too, so the readers of Versions and updates leave it out and the page names it (lib/data/version-sources.ts).

import fs from "node:fs";

/** What is in a folder; null when it is not there or can't be opened. */
export function entriesOf(dir: string): string[] | null {
  try {
    return fs.readdirSync(dir);
  } catch {
    return null;
  }
}

/** A folder that is not there stays: it holds nothing, and discovery skips it. */
export const readableRoots = (roots: string[]): string[] => roots.filter((dir) => entriesOf(dir) || !fs.existsSync(dir));
