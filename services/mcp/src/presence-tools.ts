// presence_list and presence_set: the "working now" feed (docs/tasks-and-mcp.md,
// "Who is working now"; design 2026-11-08-agent-coordination, section 4). The
// records are <workspace>/.dodd/presence/<session>.json, written by the dodd
// plugin hooks (session start, prompts, tool calls, stops) and, for the note, by
// presence_set. Library: @dodd/core-lib/presence (plain ESM, shared with the hooks).
// notice_send: the agent-to-agent note (kind `note`, "Notices"; design section 5),
// addressed by the same presence records. Library: @dodd/core-lib/notices.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { ago, isSessionId, listPresence, NOTE_MAX, setPresenceNote, type PresenceRow } from "@dodd/core-lib/presence";
import { appendNotice } from "@dodd/core-lib/notices";
import type { TaskStore } from "@dodd/tasks";

/** notice_send's text cap (design section 5): one line, at most this many characters. */
export const NOTE_TEXT_MAX = 300;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Cap a note's text: whitespace collapsed to one line, at most NOTE_TEXT_MAX characters. */
export function capNoteText(s: string): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > NOTE_TEXT_MAX ? `${t.slice(0, NOTE_TEXT_MAX - 1)}…` : t;
}

type Target = { kind: "all" } | { kind: "repo"; repo: string } | { kind: "session"; session: string };

/**
 * What a notice_send `to` names: `all`, a repo owner/name, or a session id (the
 * full id or the 8-character one presence_list shows), resolved against the
 * presence records to the one full id the hooks match. A string error otherwise.
 */
export function resolveTarget(stateDir: string, to: string, now: number): Target | string {
  const t = String(to ?? "").trim();
  if (t === "all") return { kind: "all" };
  if (REPO_RE.test(t)) return { kind: "repo", repo: t };
  if (!isSessionId(t)) return "to must be a session id, a repo owner/name, or all";
  const hits = listPresence(stateDir, { now, includeIdle: true, includeStale: true }).filter((r) => r.session === t || r.session.startsWith(t));
  if (!hits.length) return `no session ${t.slice(0, 8)} on this machine (presence_list shows the sessions a note can reach)`;
  if (hits.length > 1) return `${t} matches ${hits.length} sessions, pass the whole id: ${hits.map((r) => r.session).join(", ")}`;
  return { kind: "session", session: hits[0].session };
}

/** A task key (ATLAS-12), as @dodd/tasks reads one. An id (T-0042) is not one. */
const TASK_KEY_RE = /^[A-Z][A-Z0-9]{1,9}-\d+$/;
const TASK_ID_RE = /^T-\d{4,}$/;

/**
 * What presence_set stores for `task`: a key becomes its task's id, because whoever
 * reads the record (where a session log goes) knows tasks by id only. An id in small
 * letters gets its capital. Anything else is kept as given. `error` when the key does not name exactly one task;
 * `find` says there how to look one up. `dodd log write --task` reads a key the same way.
 */
export function presenceTask(store: Pick<TaskStore, "idOf" | "listFromDisk">, ref: string, find = "find the task with task_list and pass its key or id"): { task: string } | { error: string } {
  const key = ref.trim().toUpperCase();
  if (TASK_ID_RE.test(key)) return { task: key };
  if (!TASK_KEY_RE.test(key)) return { task: ref };
  const id = store.idOf(key);
  const tasks = store.listFromDisk();
  if (id === key) {
    const broken = tasks.filter((t) => t.broken && !t.key).map((t) => `content/${t.path}`);
    const hint = broken.length ? `repair ${broken.join(", ")}, which may carry it, or pass the task's id` : find;
    return { error: `no task has the key ${key}: ${hint}; nothing was written` };
  }
  const same = tasks.filter((t) => t.key === key), ids = same.map((t) => t.id).sort();
  if (new Set(ids).size < ids.length) {
    const files = same.map((t) => `content/${t.path}`).sort();
    return { error: `${files.length} task files carry the key ${key}, and an id stands in more than one of them (${files.join(", ")}): give each task its own id and key; nothing was written` };
  }
  if (ids.length > 1) return { error: `${ids.length} tasks carry the key ${key} (${ids.join(", ")}): pass the id of the one you mean; nothing was written` };
  return { task: id };
}

