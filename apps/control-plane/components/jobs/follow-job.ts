import type { JobRecord } from "@/lib/pages/jobs";
import type { RecordView } from "@/lib/pages/record-view";

/** What a new reading leaves of the last one. The state and the runs are read apart from the definition, and stay when they can't be read for once. */
export function followJob(was: RecordView<JobRecord>, now: RecordView<JobRecord>): RecordView<JobRecord> {
  if (now.missing) return now;
  const lost = !now.state && now.restart !== "added" && was.state;
  return { ...now, ...(lost ? { state: was.state, about: was.about, onSince: was.onSince, lastTokens: was.lastTokens, before: true as const } : {}), runs: now.runs ?? was.runs };
}
