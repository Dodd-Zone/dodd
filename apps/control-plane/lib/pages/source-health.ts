// How one source of a pack was read, for the list of its records (components/pulse/HealthSources.tsx). Pure; pinned by
// scripts/provider-detail.selftest.ts.

import type { SourceTab } from "@/components/inbound/sources";
import type { PulseHealthSource } from "@/components/pulse/HealthSources";
import type { SourceResult } from "@/lib/data/inbound";
import { describeFreshness } from "@/lib/format/freshness";

/** What can be done about a source that is not read as it should be. */
function todoOf(src: SourceResult | undefined): string {
  // The pack's own code or table is refused (lib/dashboard-provider.ts, lib/dashboard-table.ts, lib/data/inbound.ts): no fetch repairs that.
  if (/\bdashboard (provider|presenter|table)\b/i.test(src?.error ?? "")) return "Look for a newer version of its pack under System > Versions";
  if (src?.fetchStatus?.state === "off") return "Give its fetcher what it lacks, then retry";
  const p = src?.producer;
  if (!p || p.missing) return "Retry, or wait until it is fetched again";
  return p.managedBy === "jobs" && !p.enabled ? `Turn the job ${p.job} on under System > Jobs and run it, then retry` : `Run the job ${p.job} under System > Jobs, then retry`;
}

export function healthOf(tab: SourceTab, src: SourceResult | undefined): PulseHealthSource {
  const tried = src?.fetchStatus?.state === "failed";
  // Not there yet, or the last fetch failed and there is nothing from before: nobody knows how many records it has, so it never stands there with 0.
  const never = !src || (!src.error && !src.rows.length && (tried || (!src.fetchedAt && Boolean(src.hint || src.fetchStatus?.state === "off"))));
  return {
    tab,
    rows: src?.rows ?? [],
    freshness: describeFreshness(src),
    error: src?.error ?? (src && !src.rows.length ? src.hint : undefined) ?? (!never ? null : src?.fetchedAt ? "The last fetch failed, and the one before it brought no records." : "It was never read here."),
    failed: never || Boolean(src.error),
    unfetched: Boolean(src?.unfetched),
    todo: never || src.error || tried ? todoOf(src) : null,
    detail: src?.error ? src.detail ?? null : null,
  };
}
