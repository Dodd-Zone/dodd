// One line saying how old a cached source is and whether anything will
// refresh it. Inbound rendered Jira, Slack and Calendar rows fetched on 09-05
// as if they were current, with the job behind them switched off; this is the
// line that says so. Pure (no server imports), so client surfaces can use it.

import type { SourceResult } from "@/lib/data/inbound";
import { ago } from "@/lib/format/display";

export interface FreshnessLine {
  text: string;
  tone: "muted" | "warn" | "danger";
}

export function describeFreshness(src: SourceResult | undefined): FreshnessLine | null {
  if (!src) return null;
  const p = src.producer;
  const fs = src.fetchStatus;
  // The fetcher's own report outranks the job state: a job can be on and
  // succeeding while this one source has no credential or keeps failing.
  if (fs?.state === "off") {
    const when = src.fetchedAt ? `data from ${ago(src.fetchedAt)} · ` : "";
    return { text: `${when}fetcher is off: ${fs.reason ?? "credential not set"}`, tone: "warn" };
  }
  if (fs?.state === "failed") {
    const when = src.fetchedAt ? `showing data from ${ago(src.fetchedAt)} · ` : "";
    return { text: `${when}last fetch failed ${ago(fs.at)}: ${fs.reason ?? "unknown error"}`, tone: "danger" };
  }
  if (!src.fetchedAt) return null;
  const when = src.cached ? `fetched ${ago(src.fetchedAt)}` : `live, fetched ${ago(src.fetchedAt)}`;
  // A guessed time says so: the file's mtime moves whenever the file is touched.
  const guess = src.fetchedFrom === "mtime" ? " (file time)" : "";
  if (p?.missing) {
    return { text: `${when}${guess} · its job ${p.job} is not installed`, tone: "danger" };
  }
  if (p?.schedulerOff) {
    return { text: `${when}${guess} · scheduler is off`, tone: "warn" };
  }
  if (p && p.managedBy === "jobs" && !p.enabled) {
    const last = p.lastSuccessAt ? `, last success ${ago(p.lastSuccessAt)}` : "";
    // Attention, not critical: switching a job off is a choice, the data is only old
    // (red is kept for errors: a failed fetch, a job that is not installed).
    return { text: `${when}${guess} · ${p.job} is switched off${last}, nothing refreshes this`, tone: "warn" };
  }
  const by = p ? ` by ${p.job}` : "";
  return { text: `${when}${by}${guess}`, tone: src.stale ? "warn" : "muted" };
}
