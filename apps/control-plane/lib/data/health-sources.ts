import "server-only";

// Module sources drawn as sections with their freshness (System > Jobs under
// the job table, and a pack's pages): read the sources, then one section each.

import type { PulseHealthSource } from "@/components/pulse/HealthSources";
import type { SourceResult } from "@/lib/data/inbound";
import type { SourceTab } from "@/components/inbound/sources";
import { describeFreshness } from "@/lib/format/freshness";

export async function toHealthSources(read: () => Promise<{ tabs: SourceTab[]; sources: Record<string, SourceResult> }>): Promise<PulseHealthSource[]> {
  try {
    const { tabs, sources } = await read();
    return tabs.map((tab) => {
      const src = sources[tab.id];
      return {
        tab,
        rows: src?.rows ?? [],
        freshness: describeFreshness(src),
        error: src?.error ?? (src && !src.rows.length ? src.hint : undefined) ?? null,
        failed: Boolean(src?.error),
        detail: src?.error ? src.detail ?? null : null,
      };
    });
  } catch {
    return []; // the rest of the page still renders
  }
}
