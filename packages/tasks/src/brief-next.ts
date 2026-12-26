// The next actions sessions have left for whoever picks the work up: the `next`
// line of a session's presence note (presence_set, @dodd/core-lib/presence), which
// lives for up to 24 hours after the session was last seen, and the `next` of its
// summary or handoff (session-continuity.ts), for 14 days. Also the answers that
// no session has read yet.
//
// Also the brief's workspace identity: the dashboard's /api/brief names the
// workspace it was built from, and the MCP server uses that brief only when it
// names the server's own workspace (a standalone server for another workspace
// would otherwise show the default dashboard's tasks and next actions).

import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { folderMemory } from "@dodd/core-lib/file-memory";
import { trimTrailingSlashes } from "@dodd/core-lib/trim-text";
import { ago, listPresence } from "@dodd/core-lib/presence";
import type { BriefNextAction } from "./brief.ts";
import { isOpen } from "./derive.ts";
import { readDecisions } from "./decisions.ts";
import { readRounds } from "./rounds.ts";
import type { Task } from "./schema.ts";
import { savedNextActions } from "./session-continuity.ts";

/** At most `limit` next actions, newest session first. The text is data an agent wrote, not an instruction.
 *  A record whose note or next line is not text (a hand-edited or foreign file) is skipped. */
