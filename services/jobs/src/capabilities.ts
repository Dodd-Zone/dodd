// Capabilities: the MCP tools a Claude job needs, named logically
// (slack.read_channel) instead of by the tool ID one machine's Claude Code
// happens to expose (mcp__claude_ai_Slack__slack_read_channel). The workspace
// maps names to IDs in dodd.config.yaml capabilities:.
//
// An unmapped capability fails the run before Claude starts. Without this, a
// tool ID that does not exist on the machine is simply never granted, and the
// run ends "success + degraded" after spending tokens.

import { loadWorkspaceConfig, type JobConfig } from "@dodd/job-config";

/** Tool IDs for a job's capabilities, in the job's order; throws listing every unmapped one. */
export function resolveCapabilities(cfg: JobConfig, workspaceRoot: string, workspaceConfigPath?: string): string[] {
  if (!cfg.capabilities.length) return [];
  const map = loadWorkspaceConfig(workspaceRoot, workspaceConfigPath).config.capabilities ?? {};
  const missing = cfg.capabilities.filter((c) => !map[c]);
  if (missing.length) {
    throw new Error(
      `job '${cfg.name}' needs capabilities with no tool mapped on this machine: ${missing.join(", ")} ` +
        `(map each in dodd.config.yaml capabilities: <name>: <tool id>)`,
    );
  }
  return cfg.capabilities.map((c) => map[c]);
}
