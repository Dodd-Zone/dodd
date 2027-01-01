// CLI for the jobs service.
//   jobs list                  — jobs + state (cron, enabled, last run's outcome, next due)
//   jobs plan                  — what a boot would seed/catchup/skip (read-only)
//   jobs trigger <job> [--dry] — run one job now; --dry prints the claude invocation
//   jobs enable|disable <job>  — set/persist the job's enabled override
//   jobs backfill-usage [--dry] — fill cost/denied tools of old runs from their logs
//   jobs snapshot [--out f]  — what every job would run now (invocation, tools, prompt hash)
//   jobs parity <a> [<b>]   — differences between two snapshots (b defaults to now)
//   jobs start                 — start the cron daemon standalone (fires REAL jobs). The
//                                control-plane dashboard also boots this in-process
//                                (instrumentation.ts); use this for a headless run.
//
// `trigger` (without --dry) and `start` spend real tokens — they are operator
// actions, not test paths.

import { openJobsService, listedJobs, listJobsWithState, jobDetail, ownedJobs, triggerJob, refusedByHand, SettingsUnusable, setJobEnabled, isJobEnabled, renderContextOf, effectiveJobs, findJob, neverStarts, runOutcome, workspaceConfigError, type JobsService } from "./service.ts";
import { renderPrompt } from "./render.ts";
import { withActivityActor } from "@dodd/tasks";
import { resolveCapabilities } from "./capabilities.ts";
import { localDateInTz } from "./execute.ts";
import { planRuns, validTimezone } from "./catchup.ts";
import { buildNodeInvocation } from "./run-node.ts";
import { buildClaudeInvocation } from "@dodd/claude-runner";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { diffSnapshots, takeSnapshot, type Snapshot } from "./parity.ts";

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}

/** Why there is no job of this name to act on: its definition or its module is refused, its pack may be one that is not
 *  loaded, the settings that name the folders of packs can't be read, or nothing has the name. */
function noJob(svc: JobsService, name: string): string {
  const refused = svc.errors.find((e) => e.job === name)
    ?? svc.errors.find((e) => e.job.startsWith("module:") && existsSync(join(dirname(e.configPath), "jobs", name, "config.yaml")));
  if (refused) return `[${refused.job}] ${refused.message}`;
  const held = svc.errors.filter((e) => /^packs?:/.test(e.job));
  if (held.length) return `unknown job: ${name}. Packs that are not loaded: ${held.map((e) => e.message).join(" | ")}`;
  const settings = workspaceConfigError(svc);
  return `unknown job: ${name}${settings ? `. The jobs of packs are missing, because the settings can't be used. ${settings}` : ""}`;
}

