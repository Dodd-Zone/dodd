// Why an Inbound source counts as failed, as one plain sentence plus the raw reason for a Details fold (design review
// S3). A source fails three ways: its reader threw (`error`, maybe with the provider's own `detail`), its fetcher
// wrote a failed status file (the old cache is kept), or the job that refreshes it is not installed. The last two
// have no `error`, so the sentence comes from the fetch status or the producer. Pure. Pinned by
// scripts/plain-problem.selftest.ts.

import type { SourceResult } from "@/lib/data/inbound";
import { ago } from "@/lib/format/display";
import { plainProblem, type PlainProblem } from "@/lib/format/plain-problem";

export interface SourceFailure extends PlainProblem {
  /** The reader failed (the source "could not be read"); otherwise the data is only out of date. */
  unread: boolean;
}

export function sourceFailure(label: string, src: SourceResult | undefined): SourceFailure {
  if (src?.error) {
    // A provider that gives its own `detail` already wrote a plain `error`; otherwise it may be a tool's words.
    if (src.detail) return { lead: src.error, detail: src.detail, unread: true };
    return { ...plainProblem(src.error, `${label} returned an error.`), unread: true };
  }
  const fs = src?.fetchStatus;
  if (fs?.state === "failed") {
    const shown = src?.fetchedAt ? ` Showing data from ${ago(src.fetchedAt)}.` : "";
    return { lead: `The last fetch failed ${ago(fs.at)}.${shown}`, detail: fs.reason || undefined, unread: false };
  }
  const p = src?.producer;
  if (p?.missing) {
    const shown = src?.fetchedAt ? ` Showing data from ${ago(src.fetchedAt)}.` : "";
    return { lead: `Its job ${p.job} is not installed, so nothing refreshes it.${shown}`, unread: false };
  }
  return { lead: `${label} could not be read.`, unread: true };
}
