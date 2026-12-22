// The next actions sessions have left for whoever picks the work up: the `next`
// line of a session's presence note (presence_set, @dodd/core-lib/presence).
// The line lives with the presence record for up to 24 hours after the session
// was last seen. Durable summary and handoff actions are read by session_find.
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
    out.push({
      session: r.session.slice(0, 8),
      ...(typeof r.harness === "string" && r.harness ? { harness: r.harness } : {}),
      ...(typeof r.task === "string" && r.task ? { task: r.task } : {}),
      next,
      seen: ago(r.lastSeen, now.getTime()),
    });
    if (out.length >= limit) break;
  }
  return out;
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
