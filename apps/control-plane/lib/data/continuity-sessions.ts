import "server-only";

// The rows Today's session continuity needs: the last week of each harness's
// sessions (the same readers and cache as /sessions), joined with the session
// logs that record them. Without a log nothing says how a session ended, so
// its state stays unknown (lib/data/today-continuity.ts).

import { CONTENT_ROOT } from "@/lib/config";
import { sessionTracking } from "@/lib/data/tasks";
import { cachedSessionList, sessionAgentTabs, unreadableAgents, withTracking, type SessionTrackingFields } from "@/lib/data/sessions";
import { logFilesFor } from "@/lib/data/session-log-files";
import { unreadLogNames } from "@/lib/pages/words";
import { SESSION_AGENTS } from "@/lib/session-agents";
import { CONTINUITY_DAYS, type ContinuityInput } from "@/lib/data/today-continuity";
import type { SessionListRow } from "@/lib/types";

export interface RecentSessions {
  sessions: ContinuityInput[];
  /** Harnesses whose sessions could not be read, and session logs that couldn't (named, never read as "none"). */
  unreadable: string[];
}

export async function recentSessions(timeoutMs = 4_000): Promise<RecentSessions> {
  const unreadable: string[] = [];
  const sessions: ContinuityInput[] = [];
  const agents = sessionAgentTabs().filter((t) => t.count > 0);
  // A home that exists but cannot be listed counts as no files above; name it, so it is not an empty week.
  for (const id of unreadableAgents()) unreadable.push(SESSION_AGENTS.find((a) => a.id === id)?.label ?? id);
  // A log that can't be read takes its mission from its session, not the session from the list.
  if (agents.length) {
    try {
      unreadable.push(...unreadLogNames(sessionTracking().unreadLogs));
    } catch {
      /* the same failure names the agents below */
    }
  }
  await Promise.all(
    agents.map(async (tab) => {
      try {
        // The same arguments as the untracked-sessions check, so Claude Code's list is one read.
        const rows = withTracking(await cachedSessionList(["--since", `${CONTINUITY_DAYS}d`, "--limit", "200"], timeoutMs, tab.id));
        if (!Array.isArray(rows)) throw new Error("not a list");
        for (const r of rows as (SessionListRow & SessionTrackingFields)[]) {
          if (typeof r?.sessionId !== "string") continue;
          sessions.push({
            agent: tab.id,
            sessionId: r.sessionId,
            label: r.label,
            cwd: r.cwd,
            cwdExists: r.cwdExists,
            mtime: r.mtime,
            job: r.job,
            tasks: (r.tasks ?? []).map((t) => t.id),
            // Per file: a log folder can hold a handoff for this session and a summary for another.
            logs: (r.missions ?? []).map((m) => logFilesFor(CONTENT_ROOT, m.path, r.sessionId)),
          });
        }
      } catch {
        const label = SESSION_AGENTS.find((a) => a.id === tab.id)?.label ?? tab.id;
        if (!unreadable.includes(label)) unreadable.push(label);
      }
    }),
  );
  return { sessions, unreadable };
}
