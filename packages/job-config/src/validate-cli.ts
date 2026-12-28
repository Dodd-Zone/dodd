// CLI: discover + validate every job definition, print a summary table, and exit
// non-zero if any config is invalid. This is the verification entrypoint for the
// job-config package and a useful pre-commit check once the scheduler exists.
//
//   pnpm --filter @dodd/job-config validate

import { join, resolve } from "node:path";
import { repoRootFrom, resolveWorkspace } from "@dodd/core-lib";
// By path: @dodd/jobs depends on this package. The scheduler's own check, so the two can't disagree.
import { neverStarts } from "../../../services/jobs/src/service.ts";
// By path, as the plugin hooks import it: the check of the list that they read.
import { notFailuresProblems } from "../../lessons/src/failure-line.mjs";
import { loadWorkspaceConfig } from "./workspace-config.ts";
import { discoverModules } from "./modules.ts";

const repoRoot = repoRootFrom(import.meta.url);
// Same sources the scheduler scans (services/jobs/src/discover.ts): core
// modules, the workspace's dodd.config.yaml moduleRoots, the legacy folder.
const ws = resolveWorkspace(repoRoot);
const settings = loadWorkspaceConfig(ws.root).config;
const extraRoots = (settings.moduleRoots ?? []).map((r) => resolve(ws.root, r));
const sources = {
  moduleRoots: [join(repoRoot, "modules"), ...extraRoots],
  legacyJobDirs: [join(repoRoot, "services", "jobs", "definitions")],
  codeRoot: repoRoot,
  workspaceRoot: ws.root,
};
const { jobs, errors, notes } = discoverModules(sources);

console.log(`Job definitions under ${[...sources.moduleRoots, ...sources.legacyJobDirs].join(", ")}\n`);

if (jobs.length) {
  const header = ["name", "type", "runner", "model", "enabled", "ingest", "trusted", "#tools"];
  const rows = jobs.map((j) => [
    j.name,
    j.type,
    j.runner,
    j.model,
    String(j.enabled),
    String(j.ingestsExternalContent),
    String(j.trustedFixedPrompt),
    String(j.allowedTools.length),
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const fmt = (cols: string[]) => cols.map((c, i) => c.padEnd(widths[i])).join("  ");
  console.log(fmt(header));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  for (const r of rows) console.log(fmt(r));
}

// Not errors: such a job still runs by hand, and some are only meant for that. doctor shows each as a warning.
for (const j of jobs) {
  const never = neverStarts({ workspaceRoot: ws.root }, j);
  if (never) console.log(`\nwarning: ${never}`);
}

// Not errors either: the hooks skip such an entry and use the others.
for (const p of notFailuresProblems(settings.lessons?.notFailures)) console.log(`\nwarning: ${p}`);

if (errors.length) {
  console.error(`\n${errors.length} invalid job config(s):\n`);
  for (const e of errors) console.error(`[${e.job}] ${e.message}\n`);
  console.error(`${jobs.length} valid, ${errors.length} invalid.`);
  process.exit(1);
}

// A leftover "off" override for a pack that is gone: not an error, but doctor shows it as a warning.
for (const n of notes) if (n.kind === "stale-override") console.log(`\nwarning: ${n.message}`);
console.log(`\n${jobs.length} job definition(s) valid.`);
process.exit(0);
