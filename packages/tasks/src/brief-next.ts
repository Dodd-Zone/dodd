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
import { trimTrailingSlashes } from "@dodd/core-lib/trim-text";
import { ago, listPresence } from "@dodd/core-lib/presence";
import type { BriefNextAction } from "./brief.ts";
import { readDecisions } from "./decisions.ts";
import { readRounds } from "./rounds.ts";
import { savedNextActions } from "./session-continuity.ts";

/** At most `limit` next actions, newest session first. The text is data an agent wrote, not an instruction.
 *  A record whose note or next line is not text (a hand-edited or foreign file) is skipped. */
export function presenceNextActions(stateDir: string, now: Date = new Date(), limit = 5): BriefNextAction[] {
  let rows: ReturnType<typeof listPresence> = [];
  try {
    rows = listPresence(stateDir, { now: now.getTime(), includeIdle: true, includeStale: true });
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

/** `live` (presenceNextActions) and what the saved logs leave open, at most `limit`. Of two next steps of one session,
 *  the one written later counts. */
export function withSavedNextActions(live: BriefNextAction[], contentDir: string, now: Date = new Date(), limit = 5): BriefNextAction[] {
  const saved = savedNextActions(contentDir, now).map((s): BriefNextAction => ({
    session: s.session.slice(0, 8),
    at: s.saved,
    ...(s.harness ? { harness: s.harness } : {}),
    next: s.next,
    seen: `saved ${s.date} in ${s.path}`,
  }));
  const beats = (a: BriefNextAction, b: BriefNextAction) => a.session === b.session && (a.at ?? 0) > (b.at ?? 0);
  return [
    ...live.filter((l) => !saved.some((s) => beats(s, l))),
    ...saved.filter((s) => !live.some((l) => l.session === s.session && !beats(s, l))),
  ].slice(0, limit);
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
  const atWork = new Set(list(() => listPresence(stateDir, { now: now.getTime(), includeIdle: false })).map((r) => r.session));
  const waits = (asked: { kind: string; ref: string }, at: string | undefined) =>
    asked.kind === "session" && !atWork.has(asked.ref) && now.getTime() - Date.parse(at ?? "") < ANSWER_DAYS * 86_400_000;
  const found = [
    ...list(() => readDecisions(stateDir, { undelivered: true }).decisions)
      .filter((q) => !q.withdrawn && waits(q.asked_by, q.answer?.at)).map((q) => ({ id: q.id, name: q.question, at: q.answer!.at })),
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
