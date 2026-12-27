// Which Claude sessions are accounted for. A session is tracked when a task
// lists it (sessions:), when a session log records it (session_id:, or an older
// key such as claude_session:, in the summary.md, handoff.md or interaction-log.md
// of a session folder: missions/<m>/sessions/<s>/; see
// @dodd/lessons/session-roots), or when it was
// dismissed. Everything else recent is "untracked": work that could be lost.
//
// A dismissal is one file per session id under <stateDir>/sessions/dismissed/,
// so the dashboard and the MCP server never overwrite each other's.

import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { folderMemory } from "@dodd/core-lib/file-memory";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { listSessionFolders, parentLabel, sessionIdsInHead } from "@dodd/lessons/session-roots";
import type { Task } from "./schema.ts";
import { recordActivity } from "./activity.ts";

const SESSION_ID = /^[A-Za-z0-9_-]{8,80}$/;

export function isSessionId(id: string): boolean {
  return SESSION_ID.test(id);
}

function dismissedDir(stateDir: string): string {
  return join(stateDir, "sessions", "dismissed");
}

export function dismissSession(stateDir: string, sessionId: string, reason?: string): void {
  if (!isSessionId(sessionId)) throw new Error(`not a session id: ${sessionId}`);
  writeFileAtomic(
    join(dismissedDir(stateDir), sessionId),
    `${JSON.stringify({ at: new Date().toISOString(), ...(reason ? { reason } : {}) })}\n`,
  );
  recordActivity(stateDir, { kind: "session.dismissed", ref: sessionId, title: `session ${sessionId.slice(0, 8)} dismissed`, detail: reason, href: `/sessions?id=${sessionId}` });
}

export function undismissSession(stateDir: string, sessionId: string): void {
  if (!isSessionId(sessionId)) throw new Error(`not a session id: ${sessionId}`);
  rmSync(join(dismissedDir(stateDir), sessionId), { force: true });
}

export function dismissedSessions(stateDir: string): Set<string> {
  const dir = dismissedDir(stateDir);
  if (!existsSync(dir)) return new Set();
  return new Set(readdirSync(dir).filter(isSessionId));
}

export interface SessionRef {
  /** Task id, or the log's parent: a mission slug. */
  id: string;
  title: string;
  /** Task status; for a session log, the log's folder name. */
  detail: string;
  /** For a session log, its folder, content-relative (missions/<m>/sessions/<s>). */
  path?: string;
}

/** session id -> the tasks that list it. */
export function tasksBySession(tasks: Task[]): Map<string, SessionRef[]> {
  const out = new Map<string, SessionRef[]>();
  for (const t of tasks) {
    for (const s of t.sessions ?? []) {
      const refs = out.get(s) ?? [];
      refs.push({ id: t.id, title: t.title, detail: t.status });
      out.set(s, refs);
    }
  }
  return out;
}

/** The files whose frontmatter can record a session. interaction-log.md is read too:
 *  older logs put the id there only, as claude_session. */
const LOG_FILES = ["summary.md", "handoff.md", "interaction-log.md"];

/** session id -> the session logs that record it (session_id: one id, or a list, or an
 *  older key, in the log's frontmatter), in any mission's session folder. `onUnread` hears, content-relative, of a log that can't be read and of a folder that may hold
 *  one and can't be looked into; the other logs are still read. Without it such a log is thrown. */
export function missionsBySession(contentDir: string, onUnread?: (path: string) => void): Map<string, SessionRef[]> {
  const out = new Map<string, SessionRef[]>();
  // One log that changes would otherwise open all of them again. A log that can't be read is never kept.
  const known = folderMemory("session-ids", resolve(contentDir));
  const folderUnread = (error: unknown) => onUnread?.(relative(contentDir, (error as NodeJS.ErrnoException).path ?? contentDir).replaceAll("\\", "/"));
  for (const s of listSessionFolders(contentDir, { onError: folderUnread })) {
    for (const f of LOG_FILES) {
      const p = join(s.abs, f);
      if (!existsSync(p)) {
        // "Not there" is also what a refused folder answers: asking again tells the two apart.
        try {
          if (onUnread) statSync(p);
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code;
          if (code !== "ENOENT" && code !== "ENOTDIR") onUnread?.(s.rel);
        }
        continue;
      }
      let ids: string[];
      try {
        ids = known.read(p, () => sessionIdsIn(readFileSync(p, "utf8")));
      } catch (error) {
        if (!onUnread) throw error;
        onUnread(`${s.rel}/${f}`);
        continue;
      }
      for (const id of ids) {
        const refs = out.get(id) ?? [];
        if (!refs.some((r) => r.id === s.parent.slug && r.detail === s.name)) {
          refs.push({ id: s.parent.slug, title: parentLabel(s.parent), detail: s.name, path: s.rel });
        }
        out.set(id, refs);
      }
    }
  }
  known.done();
  return out;
}

/** Session ids in a markdown file's frontmatter: `session_id: <id>`, `session_id: [a, b]`,
 *  a block list, or the older `claude_session` / `codex_session` / `antigravity_session`
 *  (@dodd/lessons/session-roots `sessionIdsInHead`, shared with the plugin hooks). */
export function sessionIdsIn(head: string): string[] {
  return sessionIdsInHead(head).filter(isSessionId);
}

export interface SessionTracking {
  tasks: Map<string, SessionRef[]>;
  missions: Map<string, SessionRef[]>;
  dismissed: Set<string>;
}

export function sessionTracking(contentDir: string, stateDir: string, tasks: Task[]): SessionTracking {
  return {
    tasks: tasksBySession(tasks),
    missions: missionsBySession(contentDir),
    dismissed: dismissedSessions(stateDir),
  };
}
