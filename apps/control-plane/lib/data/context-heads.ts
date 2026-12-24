// The heads of the workspace's documents, kept while the dashboard runs. A search for documents by their headers still looks at every
// such file each time, and opens only one whose dates, size or file number have changed. The counter and the pages share them.

import type { Heads } from "@dodd/project-context";

export const contextHeads: Heads = new Map();
