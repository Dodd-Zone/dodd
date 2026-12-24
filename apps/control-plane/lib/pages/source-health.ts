// How one source of a pack was read, for the list of its records (components/pulse/HealthSources.tsx). Pure; pinned by
// scripts/provider-detail.selftest.ts.

import type { SourceTab } from "@/components/inbound/sources";
import type { PulseHealthSource } from "@/components/pulse/HealthSources";
import type { SourceResult } from "@/lib/data/inbound";
import { describeFreshness } from "@/lib/format/freshness";

export function healthOf(tab: SourceTab, src: SourceResult | undefined): PulseHealthSource {
  // Not there yet, or its folder may not be entered: nobody knows how many records it has, so it never stands there with 0.
  const never = !src || (!src.error && !src.rows.length && !src.fetchedAt && Boolean(src.hint || (src.fetchStatus && src.fetchStatus.state !== "ok")));
  return {
    tab,
    rows: src?.rows ?? [],
    freshness: describeFreshness(src),
    error: src?.error ?? (src && !src.rows.length ? src.hint : undefined) ?? (never ? "It was never read here." : null),
    failed: never || Boolean(src.error),
    job: src?.producer && !src.producer.missing ? src.producer.job : null,
    detail: src?.error ? src.detail ?? null : null,
  };
}
