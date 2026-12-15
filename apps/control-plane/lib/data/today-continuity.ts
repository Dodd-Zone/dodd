// Session continuity on Today (frame 0111, contract-activity): the agent
// sessions of the last week, each with what Dodd can honestly say about how it
// ended, and its own copy-only resume command (erratum E1, rule N3).
//
// Pure, so the selftest can drive it with fixtures; app/(today)/page.tsx feeds it
// the readers' rows with the session logs that record them.
//
// A session's state comes only from what the workspace holds, never from the
// transcript or a heartbeat, so no row ever says "running":
//   completed    a session log with a summary (or the full log) records it
//   interrupted  only a handoff records it: the work was left unfinished
//   unknown      nothing records it (or a log we could not read)

import { sessionAgent, type SessionAgentId } from "@/lib/session-agents";
import { cleanLabel, resumeCommand } from "@/lib/page-format";

export type ContinuityState = "completed" | "interrupted" | "unknown";

export const CONTINUITY_DAYS = 7;
/** Rows the panel draws; the rest are one link away on /sessions. */
export const CONTINUITY_ROWS = 5;

export interface ContinuityInput {
  agent: SessionAgentId;
  sessionId: string;
  label?: string | null;
  cwd?: string | null;
  cwdExists?: boolean;
  mtime?: string | null;
  /** A scheduled Dodd run, not a session of the owner's. */
  job?: string | null;
  /** Task ids that list the session. */
  tasks?: string[];
  /** The files each session log that records it holds ("summary.md", "handoff.md", ...). */
  logs?: string[][];
}

export interface ContinuityRow {
  key: string;
  agent: SessionAgentId;
  agentLabel: string;
  sessionId: string;
  shortId: string;
  title: string;
  state: ContinuityState;
  /** The state in words, never "running". */
  word: string;
  mtime: string | null;
  /** The session's working directory, which its resume command starts from. */
  cwd: string | null;
  /** The last folder of it, for the row. */
  place: string | null;
  tasks: string[];
  /** The session's own command for its harness; null when its harness has none. */
  command: string | null;
  /** Folder gone: the command would fail, so the button is off. */
  resumable: boolean;
  /** The session page in Activity. */
  href: string;
}

export interface Continuity {
  rows: ContinuityRow[];
  /** Sessions of the window, before the cap. */
  total: number;
  counts: Record<ContinuityState, number>;
}

const WORD: Record<ContinuityState, string> = { completed: "Completed", interrupted: "Interrupted", unknown: "Not logged yet" };

/** How a session ended, from the log files that record it. */
export function continuityState(logs: string[][] | undefined): ContinuityState {
  const files = (logs ?? []).flat();
  if (files.includes("summary.md") || files.includes("interaction-log.md")) return "completed";
  if (files.includes("handoff.md")) return "interrupted";
  return "unknown";
}

const lastFolder = (cwd?: string | null) => {
  const parts = (cwd ?? "").split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
};

/** Newest first, scheduled runs and rows older than the window left out. */
export function buildContinuity(sessions: ContinuityInput[], now: number = Date.now(), rows = CONTINUITY_ROWS): Continuity {
  const since = now - CONTINUITY_DAYS * 86_400_000;
  const inWindow = sessions
    .filter((s) => !s.job && s.sessionId && (!s.mtime || Date.parse(s.mtime) >= since))
    .sort((a, b) => (b.mtime ?? "").localeCompare(a.mtime ?? ""));
  const counts: Record<ContinuityState, number> = { completed: 0, interrupted: 0, unknown: 0 };
  const all = inWindow.map((s): ContinuityRow => {
    const agent = sessionAgent(s.agent);
    const state = continuityState(s.logs);
    counts[state] += 1;
    const label = cleanLabel(s.label ?? "");
    return {
      key: `${s.agent}:${s.sessionId}`,
      agent: s.agent,
      agentLabel: agent?.label ?? s.agent,
      sessionId: s.sessionId,
      shortId: s.sessionId.slice(0, 8),
      title: label || "Untitled session",
      state,
      word: WORD[state],
      mtime: s.mtime ?? null,
      cwd: s.cwd ?? null,
      place: lastFolder(s.cwd),
      tasks: s.tasks ?? [],
      command: agent ? resumeCommand({ sessionId: s.sessionId, cwd: s.cwd }, agent.resume) : null,
      resumable: s.cwdExists !== false,
      href: `${s.agent === "claude" ? "/sessions" : `/sessions/${s.agent}`}?id=${encodeURIComponent(s.sessionId)}`,
    };
  });
  return { rows: all.slice(0, rows), total: all.length, counts };
}
