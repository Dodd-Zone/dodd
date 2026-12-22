// The agent harnesses whose sessions Dodd can reopen, with each one's command.
// Client-safe: names and commands only. The dashboard and the MCP server both read
// this list, so a session gets the same command in both.

export type SessionAgentId = "claude" | "codex" | "antigravity";

export interface SessionAgent {
  id: SessionAgentId;
  /** The harness id tasks, presence and session logs record. */
  harness: string;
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
    harness: "claude-code",
    label: "Claude Code",
    speaker: "Claude",
    source: "Claude Code's projects folder (~/.claude/projects, or CLAUDE_CONFIG_DIR/projects when that is set)",
    resume: (id) => `claude --resume ${id}`,
  },
  {
    id: "codex",
    harness: "codex",
    label: "Codex",
    speaker: "Codex",
    source: "Codex's sessions folder (~/.codex/sessions, or CODEX_HOME/sessions when that is set)",
    resume: (id) => `codex resume ${id}`,
  },
  {
    id: "antigravity",
    harness: "antigravity",
    label: "Antigravity",
    speaker: "Antigravity",
    source: "Antigravity's brain folder (~/.gemini/antigravity/brain, or AGY_HOME/antigravity/brain when that is set)",
    resume: (id) => `agy --resume ${id}`,
  },
];

export function sessionAgent(id: string | null | undefined): SessionAgent | null {
  return SESSION_AGENTS.find((a) => a.id === id) ?? null;
}

/** Version 7 UUIDs are Codex's; Claude Code's session ids are version 4. */
const isV7 = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-7/i.test(id);

/**
 * The command that reopens a session, or null when it is not known. `harness` is what a record says the session
 * ran in. With no record the session is Claude Code's, as task_link_session has always assumed, unless its id
 * cannot be one of Claude Code's.
 */
export function resumeCommandFor(sessionId: string, harness?: string): string | null {
  if (!harness && isV7(sessionId)) return null;
  const agent = SESSION_AGENTS.find((a) => a.harness === (harness ?? "claude-code"));
  return agent ? agent.resume(sessionId) : null;
}
