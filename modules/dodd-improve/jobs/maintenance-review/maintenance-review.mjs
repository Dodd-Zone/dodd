// maintenance-review: write the monthly maintenance review to
// content/ops-runs/maintenance-review/YYYY-MM/YYYY-MM-DD-maintenance-review.md, and the
// same findings as .json beside it for dodd:maintain. Mechanical checks only, read-only
// (packages/lessons/src/review.mjs). Run by the scheduler, or by hand:
//   DODD_HOME=<workspace> node maintenance-review.mjs

import path from "node:path";
import { findWorkspace, maintenanceReview, memoryDirFor, readProposals, renderMaintenanceReview, reviewFindingCount, today, writeFileAtomic } from "../../../../packages/lessons/src/index.mjs";
import { projectContextDetail, proposalIssueStates, workspaceConfig } from "../../../../ops/scripts/lib/maintenance-inputs.mjs";

const env = process.env;
const ws = env.DODD_WORKSPACE_ROOT?.trim() || findWorkspace(process.cwd(), env);
if (!ws) {
  console.error("maintenance-review: no workspace (DODD_WORKSPACE_ROOT or DODD_HOME)");
  process.exit(1);
}
let config = {};
try {
  config = JSON.parse(env.DODD_MODULE_CONFIG || "{}");
} catch {
  /* defaults */
}
const memDir = typeof config.memoryDir === "string" && config.memoryDir.trim() ? path.resolve(ws, config.memoryDir) : memoryDirFor(ws, env);
const staleMarkers = Array.isArray(config.staleMarkers) ? config.staleMarkers.map(String) : [];
const days = Number(config.reviewDays) > 0 ? Number(config.reviewDays) : undefined;

const pc = projectContextDetail(ws);
if (pc.error) console.error(`maintenance-review: project context not reviewed: ${pc.error}`);
const issueStates = proposalIssueStates(readProposals(ws).items, workspaceConfig(ws));
const r = maintenanceReview(ws, { memDir, staleMarkers, days, projectDetail: pc.detail, issueStates });
if (pc.error) r.projects.error = pc.error;

const date = today();
const base = path.join(ws, "content", "ops-runs", "maintenance-review", date.slice(0, 7), `${date}-maintenance-review`);
const md = `---\ntype: report\njob: maintenance-review\ndate: ${date}\nfindings: ${reviewFindingCount(r)}\n---\n\n${renderMaintenanceReview(r, { date })}\n`;
writeFileAtomic(`${base}.md`, md);
writeFileAtomic(`${base}.json`, JSON.stringify(r, null, 1));
console.log(`maintenance-review: ${reviewFindingCount(r)} finding(s); wrote ${path.relative(ws, `${base}.md`).replace(/\\/g, "/")} and .json`);