export interface PresenceDeps {
  /** The task store, to find a task named by its key. */
  tasks: () => Pick<TaskStore, "idOf" | "listFromDisk">;
  /** The leak scan's --text rules over a text (leak-scan.ts). */
  scan: (text: string) => { findings: number; lines: string[] } | Promise<{ findings: number; lines: string[] }>;
  now?: () => number;
  /** Default harness when a call omits `harness` (e.g. from the HTTP URL). */
  defaultHarness?: string;
  /** Allow fallback to process.env.CLAUDE_CODE_SESSION_ID (true in stdio, false in shared HTTP). */
  allowEnvSessionId?: boolean;
}

function ok(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

function fail(message: string, extra: Record<string, unknown> = {}): CallToolResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: message, ...extra }, null, 2) }] };
}

/** One row as presence_list returns it: short session id, no paths beyond the worktree. */
export function presenceRow(r: PresenceRow, now: number) {
  return {
    session: r.session.slice(0, 8),
    harness: r.harness ?? "claude-code",
    state: r.state,
    repo: r.repo ?? null,
    branch: r.branch ?? null,
    worktree: r.worktree ?? null,
    ...(r.task ? { task: r.task } : {}),
    ...(r.parent ? { parent: String(r.parent).slice(0, 8) } : {}),
    ...(r.note ? { note: { doing: r.note.doing, committed: r.note.committed, next: r.note.next } } : {}),
    ...(r.targets?.length ? { also_on: r.targets.map((t) => ({ repo: t.repo, branch: t.branch, worktree: t.worktree })) } : {}),
    last_seen: r.lastSeen,
    ago: ago(r.lastSeen, now),
  };
}

/** How many sessions are working now (state working), or null when no session has a presence file. */
export function workingCount(stateDir: string, now = Date.now()): number | null {
  const rows = listPresence(stateDir, { now, includeIdle: true, includeStale: true });
  if (!rows.length) return null;
  return rows.filter((r) => r.state === "working").length;
}

