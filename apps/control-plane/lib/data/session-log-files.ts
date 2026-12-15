// Which of a session log folder's files record one session. A folder can hold
// several logs for different sessions (a handoff for one, a summary for another),
// so the files are read, not just listed: a file counts for a session only when
// the session id is in its frontmatter, as the readers elsewhere do
// (packages/tasks/src/sessions.ts, missionsBySession).
//
// Plain fs, no "server-only": the selftest drives it with a temp folder.

import fs from "node:fs";
import path from "node:path";
import { sessionIdsIn } from "@dodd/tasks";

/** The files that record a session (packages/tasks/src/sessions.ts, LOG_FILES). */
export const LOG_FILES = ["summary.md", "handoff.md", "interaction-log.md"];

/** The head of each file that carries the frontmatter, as missionsBySession reads it. */
const HEAD_BYTES = 2000;

function head(file: string): string {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    return buf.toString("utf8", 0, fs.readSync(fd, buf, 0, HEAD_BYTES, 0));
  } finally {
    fs.closeSync(fd);
  }
}

/** Files of `folder` (content-relative) whose frontmatter names `sessionId`. A folder outside the content root, or one that cannot be read, holds none. */
export function logFilesFor(contentRoot: string, folder: string | undefined, sessionId: string): string[] {
  if (!folder) return [];
  const root = path.resolve(contentRoot);
  const abs = path.resolve(root, folder);
  if (abs !== root && !abs.startsWith(root + path.sep)) return [];
  const out: string[] = [];
  for (const f of LOG_FILES) {
    try {
      if (sessionIdsIn(head(path.join(abs, f))).includes(sessionId)) out.push(f);
    } catch {
      /* absent or unreadable: it records nothing */
    }
  }
  return out;
}
