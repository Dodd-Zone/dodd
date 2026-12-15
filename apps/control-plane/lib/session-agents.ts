// The agent harnesses whose sessions the Sessions page reads, one tab each.
// Client-safe: names and commands only. Where each keeps its transcripts, and
// whether it has any, is server-side (lib/data/sessions.ts); each has its own
// reader in scripts/ with the same flags and output shapes.

export type SessionAgentId = "claude" | "codex" | "antigravity";

export interface SessionAgent {
  id: SessionAgentId;
  /** The tab's name. */
  label: string;
  /** Who replies in a transcript ("Claude: ..."). */
  speaker: string;
  /** Where the reader looks, for an empty or failed list. */
  source: string;
  /** The command that reopens a session, run from its folder. */
  resume: (sessionId: string) => string;
}

export const SESSION_AGENTS: readonly SessionAgent[] = [
  {
    id: "claude",
    label: "Claude Code",
    speaker: "Claude",
    source: "Claude Code's projects folder (~/.claude/projects, or CLAUDE_CONFIG_DIR/projects when that is set)",
    resume: (id) => `claude --resume ${id}`,
  },
  {
    id: "codex",
    label: "Codex",
    speaker: "Codex",
    source: "Codex's sessions folder (~/.codex/sessions, or CODEX_HOME/sessions when that is set)",
    resume: (id) => `codex resume ${id}`,
  },
  {
    id: "antigravity",
    label: "Antigravity",
    speaker: "Antigravity",
    source: "Antigravity's brain folder (~/.gemini/antigravity/brain, or AGY_HOME/antigravity/brain when that is set)",
    resume: (id) => `agy --resume ${id}`,
  },
];

export const DEFAULT_AGENT: SessionAgentId = "claude";

export function sessionAgent(id: string | null | undefined): SessionAgent | null {
  return SESSION_AGENTS.find((a) => a.id === id) ?? null;
}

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
