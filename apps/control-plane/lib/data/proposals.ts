import "server-only";

// Proposals (/library/proposals): improvement ideas from sessions, waiting for a
// decision. The queue is @dodd/lessons (proposals.mjs), filled by the
// proposals-intake job; this module adds what the page and its API need from the
// install: which repo a core proposal goes to, which kind of install this is, a
// GitHub runner and the leak scan of the issue text. docs/shipping.md, "Ideas from
// sessions".

import { execFileSync, spawnSync } from "node:child_process";
import { withoutMcpBridgeCredentials } from "@dodd/core-lib/mcp-bridge-env";
import path from "node:path";
import { readProposals, repoFromRemote, type GhResult, type ProposalItem, type IntakeStatus, type IssueLookup } from "@dodd/lessons";
import { loadWorkspaceConfig } from "@dodd/jobs";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { runProposalsGh } from "@/lib/proposals-gh";

export interface ProposalsState {
  pending: ProposalItem[];
  /** Sent to an issue or a task and not marked done yet. */
  sent: ProposalItem[];
  decided: ProposalItem[];
  repo: string | null;
  instance: { name?: string; kind?: string } | null;
  updated: string | null;
  backfilled: string | null;
  intake?: IntakeStatus;
  issueLookup?: IssueLookup;
}

function workspaceConfig(): Record<string, unknown> {
  try {
    return loadWorkspaceConfig(WORKSPACE_ROOT).config as Record<string, unknown>;
  } catch {
    return {};
  }
}

let remoteRepo: string | null | undefined;
/** The repo core proposals are opened in: modules.dodd-improve.config.proposalsRepo, else the core's origin. */
export function proposalsRepo(): string | null {
  const cfg = workspaceConfig() as { modules?: Record<string, { config?: Record<string, unknown> }> };
  const set = cfg.modules?.["dodd-improve"]?.config?.proposalsRepo;
  if (typeof set === "string" && /^[\w.-]+\/[\w.-]+$/.test(set)) return set;
  if (remoteRepo === undefined) {
    try {
      remoteRepo = repoFromRemote(execFileSync("git", ["remote", "get-url", "origin"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true, env: withoutMcpBridgeCredentials(process.env) }));
    } catch {
      remoteRepo = null;
    }
  }
  return remoteRepo;
}

export function instanceOf(): { name?: string; kind?: string } | null {
  return ((workspaceConfig() as { instance?: { name?: string; kind?: string } }).instance ?? null) || null;
}

export function getProposalsState(): ProposalsState {
  const q = readProposals(WORKSPACE_ROOT);
  const pending = q.items
    .filter((i) => i.status === "pending")
    .sort((a, b) => (b.mentions?.length ?? 0) - (a.mentions?.length ?? 0) || String(b.source.date ?? "").localeCompare(String(a.source.date ?? "")));
  const byDecided = (a: ProposalItem, b: ProposalItem) => String(b.decided ?? "").localeCompare(String(a.decided ?? ""));
  const sent = q.items.filter((i) => i.status === "issue" || i.status === "task").sort(byDecided);
  const decided = q.items
    .filter((i) => i.status !== "pending")
    .sort(byDecided)
    .slice(0, 30);
  return { pending, sent, decided, repo: proposalsRepo(), instance: instanceOf(), updated: q.updated ?? null, backfilled: q.backfilled, intake: q.intake, issueLookup: q.issueLookup };
}

/**
 * gh as the Proposals account (lib/proposals-gh.ts): modules.dodd-improve.config.ghUser,
 * else DODD_GH_ACCOUNTS; no token for it is an error,
 * never a call as gh's active account.
 */
export function runGh(args: string[]): GhResult {
  return runProposalsGh(args, { config: workspaceConfig() });
}

/** The leak scan's --text rules over the issue text (ops/scripts/leak-scan.mjs), so there is one rule set. */
export function scanText(text: string): { findings: number; lines: string[] } {
  const r = spawnSync(process.execPath, [path.join(ROOT, "ops", "scripts", "leak-scan.mjs"), "--text", "-"], { input: text, encoding: "utf8", windowsHide: true, env: withoutMcpBridgeCredentials(process.env) });
  if (r.status !== 0 && r.status !== 1) throw new Error(`the leak scan did not run: ${(r.stderr || r.stdout || "").trim().split("\n")[0]}`);
  const lines = (r.stdout || "").split("\n").filter((l) => /^\s+line \d+/.test(l)).map((l) => l.trim());
  return { findings: r.status === 1 ? Math.max(lines.length, 1) : 0, lines };
}
