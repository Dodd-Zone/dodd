// Parity checks for a change that should leave every job doing what it did:
// a refactor of the runner, the prompt renderer, capabilities or the job
// definitions. `jobs snapshot` records, for every job, what a run would do now
// (invocation, allowed tools, the rendered prompt's hash, enabled, schedule);
// `jobs parity <before.json> [<after.json>]` compares two snapshots (the second
// defaults to now) and lists every difference.
//
// The three scratch scripts of the modular-core refactor (invocation snapshot,
// render parity, tools parity) as one committed command. Their false alarms
// are normalised away here: CRLF vs LF, backslashes vs forward slashes, the
// rendered prompt's date, and the workspace and core paths.

import { createHash } from "node:crypto";
import { buildClaudeInvocation } from "@dodd/claude-runner";
import { renderPrompt } from "./render.ts";
import { buildNodeInvocation } from "./run-node.ts";
import { resolveCapabilities } from "./capabilities.ts";
import { effectiveJobs, isJobEnabled, listJobsWithState, renderContextOf, type JobsService } from "./service.ts";

export interface JobSnapshot {
  runner: string;
  managedBy: string;
  enabled: boolean;
  cron: string | null;
  bin: string;
  /** Arguments with the workspace and core paths replaced by <ws> and <core>. */
  args: string[];
  allowedTools: string[];
  /** sha256 of the rendered prompt (claude jobs), normalised. */
  prompt: string | null;
}

export interface Snapshot {
  version: 1;
  takenAt: string;
  jobs: Record<string, JobSnapshot>;
}

/** A fixed date for rendering, so {{date}} does not make every run differ. */
const RENDER_DATE = "2000-01-01";

function normalise(s: string, svc: JobsService): string {
  const slash = (p: string) => p.replace(/\\/g, "/");
  let out = slash(s).replace(/\r\n/g, "\n");
  for (const [p, tag] of [[svc.workspaceRoot, "<ws>"], [svc.repoRoot, "<core>"]] as const) {
    out = out.split(slash(p)).join(tag);
  }
  return out;
}

export function takeSnapshot(svc: JobsService): Snapshot {
  const rows = new Map(listJobsWithState(svc).map((r) => [r.name, r]));
  const jobs: Record<string, JobSnapshot> = {};
  for (const cfg of effectiveJobs(svc)) {
    const row = rows.get(cfg.name);
    let bin: string;
    let args: string[];
    let prompt: string | null = null;
    if (cfg.runner === "node") {
      const inv = buildNodeInvocation(cfg, { repoRoot: svc.repoRoot });
      bin = inv.bin;
      args = inv.args;
    } else {
      const rendered = renderPrompt(cfg, { ...renderContextOf(svc), date: RENDER_DATE });
      prompt = createHash("sha256").update(normalise(rendered.text, svc)).digest("hex").slice(0, 16);
      const inv = buildClaudeInvocation(cfg, {
        repoRoot: svc.repoRoot,
        workspaceRoot: svc.workspaceRoot,
        date: RENDER_DATE,
        promptPath: rendered.promptPath ?? undefined,
        extraAllowedTools: resolveCapabilities(cfg, svc.workspaceRoot, svc.workspaceConfigPath),
      });
      bin = inv.bin;
      args = inv.args;
    }
    const at = args.indexOf("--allowedTools");
    jobs[cfg.name] = {
      runner: cfg.runner,
      managedBy: cfg.managedBy,
      enabled: isJobEnabled(svc, cfg),
      cron: row?.cron ?? null,
      bin: normalise(bin, svc),
      args: args.map((a) => normalise(a, svc)),
      allowedTools: at >= 0 ? (args[at + 1] ?? "").split(",").filter(Boolean).sort() : [],
      prompt,
    };
  }
  return { version: 1, takenAt: new Date().toISOString(), jobs };
}

export interface ParityDiff {
  job: string;
  field: string;
  before: unknown;
  after: unknown;
}

/** Every difference between two snapshots: jobs added or removed, and each changed field. */
export function diffSnapshots(before: Snapshot, after: Snapshot): ParityDiff[] {
  const out: ParityDiff[] = [];
  const names = [...new Set([...Object.keys(before.jobs), ...Object.keys(after.jobs)])].sort();
  for (const job of names) {
    const a = before.jobs[job];
    const b = after.jobs[job];
    if (!a || !b) {
      out.push({ job, field: a ? "removed" : "added", before: a ? "present" : null, after: b ? "present" : null });
      continue;
    }
    for (const field of Object.keys({ ...a, ...b }) as (keyof JobSnapshot)[]) {
      if (JSON.stringify(a[field]) !== JSON.stringify(b[field])) out.push({ job, field, before: a[field], after: b[field] });
    }
  }
  return out;
}