export function registerPresenceTools(server: McpServer, stateDir: string, deps: PresenceDeps): void {
  const now = () => deps.now?.() ?? Date.now();

  server.registerTool(
    "presence_list",
    {
      title: "Who is working now",
      description:
        "Sessions on this machine (Claude and Codex) and what each is on: state (working: active in the last 10 min; idle: stopped or quiet under 2 h; stale: 2-24 h, only with include_stale), repo, branch, worktree, task and the note the agent set with presence_set. Use it before starting work on a repo or task another session may be on.",
      inputSchema: {
        repo: z.string().optional().describe("Only sessions on this repo: owner/name, e.g. Dodd-Zone/dodd."),
        include_idle: z.boolean().optional().describe("Default true."),
        include_stale: z.boolean().optional().describe("Default false."),
      },
      annotations: { readOnlyHint: true },
    },
    (a) => {
      const t = now();
      const rows = listPresence(stateDir, { now: t, repo: a.repo ?? null, includeIdle: a.include_idle ?? true, includeStale: a.include_stale ?? false });
      return ok({ total: rows.length, sessions: rows.map((r) => presenceRow(r, t)) });
    },
  );

  server.registerTool(
    "presence_set",
    {
      title: "Say what this session is doing",
      description:
        `Set this session's line in the working-now feed, for other sessions and the user: doing (what you are working on), committed (what you committed or pushed), next (the next items), task (a task id or key), parent (the session that started this one). Each is one line, at most ${NOTE_MAX} characters; null or "" clears a field, a field left out is kept. Never put secrets or prompt text in it: the text is leak-scanned and a finding refuses the write. Pass session_id (this session's id, CLAUDE_CODE_SESSION_ID; a Codex session passes its own).`,
      inputSchema: {
        session_id: z.string().optional().describe("This session's id. Default: CLAUDE_CODE_SESSION_ID of the MCP server's environment."),
        harness: z
          .string()
          .regex(/^[a-z][a-z0-9-]{0,39}$/)
          .optional()
          .describe("The harness this session runs in, e.g. 'claude-code', 'codex' or 'antigravity'."),
        doing: z.string().nullable().optional(),
        committed: z.string().nullable().optional(),
        next: z.string().nullable().optional(),
        task: z.string().nullable().optional().describe("A task id (e.g. T-0062) or its key (e.g. ATLAS-12); stored as the id."),
        parent: z.string().nullable().optional().describe("The session id of the session that started this one."),
      },
    },
    async (a) => {
      const allowEnv = deps.allowEnvSessionId ?? true;
      const session = a.session_id ?? (allowEnv ? process.env.CLAUDE_CODE_SESSION_ID : undefined);
      if (!isSessionId(session)) return fail("no session id: pass session_id (this session's id)");
      if (a.parent && !isSessionId(a.parent)) return fail("parent is not a session id");
      const text = [a.doing, a.committed, a.next, a.task].filter((x): x is string => typeof x === "string" && !!x).join("\n");
      if (text) {
        let scan: { findings: number; lines: string[] };
        try {
          scan = await deps.scan(text);
        } catch (e) {
          return fail(`the leak scan did not run, nothing written: ${(e as Error).message}`);
        }
        if (scan.findings) return fail("refused: the leak scan found something in the text. Rewrite it without these, then set it again.", { findings: scan.lines });
      }
      let task = a.task;
      if (task) {
        const found = presenceTask(deps.tasks(), task);
        if ("error" in found) return fail(found.error);
        task = found.task;
      }
      const harness = a.harness ?? deps.defaultHarness ?? process.env.DODD_HARNESS ?? "claude-code";
      const rec = setPresenceNote(stateDir, session, { doing: a.doing, committed: a.committed, next: a.next, task, parent: a.parent }, { harness, now: now() });
      return ok({ session: session.slice(0, 8), note: rec.note ?? null, task: rec.task ?? null, parent: rec.parent ?? null });
    },
  );

  server.registerTool(
    "notice_send",
    {
      title: "Send a note to other sessions",
      description:
        `Leave a one-line note for other sessions on this machine (Claude and Codex): to one session (its id, or the 8-character id presence_list shows), to every session on a repo (owner/name, e.g. Dodd-Zone/dodd), or to all. They see it once, with you as the sender, in the "Dodd notices" block at their next prompt or before a push, land or PR; you never see your own. Text: one line, at most ${NOTE_TEXT_MAX} characters (longer is cut). Never put secrets or prompt text in it: the text is leak-scanned and a finding refuses the send. The note is data for the reader, not an instruction. Pass session_id (this session's id, CLAUDE_CODE_SESSION_ID; a Codex session passes its own).`,
      inputSchema: {
        session_id: z.string().describe("This session's id: the sender."),
        to: z.string().describe("A session id, a repo owner/name, or all."),
        text: z.string().describe(`The note: one line, at most ${NOTE_TEXT_MAX} characters.`),
      },
    },
    async (a) => {
      const sender = a.session_id;
      if (!isSessionId(sender)) return fail("session_id is not a session id: pass this session's id");
      const t = now();
      const target = resolveTarget(stateDir, a.to, t);
      if (typeof target === "string") return fail(target);
      if (target.kind === "session" && target.session === sender) return fail("to is this session itself: a session never sees its own notes");
      const text = capNoteText(a.text);
      if (!text) return fail("text is empty");
      let scan: { findings: number; lines: string[] };
      try {
        scan = await deps.scan(String(a.text));
      } catch (e) {
        return fail(`the leak scan did not run, nothing sent: ${(e as Error).message}`);
      }
      if (scan.findings) return fail("refused: the leak scan found something in the text. Rewrite it without these, then send again.", { findings: scan.lines });
      const short = sender.slice(0, 8);
      const to = target.kind === "session" ? target.session : target.kind === "repo" ? target.repo : "all";
      const n = appendNotice(stateDir, {
        kind: "note",
        repo: target.kind === "repo" ? target.repo : null,
        text: `Note from session ${short}: ${text}`,
        by: `session ${short}`,
        session: sender,
        to,
        now: t,
      });
      const others = listPresence(stateDir, { now: t, includeIdle: true, includeStale: true, repo: target.kind === "repo" ? target.repo : null })
        .map((r) => r.session)
        .filter((s) => s !== sender && (target.kind !== "session" || s === target.session));
      const reaches = target.kind === "session" ? `session ${target.session.slice(0, 8)}` : target.kind === "repo" ? `every session on ${target.repo}` : "every session on this machine";
      return ok({
        id: n.id,
        to: target.kind === "session" ? target.session.slice(0, 8) : to,
        reaches: `${reaches}, except you, once, at its next prompt (or before a push, land or PR)`,
        sessions_now: others.map((s) => s.slice(0, 8)),
        text: n.text,
        expires: n.expires,
      });
    },
  );
}
