"use client";

// When a job runs: in words, on its own clock, in UTC and in the owner's time, and the editor that changes it (D34). It is saved for this
// workspace in dodd.config.yaml; the server checks an expression, and no change of a schedule starts a run.

import { useContext, useState } from "react";
import { PanelSection, ScheduleEditor } from "@dodd/ui";
import { RecordContext, useChange } from "@/components/page/record-context";
import { useLeaveGuard } from "@/components/shell/leave-guard";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { setJobSchedule } from "@/lib/api-client";
import { describeCron } from "@/lib/format/display";
import { clockWords, scheduleWords } from "@/lib/job-schedule";
import type { JobRecord } from "@/lib/pages/jobs";
import type { RecordView } from "@/lib/pages/record-view";
import { validZone } from "@/lib/zone-time";
import { nextRun } from "./job-words";
import { whyNot } from "@/components/page/away";

/** The zones that make sense for this job: its own, the owner's, UTC and the one it came with. */
function zonesFor(own: string | undefined, mine: string, defined: string | undefined) {
  const zones = [...new Set([own, mine, "UTC", defined])].filter((zone): zone is string => Boolean(validZone(zone)));
  return zones.map((value) => ({ value, label: value === mine ? `${value} (your time)` : value }));
}

export function JobSchedule({ job, ...at }: { job: RecordView<JobRecord>; level: 2 | 3 }) {
  const mine = useWorkspaceZone() ?? "UTC";
  const { change } = useChange();
  const [dirty, setDirty] = useState(false);
  const [said, say] = useState("");
  /** The editor says only that something is changed: each press and key in it, but for Tab, counts as another change. */
  const [changes, setChanges] = useState(0);
  const again = () => setChanges((n) => n + 1);
  useLeaveGuard(dirty ? "schedule" : null, useContext(RecordContext)?.param, changes);
  const st = job.state;
  if (!st) return null;
  const clock = { now: Date.parse(job.asOf), timeZone: mine };
  const next = nextRun(job, job, clock, true);

  /** The editor stays open with the reason when it fails. A failure that comes after somebody has moved on is a toast. */
  const save = async (cron: string | null, zone?: string) => {
    let failed: unknown;
    let skipped = false;
    say("");
    await change(() => setJobSchedule(job.id, cron, zone).then((r) => { skipped = r.skippedCatchup; }, (err: unknown) => { failed = err; throw err; }), `The schedule of “${job.name}” was not changed`);
    if (failed !== undefined) throw new Error(whyNot(failed));
    say(`Saved.${skipped ? " A run that this change made look missed was recorded as skipped." : ""}`);
  };

  return (
    <PanelSection title="Schedule" {...at}>
      {st.managedBy === "jobs" ? (
        <ScheduleEditor
          className="dodd-job-schedule" onClick={again} onInput={again} onKeyDown={(e) => { if (e.key !== "Tab") again(); }} label={job.name} cron={st.cron ?? ""} timezone={st.timezone ?? ""} localTimezone={mine} timezones={zonesFor(st.timezone, mine, st.definedTimezone)} now={clock.now}
          describe={describeCron} onSave={save} onDirtyChange={(is) => { setDirty(is); if (is) say(""); }}
          onReset={st.scheduleOverride || st.timezoneOverride ? () => save(null) : undefined}
        />
      ) : <p className="dodd-job-line">{scheduleWords(st, mine, clock.now) ?? "No schedule"}</p>}
      <p className="dodd-none dodd-job-clocks">
        <span>{clockWords(st, mine, clock.now)}</span>
        {next ? <span>Next run: {next}</span> : null}
      </p>
      {st.managedBy === "jobs" && (st.scheduleOverride || st.timezoneOverride) && st.definedCron ? (
        <p className="dodd-none">Changed in this workspace. The default is “{describeCron(st.definedCron) ?? st.definedCron}”{st.definedTimezone ? ` (${st.definedTimezone})` : ""}.</p>
      ) : null}
      <p role="status" className="dodd-none dodd-job-said">{said}</p>
    </PanelSection>
  );
}
