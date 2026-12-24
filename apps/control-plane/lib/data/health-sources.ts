import "server-only";

// Module sources drawn as sections with their freshness (System > Jobs under
// the job table, and a pack's pages): read the sources, then one section each.

import type { PulseHealthSource } from "@/components/pulse/HealthSources";
import type { SourceResult } from "@/lib/data/inbound";
import type { SourceTab } from "@/components/inbound/sources";
import { healthOf } from "@/lib/pages/source-health";

export async function toHealthSources(read: () => Promise<{ tabs: SourceTab[]; sources: Record<string, SourceResult> }>): Promise<PulseHealthSource[]> {
  try {
    const { tabs, sources } = await read();
    return tabs.map((tab) => healthOf(tab, sources[tab.id]));
  } catch {
    return []; // the rest of the page still renders
  }
}