/** Says that a job was not run because of dodd.config.yaml, in the words of System > Jobs. They never quote the file, and a path of this PC is cut. */
async function notRun(name: string, refused: SettingsUnusable): Promise<void> {
  const why: string = await import(new URL("../../../apps/control-plane/lib/format/invalid-file.ts", import.meta.url).href)
    .then((words) => words.settingsProblem(refused.problem).replace(/\b(E[A-Z]+|UNKNOWN): .*/s, "the system says $1"), () => "System > Jobs says why");
  console.error(`${name}: not run. ${refused.message}: ${why}`);
  process.exitCode = 2;
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  const dry = rest.includes("--dry");
  const svc = openJobsService();

  switch (cmd) {
    case "list": {
      const rows = listJobsWithState(listedJobs(svc));
      console.log(pad("job", 24) + pad("runner", 8) + pad("managedBy", 11) + pad("enabled", 9) + pad("cron", 16) + pad("last", 13) + "next due");
      for (const r of rows) {
        console.log(
          pad(r.name, 24) +
            pad(r.runner, 8) +
            pad(r.managedBy, 11) +
            pad(String(r.enabled), 9) +
            pad(r.cron ?? "-", 16) +
            pad(r.lastRun ? runOutcome(r.lastRun) : "-", 13) +
            (r.nextDueAt ?? "-"),
        );
      }
      for (const r of rows) {
        const n = r.last30d.cleanupNotVerified;
        if (n) console.log(`warning: ${r.name}: ${n} run(s) in the last 30 days were stopped by the scheduler with their process cleanup not verified; leftover processes may still run`);
      }
      break;
    }
    case "plan": {
      const owned = ownedJobs(effectiveJobs(listedJobs(svc)));
      console.log(`(plan covers ${owned.length} job(s) managedBy: jobs; others stay with their own scheduler)\n`);
      const plan = planRuns(owned, svc.store, new Date(), (cfg) => isJobEnabled(svc, cfg));
      for (const p of plan) {
        console.log(`${pad(p.reason, 9)} ${pad(p.job, 24)} ${p.cron ?? ""}${p.detail ? "  — " + p.detail : ""}`);
      }
      break;
    }
    case "trigger": {
      const name = rest.find((a) => !a.startsWith("--"));
      if (!name) {
        console.error("usage: jobs trigger <job> [--dry]");
        process.exitCode = 2;
        break;
      }
      const refused = refusedByHand(svc, name);
      if (refused) {
        await notRun(name, refused);
        break;
      }
      const detail = jobDetail(svc, name);
      if (!detail) {
        console.error(noJob(svc, name));
        process.exitCode = 2;
        break;
      }
      // A run needs the zone for its date. Without a usable time or cron a job still runs by hand.
      if (!validTimezone(detail.config.timezone)) {
        console.error(`${name}: not run, unknown time zone '${detail.config.timezone}'`);
        process.exitCode = 2;
        break;
      }
      if (dry) {
        if (detail.config.runner === "node") {
          const inv = buildNodeInvocation(detail.config, { repoRoot: svc.repoRoot });
          console.log(`${inv.bin} ${inv.args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);
          console.log(`(cwd: ${inv.cwd}, timeout: ${inv.timeoutMs}ms, runner: node)`);
        } else {
          // Render exactly as a real run would, so --dry shows the prompt Claude would read.
          const date = localDateInTz(detail.config.timezone);
          const rendered = renderPrompt(detail.config, { ...renderContextOf(svc), date });
          if (rendered.promptPath) console.log(`(rendered prompt: ${rendered.promptPath})`);
          const inv = buildClaudeInvocation(detail.config, {
            repoRoot: svc.repoRoot,
            workspaceRoot: svc.workspaceRoot,
            date,
            promptPath: rendered.promptPath ?? undefined,
            extraAllowedTools: resolveCapabilities(detail.config, svc.workspaceRoot, svc.workspaceConfigPath),
          });
          console.log(`${inv.bin} ${inv.args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);
          console.log(`(cwd: ${inv.cwd}, timeout: ${inv.timeoutMs}ms, mode: ${inv.permissionMode})`);
        }
        break;
      }
      console.log(`triggering ${name} (real run)...`);
      const done = await triggerJob(svc, name).catch((e: unknown) => {
        if (e instanceof SettingsUnusable) return notRun(name, e); // the file broke since the check above
        throw e;
      });
      if (!done) break;
      const { ran, result } = done;
      if (!ran || !result) console.log("busy: another run holds the lock");
      else console.log(`${name}: ${result.status}${result.degraded ? " (degraded)" : ""} in ${result.durationMs}ms -> ${result.logPath}`);
      break;
    }
    case "snapshot": {
      // jobs snapshot [--out <file>]: what every job would run now, as JSON.
      const at = rest.indexOf("--out");
      const snap = JSON.stringify(takeSnapshot(svc), null, 2) + "\n";
      if (at >= 0 && rest[at + 1]) {
        writeFileSync(rest[at + 1], snap);
        console.log(`snapshot of ${Object.keys(JSON.parse(snap).jobs).length} job(s) written to ${rest[at + 1]}`);
      } else process.stdout.write(snap);
      break;
    }
    case "parity": {
      // jobs parity <before.json> [<after.json>]: the second defaults to now.
      const [beforeFile, afterFile] = rest.filter((a) => !a.startsWith("--"));
      if (!beforeFile) {
        console.error("usage: jobs parity <before.json> [<after.json>]  (take one with: jobs snapshot --out <file>)");
        process.exitCode = 2;
        break;
      }
      const before = JSON.parse(readFileSync(beforeFile, "utf8")) as Snapshot;
      const after = afterFile ? (JSON.parse(readFileSync(afterFile, "utf8")) as Snapshot) : takeSnapshot(svc);
      const diffs = diffSnapshots(before, after);
      if (!diffs.length) console.log(`parity: ${Object.keys(after.jobs).length} job(s), no differences`);
      for (const d of diffs) console.log(`${pad(d.job, 24)} ${pad(d.field, 14)} ${JSON.stringify(d.before)} -> ${JSON.stringify(d.after)}`);
      if (diffs.length) process.exitCode = 1;
      break;
    }
    case "enable":
    case "disable": {
      const name = rest.find((a) => !a.startsWith("--"));
      if (!name) {
        console.error(`usage: jobs ${cmd} <job>`);
        process.exitCode = 2;
        break;
      }
      if (!findJob(svc, name)) {
        console.error(noJob(svc, name));
        process.exitCode = 2;
        break;
      }
      try {
        const r = withActivityActor("cli", () => setJobEnabled(svc, name, cmd === "enable"));
        console.log(`${r.job}: enabled=${r.enabled}${r.skippedCatchup ? " (the fire that had just passed is recorded as skipped, not run)" : ""}`);
        const never = neverStarts(svc, findJob(svc, name)!);
        if (never) console.error(`warning: ${never}`);
      } catch (e) {
        console.error((e as Error).message);
        process.exitCode = 2;
      }
      break;
    }
    case "backfill-usage": {
      const { backfillUsage } = await import("./backfill.ts");
      const r = backfillUsage(svc, { dry });
      console.log(
        `${dry ? "(dry run, nothing written) " : ""}examined ${r.examined} run(s) without a cost; ` +
          `filled ${r.filled} totalling $${r.totalUsd.toFixed(2)}; left ${r.skipped.length} unknown; ` +
          `${r.sessions} run(s) gained a session id`,
      );
      for (const s of r.skipped) console.log(`  #${s.id} ${s.job}: ${s.reason}`);
      break;
    }
    case "start": {
      const { startScheduler } = await import("./scheduler.ts");
      await startScheduler();
      // keep the process alive for cron
      return;
    }
    default:
      console.log("usage: jobs <list|plan|trigger <job> [--dry]|enable <job>|disable <job>|backfill-usage [--dry]|snapshot [--out <file>]|parity <before.json> [<after.json>]|start>");
  }
  svc.close();
}

void main();
