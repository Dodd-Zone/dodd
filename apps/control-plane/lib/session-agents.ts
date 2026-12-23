// The agent harnesses whose sessions Dodd reads.
// Client-safe: names and commands only. Where each keeps its transcripts, and
// whether it has any, is server-side (lib/data/sessions.ts); each has its own
// reader in scripts/ with the same flags and output shapes.

import type { SessionAgentId } from "@dodd/tasks/session-agents";

export { SESSION_AGENTS, sessionAgent, type SessionAgent, type SessionAgentId } from "@dodd/tasks/session-agents";

export const DEFAULT_AGENT: SessionAgentId = "claude";

/** An agent with the count the server found; only agents with sessions are in the list. */
export interface SessionAgentTab {
  id: SessionAgentId;
  label: string;
  count: number;
}
