"use client";

// Change when a job runs, in words: every hour at :MM, every day, weekdays or
// one day a week at HH:MM, or a cron expression. Saved as an override in
// dodd.config.yaml (jobs.<name>.cron); "Use the default" removes it. The
// server validates the expression and never starts a run because of the change.

import { useMemo, useState } from "react";
import { setJobSchedule } from "@/lib/api-client";
import { describeCron } from "@/lib/format/display";
import { Select } from "@/components/primitives/Select";
import { TimePicker } from "@/components/primitives/TimePicker";

type Mode = "hourly" | "daily" | "weekdays" | "weekly" | "custom";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface ScheduleDraft {
  mode: Mode;
  hour: number;
  minute: number;
  dow: number;
  custom: string;
}

/** Read an expression back into the preset that produces it; anything else is custom. */
export function draftOf(cron: string | null): ScheduleDraft {
  const base: ScheduleDraft = { mode: "daily", hour: 9, minute: 0, dow: 1, custom: cron ?? "" };
  if (!cron) return base;
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5 || !/^\d+$/.test(f[0])) return { ...base, mode: "custom" };
  const minute = Number(f[0]);
  if (f[1] === "*" && f[2] === "*" && f[3] === "*" && f[4] === "*") return { ...base, mode: "hourly", minute };
  if (!/^\d+$/.test(f[1]) || f[2] !== "*" || f[3] !== "*") return { ...base, mode: "custom" };
  const hour = Number(f[1]);
  if (f[4] === "*") return { ...base, mode: "daily", hour, minute };
  if (f[4] === "1-5") return { ...base, mode: "weekdays", hour, minute };
  if (/^[0-6]$/.test(f[4])) return { ...base, mode: "weekly", hour, minute, dow: Number(f[4]) };
  return { ...base, mode: "custom" };
}

function cronOf(d: ScheduleDraft): string {
  switch (d.mode) {
    case "hourly":
      return `${d.minute} * * * *`;
    case "daily":
      return `${d.minute} ${d.hour} * * *`;
    case "weekdays":
      return `${d.minute} ${d.hour} * * 1-5`;
    case "weekly":
      return `${d.minute} ${d.hour} * * ${d.dow}`;
    default:
      return d.custom.trim();
  }
}

const pad = (n: number) => String(n).padStart(2, "0");

export function ScheduleEditor({
  job,
  cron,
  override,
  definedCron,
  timezone,
  draft: d,
  onDraft: setD,
  failed,
  onFailed,
  gone,
  onSaved,
  onCancel,
}: {
  job: string;
  cron: string | null;
  override: string | null;
  definedCron: string | null;
  timezone?: string;
  /** What is chosen so far. The page keeps it (components/jobs/use-typed-jobs.ts). */
  draft: ScheduleDraft;
  onDraft: (draft: ScheduleDraft) => void;
  failed?: string;
  onFailed: (err: unknown) => void;
  /** The job is not there any more: nothing can be saved. */
  gone?: boolean;
  onSaved: (note: string) => void;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const expr = cronOf(d);
  const words = useMemo(() => describeCron(expr), [expr]);

  async function save(value: string | null) {
    setBusy(true);
    try {
      const r = await setJobSchedule(job, value);
      onSaved(
        r.skippedCatchup
          ? "Saved. The fire the change made look missed was recorded as skipped, not run."
          : value === null
            ? "Back to the default schedule."
            : "Saved. The scheduler picks it up within 30 seconds.",
      );
    } catch (e) {
      onFailed(e);
    } finally {
      setBusy(false);
    }
  }

  const time = (
    <TimePicker
      aria-label="Time"
      value={`${pad(d.hour)}:${pad(d.minute)}`}
      onChange={(v) => {
        const [h, m] = v.split(":").map(Number);
        if (Number.isFinite(h) && Number.isFinite(m)) setD({ ...d, hour: h, minute: m });
      }}
    />
  );

  return (
    <form
      className="sched"
      onSubmit={(e) => {
        e.preventDefault();
        if (expr) void save(expr);
      }}
    >
      <div className="srow">
        <Select<Mode>
          aria-label="How often"
          value={d.mode}
          options={[
            { value: "hourly", label: "Every hour" },
            { value: "daily", label: "Every day" },
            { value: "weekdays", label: "Weekdays" },
            { value: "weekly", label: "Once a week" },
            { value: "custom", label: "Cron expression" },
          ]}
          onChange={(mode) => setD({ ...d, mode, custom: d.mode === "custom" ? d.custom : expr })}
        />
        {d.mode === "hourly" ? (
          <label>
            at minute{" "}
            <input type="number" min={0} max={59} value={d.minute} onChange={(e) => setD({ ...d, minute: Math.max(0, Math.min(59, Number(e.target.value) || 0)) })} aria-label="Minute" />
          </label>
        ) : d.mode === "weekly" ? (
          <>
            <Select
              aria-label="Day"
              value={String(d.dow)}
              options={DAYS.map((day, i) => ({ value: String(i), label: day }))}
              onChange={(v) => setD({ ...d, dow: Number(v) })}
            />
            at {time}
          </>
        ) : d.mode === "custom" ? (
          <input className="mono" value={d.custom} onChange={(e) => setD({ ...d, custom: e.target.value })} placeholder="m h dom mon dow" aria-label="Cron expression" />
        ) : (
          <>at {time}</>
        )}
      </div>
      <div className="pulse-dim">
        {words ?? expr} <span className="mono">({expr || "empty"})</span>
        {timezone ? ` · ${timezone}` : ""}
      </div>
      {failed ? (
        <p className="a-error" role="alert">
          {failed}
        </p>
      ) : null}
      <div className="srow">
        <button type="submit" className="abtn abtn--primary abtn--small" disabled={busy || gone || !expr || expr === cron}>
          Save schedule
        </button>
        {override ? (
          <button type="button" className="abtn abtn--small" disabled={busy || gone} onClick={() => void save(null)} title={definedCron ? `Default: ${describeCron(definedCron) ?? definedCron}` : undefined}>
            Use the default
          </button>
        ) : null}
        <button type="button" className="abtn abtn--small" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
