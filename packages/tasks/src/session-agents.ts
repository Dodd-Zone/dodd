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

/** False when a record names Claude Code for a version 7 id: Claude Code gives out version 4 ids. */
export const harnessFits = (sessionId: string, harness: string): boolean => harness !== "claude-code" || !isV7(sessionId);

/**
 * The command that reopens a session, or null when it is not known. `harness` is what a record says the session
 * ran in. With no record the session is Claude Code's, as task_link_session has always assumed, unless its id
 * is version 7. Only a well-formed session id gets a command. A record that names Claude Code for such an id is passed over (harnessFits).
 */
export function resumeCommandFor(sessionId: string, harness?: string): string | null {
  if (!/^[0-9a-z][\w-]*$/i.test(sessionId)) return null;
  if (!harnessFits(sessionId, harness ?? "claude-code")) return null;
  const agent = SESSION_AGENTS.find((a) => a.harness === (harness ?? "claude-code"));
  return agent ? agent.resume(sessionId) : null;
}
