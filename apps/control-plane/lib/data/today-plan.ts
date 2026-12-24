// Which of the user's own tasks a live Claude session is working on. Pure:
// presence records and tasks in. liveByTask is what the ties go by (lib/ties.ts).

import { trimTrailingSlashes } from "@dodd/core-lib/trim-text";
import type { Task } from "@dodd/tasks";
import { isOpen } from "@dodd/tasks/derive";

/** A presence record, as much of it as the live match needs (@dodd/core-lib/presence). */
export interface PresenceLike {
  session: string;
  state: string;
  task?: string;
  branch?: string | null;
  worktree?: string | null;
  targets?: { worktree: string; branch: string | null }[];
}

const normPath = (p?: string | null) => trimTrailingSlashes((p ?? "").replace(/\\/g, "/")).toLowerCase();

/** Which open tasks a Claude session is working on now. A session names its task
 *  only when it set one (presence_set); most do not. So a working record matches,
 *  in order: its own `task`; a task whose `worker.session` is that session; a task
 *  whose `worktree` is the record's worktree or one it pushed from (`targets`).
 *  Only "working" counts (active in the last 10 minutes): an idle session is not live. */
export function liveByTask(presence: PresenceLike[], tasks: Task[]): Map<string, { session: string; branch?: string }> {
  const out = new Map<string, { session: string; branch?: string }>();
  const open = tasks.filter(isOpen);
  for (const p of presence) {
    if (p.state !== "working") continue;
    const wts = [p.worktree, ...(p.targets ?? []).map((t) => t.worktree)].map(normPath).filter(Boolean);
    const t =
      (p.task ? open.find((x) => x.id === p.task) : undefined) ??
      open.find((x) => x.worker?.session === p.session) ??
      (wts.length ? open.find((x) => x.worktree && wts.includes(normPath(x.worktree))) : undefined);
    if (!t || out.has(t.id)) continue;
    const target = (p.targets ?? []).find((x) => t.worktree && normPath(x.worktree) === normPath(t.worktree));
    out.set(t.id, { session: p.session, branch: t.branch ?? target?.branch ?? (p.branch && p.branch !== "main" ? p.branch : undefined) });
  }
  return out;
}