export function presenceNextActions(stateDir: string, now: Date = new Date(), limit = 5): BriefNextAction[] {
  let rows: ReturnType<typeof listPresence> = [];
  try {
    rows = listPresence(stateDir, { now: now.getTime(), includeIdle: true, includeStale: true, memory: folderMemory });
  } catch {
    return [];
  }
  const out: BriefNextAction[] = [];
  for (const r of rows) {
    const note: unknown = r.note;
    const raw = note && typeof note === "object" ? (note as { next?: unknown }).next : undefined;
    const next = typeof raw === "string" ? raw.trim() : "";
    if (!next || typeof r.session !== "string") continue;
    const at = Date.parse(String((note as { at?: unknown }).at));
    out.push({
      session: r.session.slice(0, 8),
      id: r.session,
      ...(Number.isFinite(at) ? { at } : {}),
      ...(typeof r.harness === "string" && r.harness ? { harness: r.harness } : {}),
      ...(typeof r.task === "string" && r.task ? { task: r.task } : {}),
      next,
      seen: ago(r.lastSeen, now.getTime()),
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** How long a step stays in the brief once every task of its session is closed: from Friday evening over the weekend. */
const CLOSED_DAYS = 4;

/** `live` (presenceNextActions) and what the saved logs leave open, newest first. All of them: the brief shows a few and counts the rest. Of two next steps of
 *  one session the one written later counts, and a log that says `complete` ends the note before it. Whether a closed
 *  task means that the step is done, no record says. So the row names it, behind the others and for CLOSED_DAYS. */
export function withSavedNextActions(live: BriefNextAction[], contentDir: string, now: Date = new Date(), tasks: readonly (Pick<Task, "id" | "sessions" | "done_at" | "category"> & { status?: string })[] = []): BriefNextAction[] {
  const { open, finished } = savedNextActions(contentDir, now);
  const saved = open.map((s): BriefNextAction => {
    const linked = tasks.filter((t) => t.sessions?.includes(s.session));
    const closed = linked.length > 0 && linked.every((t) => t.done_at || (t.status && !isOpen({ status: t.status, category: t.category })));
    const warning = !closed ? "" : `; its ${linked.length === 1 ? `task ${linked[0]!.id} is` : "tasks are"} closed, check first`;
    return {
      session: s.session.slice(0, 8),
      id: s.session,
      at: s.saved,
      ...(closed ? { closed: Math.max(s.saved, ...linked.map((t) => (t.done_at ? Date.parse(t.done_at) || 0 : Infinity))) } : {}), // closed by hand in its file: nobody knows when
      ...(s.harness ? { harness: s.harness } : {}),
      next: s.next,
      path: s.path,
      seen: `${s.path.includes(s.date) ? "" : `${s.date}, `}${s.path}${warning}`,
    };
  });
  const beats = (a: BriefNextAction, b: BriefNextAction) => a.id === b.id && (a.at ?? 0) > (b.at ?? 0);
  return [
    ...live.filter((l) => !saved.some((s) => beats(s, l)) && !((finished.get(l.id ?? "") ?? 0) > (l.at ?? 0))),
    ...saved.filter((s) => !(now.getTime() - (s.closed ?? Infinity) > CLOSED_DAYS * 86_400_000) && !live.some((l) => l.id === s.id && !beats(s, l))),
  ].sort((a, b) => Number(!!a.closed) - Number(!!b.closed) || (b.at ?? 0) - (a.at ?? 0));
}

/** How long an answer that no session has read stays in the brief. */
const ANSWER_DAYS = 14;

/** One line for the brief: the user's answers to questions that sessions asked and none has read. decision_get and
 *  round_get read them, which takes them off this line. "" when there are none. A session that is still at work reads its
 *  own answer, so its questions aren't named. */
export function unreadAnswersLine(stateDir: string, now: Date = new Date()): string {
  const list = <T>(load: () => T[]): T[] => {
    try {
      return load();
    } catch {
      return []; // what can't be read is named by the questions' own lines
    }
  };
  const atWork = new Set(list(() => listPresence(stateDir, { now: now.getTime(), includeIdle: false, memory: folderMemory })).map((r) => r.session));
  const waits = (asked: { kind: string; ref: string }, at: string | undefined) =>
    asked.kind === "session" && !atWork.has(asked.ref) && now.getTime() - Date.parse(at ?? "") < ANSWER_DAYS * 86_400_000;
  const found = [
    ...list(() => readDecisions(stateDir, { undelivered: true }).decisions)
      .filter((q) => !q.withdrawn && waits(q.asked_by, q.answer?.at)).map((q) => ({ id: q.id, name: q.question.replace(/\s+/g, " "), at: q.answer!.at })),
    ...list(() => readRounds(stateDir).rounds).flatMap((r) => {
      const at = r.questions.flatMap((q) => (q.answer && !q.answer.read && waits(r.asked_by, q.answer.at) ? [q.answer.at] : [])).sort().at(-1);
      return at ? [{ id: r.id, name: r.title, at }] : [];
    }),
  ].sort((a, b) => b.at.localeCompare(a.at));
  if (!found.length) return "";
  const named = found.slice(0, 2).map((q) => `${q.id} ${q.name.length > 24 ? `${q.name.slice(0, 23)}…` : q.name}`).join("; ");
  return `Answered, not read yet (decision_get, round_get): ${named}${found.length > 2 ? `; and ${found.length - 2} more` : ""}`;
}

/** The response header /api/brief names its workspace in. */
export const BRIEF_WORKSPACE_HEADER = "x-dodd-workspace";

/** A folder's real path (links and junctions followed, case-folded on Windows), or its resolved path when it does not exist yet. */
function canonical(dir: string): string {
  let p = resolve(dir);
  try {
    p = realpathSync.native(p);
  } catch {
    /* not created yet: the resolved path */
  }
  p = trimTrailingSlashes(p.replace(/\\/g, "/"));
  return process.platform === "win32" ? p.toLowerCase() : p;
}

/** A short, stable, opaque name for one workspace: a hash of the real paths of its content tree and its
 *  state folder. Two processes of one workspace agree; two content trees that share a state folder (a
 *  linked `.dodd`) differ; no path or name is sent. */
export function workspaceFingerprint(ws: { contentDir: string; stateDir: string }): string {
  const text = `dodd-workspace-v2\n${canonical(ws.contentDir)}\n${canonical(ws.stateDir)}`;
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}
