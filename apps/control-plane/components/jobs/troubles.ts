import { timeWords } from "@dodd/ui";
import { jobFails, jobIsLate, RESTART_NEEDED } from "@/lib/job-health";
import type { ListedJob } from "@/lib/pages/jobs";

export interface Trouble {
  tone: "error" | "warning" | "info";
  text: string;
  /** The rest of it, in a fold. */
  more?: { name: string; reason: string };
}

/** "WebFetch ×2, Bash" */
const refused = (tools: readonly string[]) => [...new Set(tools)].map((tool) => { const n = tools.filter((t) => t === tool).length; return n > 1 ? `${tool} ×${n}` : tool; }).join(", ");
const firstLine = (text: string) => text.trim().split(/\r?\n/)[0]!;

/** Whether one whose definition can't be used still starts by itself. */
function goesOn({ state: st, held, starts }: Pick<ListedJob, "state" | "held" | "starts">): string {
  if (st?.managedBy !== "jobs") return "";
  if (!st.enabled) return " It is off, so it does not start by itself.";
  if (held) return " Until its file is correct it does not start by itself.";
  // Nothing starts now where the scheduler is off, all jobs are paused or its schedule can't be used; each is said in its own place.
  return starts && !st.scheduleError ? " Another definition of the same name can be used, so its scheduled starts go on." : "";
}

/** What is wrong with it, and what to do about that. */
export function troubles(job: Pick<ListedJob, "state" | "invalid" | "restart" | "starts" | "held">, clock: { now: number; timeZone: string }): Trouble[] {
  const { state: st, invalid, restart } = job;
  const found: Trouble[] = [];
  if (invalid) found.push({ tone: "error", text: `${job.held ? "The" : "A"} definition of this job can't be used. Correct its file, then start Dodd again.${goesOn(job)}`, more: { name: "config.yaml", reason: invalid } });
  if (restart === "added") found.push({ tone: "info", text: "This job is new. It can start only after Dodd is started again." });
  if (restart === "changed") found.push({ tone: "warning", text: `${RESTART_NEEDED}. The definition of this job was changed, and that takes effect only after Dodd is started again.` });
  if (!st) return found;
  const last = st.lastRun;
  if (jobFails(st)) {
    const said = last?.error?.trim() ?? "";
    const line = said ? firstLine(said).slice(0, 200) : "";
    const n = st.consecutiveFailures ?? 1;
    found.push({ tone: "error", text: `${n > 1 ? `The last ${n} runs failed` : "The last run failed"}${line ? `: ${line}` : "."}`, more: line && line !== said ? { name: "The whole error", reason: said } : undefined });
  }
  if (st.enabled && st.managedBy === "jobs" && st.scheduleError) found.push({ tone: "warning", text: "Dodd can't use its schedule, so it does not start by itself.", more: { name: "Schedule", reason: st.scheduleError } });
  else if (jobIsLate(st, job.starts)) found.push({ tone: "warning", text: `It was due ${timeWords({ value: st.nextDueAt, ...clock, format: "ago" })?.text ?? "before now"}, and no run has started.` });
  if (st.enabled && last?.status === "success" && last.degraded) {
    const tools = refused(last.deniedTools ?? []);
    found.push({ tone: "warning", text: tools ? `The last run ended, but its agent was refused ${tools}. Check what it made.` : `The last run ended, but its report could not be read${last.error ? `: ${firstLine(last.error).replace(/\.$/, "")}` : ""}. Check what it made.` });
  }
  return found;
}
