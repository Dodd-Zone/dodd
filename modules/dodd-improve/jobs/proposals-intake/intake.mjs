// proposals-intake: read new improvement-candidates from session logs and improvement
// reports into the proposal queue (.dodd/proposals/queue.json). Run by the scheduler
// (DODD_WORKSPACE_ROOT, DODD_MODULE_CONFIG), or by hand:
// DODD_HOME=<workspace> node intake.mjs
//
// It never posts anything: ideas wait for a decision on the dashboard's Review
// page. Open proposal issues on the core repo are read (best effort, through gh) only
// to mark ideas already proposed. The one-time backfill of old summaries is
// ops/scripts/proposals.mjs intake --backfill.

import path from "node:path";
import { execFileSync } from "../../../../packages/core-lib/src/child-process.mjs";
import { fileURLToPath } from "node:url";
import { findWorkspace, heldBackLines, openProposalIssues, readProposals, repoFromRemote, runProposalsIntake } from "../../../../packages/lessons/src/index.mjs";
import { runGh } from "../../../../ops/scripts/lib/gh.mjs";

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const env = process.env;
const ws = env.DODD_WORKSPACE_ROOT?.trim() || findWorkspace(process.cwd(), env);
if (!ws) {
  console.error("proposals-intake: no workspace (DODD_WORKSPACE_ROOT or DODD_HOME)");
  process.exit(1);
}
let config = {};
try {
  config = JSON.parse(env.DODD_MODULE_CONFIG || "{}");
} catch {
  /* defaults */
}
let repo = typeof config.proposalsRepo === "string" && config.proposalsRepo.trim() ? config.proposalsRepo.trim() : null;
if (!repo) {
  try {
    repo = repoFromRemote(execFileSync("git", ["remote", "get-url", "origin"], { cwd: CORE, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    /* no remote: open issues are not checked */
  }
}

const whole = (v, fallback) => (Number.isInteger(v) && v >= 0 ? v : fallback);
const c = runProposalsIntake(ws, { openIssues: openProposalIssues(repo, runGh), maxNewPerWeek: whole(config.maxNewProposalsPerWeek, 5) });
const pending = readProposals(ws).items.filter((i) => i.status === "pending").length;
console.log(`proposals-intake: read ${c.read} log(s)/report(s); +${c.added} idea(s), +${c.mentions} mention(s) of known ones, ${c.offered} offered. Queue: ${pending} pending, ${c.held} held back.`);
for (const l of heldBackLines(c)) console.log(`proposals-intake: ${l}`);
for (const e of c.errors) console.error(`proposals-intake: ${e.path}: ${e.error}`);
if (c.errors.length) {
  console.error(`proposals-intake: partial intake; ${c.errors.length} input or lookup error(s), valid ideas were retained.`);
  process.exitCode = 1;
}
