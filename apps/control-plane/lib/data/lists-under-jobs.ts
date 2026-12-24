import "server-only";

// Which lists of packs stand under System > Jobs, from their declarations alone: no source is read.
// Pinned by scripts/old-urls.selftest.ts.

import { contributions, sourcesShut } from "@/lib/data/contributions";
import { pulseSources } from "@/lib/data/inbound";

/** Their ids. Null: the settings, a pack, a module or a declaration can't be read, so there may be more. */
export function listsUnderJobs(): string[] | null {
  try {
    return sourcesShut() || contributions().sourcesUnread ? null : pulseSources().map((s) => s.id);
  } catch {
    return null;
  }
}
