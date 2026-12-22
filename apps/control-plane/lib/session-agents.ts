// The agent harnesses whose sessions the Sessions page reads, one tab each.
// Client-safe: names and commands only. Where each keeps its transcripts, and
// whether it has any, is server-side (lib/data/sessions.ts); each has its own
// reader in scripts/ with the same flags and output shapes.

import type { SessionAgentId } from "@dodd/tasks/session-agents";

export { SESSION_AGENTS, sessionAgent, type SessionAgent, type SessionAgentId } from "@dodd/tasks/session-agents";

export const DEFAULT_AGENT: SessionAgentId = "claude";

/** The page of an agent's tab: /sessions stays Claude Code's, so older links keep working. */
export function agentPath(id: SessionAgentId): string {
  return id === DEFAULT_AGENT ? "/sessions" : `/sessions/${id}`;
}

/** An agent's tab with the count the server found; only agents with sessions get one. */
export interface SessionAgentTab {
  id: SessionAgentId;
  label: string;
  count: number;
}
