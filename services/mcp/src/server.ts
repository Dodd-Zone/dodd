// The Dodd MCP server's tools: tasks, the brain dump, presence and roadmaps,
// for any Claude Code session. Every call goes through @dodd/tasks, the same library the
// dashboard's HTTP API uses, and writes the workspace files directly (atomically,
// before the call returns), so it works whether or not the dashboard is running.
//
// Errors a caller can fix (a bad field, an unknown id, a stale edit) come back
// as tool results with isError set, carrying the details, not as exceptions.

import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ActionError } from "@dodd/core-lib/actions";
import { trimTrailingSlashes } from "@dodd/core-lib/trim-text";
import { readPresence } from "@dodd/core-lib/presence";
import { harnessFits, resumeCommandFor } from "@dodd/tasks/session-agents";
import { TaskGetInput, taskActionContext, taskGetAction } from "@dodd/tasks/actions";
import { readRounds } from "@dodd/tasks/rounds";
import { defaultScan, type ScanResult } from "./leak-scan.ts";
import { addProject } from "@dodd/project-context";
import { registerProjectContextTools } from "./project-context.ts";
import { registerContentTools } from "./content-tools.ts";
import { registerPresenceTools } from "./presence-tools.ts";
import { registerSessionLogTools } from "./session-log-tools.ts";
import { registerRoadmapTools } from "./roadmap-tools.ts";
import { registerFeedbackTools } from "./feedback-tools.ts";
import { registerRoundTools } from "./round-tools.ts";
import { registerJobTools, registerMissionTools, type JobToolOptions } from "./job-mission-tools.ts";
import { attachPackTools } from "./pack-tools.ts";
import { listRoadmaps, roadmapsBriefLine } from "@dodd/roadmaps";
import { capBrief } from "./brief-cap.ts";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  InboxNoteNotFoundError,
  STATUSES,
  StoreBusyError,
  OWNERS,
  TaskConflictError,
  TaskFieldsSchema,
  TaskNotFoundError,
  TaskPatchSchema,
  TaskSettingsCommentsError,
  TaskSettingsConflictError,
  TaskSettingsInvalidError,
  TaskValidationError,
  isLockFault,
  archiveNote,
  captureNote,
  compareTasks,
  revisionOf,
  isOpen,
  isReadyForAgent,
  isSessionId,
  WORK_SCOPES,
  SCOPE_DEFS,
  inScope,
  inProject,
  projectResolver,
  storedProject,
  labelChoices,
  readNotes,
  localDate,
  openTaskStore,
  projectChoices,
  unreadAnswersLine,
  withSavedNextActions,
  triageNote,
  askDecision,
  getDecision,
  readDecisions,
  markDelivered,
  taskResolver,
  deliverTaskAnswer,
  deliverPendingTaskAnswers,
  deliverTaskAnswersFor,
  DecisionNotFoundError,
  readActivity,
  briefRounds,
  buildBrief,
  presenceNextActions,
  sessionLogHarnesses,
  workspaceFingerprint,
  BRIEF_WORKSPACE_HEADER,
  activeMissions,
  addComment,
  listComments,
  CommentInvalidError,
  withActivityActor,
  type Task,
} from "@dodd/tasks";

export interface Workspace {
  /** <workspace>/content */
  contentDir: string;
  /** <workspace>/.dodd */
  stateDir: string;
}

const FIELD_HELP: Record<string, string> = {
  title: "Short imperative title, e.g. 'Renew the staging certificate'.",
  status: `A status id from project_list (built in: ${STATUSES.join(", ")}). A status in the waiting category means on someone else (set waiting_on).`,
  owner: "'me' for work the user does, 'ai' for work to hand to an agent (give it a '## Brief' in the body).",
  project: "A project key from project_list (e.g. CSA; its name works too). The task then gets a key like CSA-12. Free text is allowed but prefer an existing project. Left out on create, the task goes to the default project when the settings have one (project_list shows it).",
  labels: "Short tags, e.g. ['ci', 'docs'].",
  priority: "A priority id from project_list, highest first (built in: p1, p2, p3).",
  due: "Deadline, YYYY-MM-DD.",
  scheduled: "Do-on date (defer until), YYYY-MM-DD; separate from the deadline.",
  estimate: "Rough size, e.g. '15m', '1h', 'half-day'.",
  jira: "A Jira key this relates to (link only; Dodd never syncs Jira).",
  waiting_on: "Who or what the task waits on, when status is 'waiting'.",
  sessions: "Claude session ids that worked on the task. Prefer task_link_session.",
  links: "Wiki-links to related content, e.g. '[[my-mission]]'.",
  refs: "Absolute paths of files or folders on this machine the task is about (references only; nothing is copied).",
  source: "Where the task came from (an inbox note, a session, a meeting).",
  repo: "The repo the code work happens in: its checkout's absolute path, or owner/name.",
  branch: "The git branch the work is on, e.g. 'feat/my-change'.",
  worktree: "Absolute path of the worktree the work is done in.",
  pr: "The pull request's URL. The task-pr-drift job asks in Needs you once it is merged or closed.",
  worker: "The session working the task now and its harness, e.g. {session: '<id>', harness: 'claude-code'}. Prefer task_link_session with harness. Not 'owner' (me or ai).",
  body: "Markdown body: notes, '- [ ]' checklist lines, and for owner 'ai' a '## Brief' section the agent follows.",
};

function described<T extends Record<string, z.ZodTypeAny>>(shape: T): T {
  const out: Record<string, z.ZodTypeAny> = {};
  for (const [k, v] of Object.entries(shape)) out[k] = FIELD_HELP[k] ? v.describe(FIELD_HELP[k]) : v;
  return out as T;
}

const createShape = {
  ...described(TaskFieldsSchema.shape),
  body: z.string().max(100_000).optional().describe(FIELD_HELP.body),
};
const patchShape = described(TaskPatchSchema.shape);

/** The agent that the task's worker or the presence record names for a session. */
function recordedHarness(ws: Workspace, t: Task | null | undefined, id: string): string | undefined {
  const said = [t?.worker?.session === id ? t.worker.harness : undefined, readPresence(ws.stateDir, id)?.harness];
  return said.find((h) => h && harnessFits(id, h));
}

/** How to reopen each session of a task. Its harness comes from the task's worker, then its presence record,
 *  then the session's log (the slow one, so only for what is left). A record that cannot be right for the id is passed over.
 *  A session with no known command goes to `resume_unknown`, never to a wrong command. */
function resumeOf(ws: Workspace, t: Task): { resume: string[]; resume_unknown?: string[] } {
  const sessions = t.sessions ?? [];
  const known = new Map(sessions.map((id) => [id, recordedHarness(ws, t, id)]));
  const logged = sessionLogHarnesses(ws.contentDir, sessions.filter((id) => !known.get(id)));
  const rows = sessions.map((id) => ({ id, command: resumeCommandFor(id, known.get(id) ?? logged.get(id)) }));
  const unknown = rows.filter((r) => !r.command).map((r) => r.id);
  return { resume: rows.flatMap((r) => r.command ?? []), ...(unknown.length ? { resume_unknown: unknown } : {}) };
}

/** A task's comments, with `comment_problems` naming what of them can't be read. With problems and nothing read,
 *  there is no `comments`: an empty list would say there are none. */
function commentsOf(ws: Workspace, id: string) {
  const problems: string[] = [];
  const unread = (file: string, what: number | Error) => {
    const where = `content/${relative(ws.contentDir, file).replaceAll("\\", "/")}`;
    // An error's own message holds the path on this machine, so only its code is said.
    const why = typeof what === "number" ? undefined : (what as NodeJS.ErrnoException).code ?? "unknown error";
    problems.push(why ? `${where} can't be read (${why}).` : `${what === 1 ? "One line" : `${what} lines`} of ${where} can't be read.`);
  };
  let comments: ReturnType<typeof listComments> = [];
  try {
    comments = listComments(ws.contentDir, id, unread);
  } catch (e) {
    const file = (e as NodeJS.ErrnoException).path;
    unread(file ?? resolve(ws.contentDir, "tasks", "comments", `${id}.jsonl`), e as Error);
  }
  if (!problems.length) return { comments };
  return { ...(comments.length ? { comments } : {}), comment_problems: problems };
}

/** A task as an agent gets it: its `updated` also tells an edit of the file by hand, so that `if_updated` refuses it. */
const forAgent = (t: Task) => ({ ...t, updated: revisionOf(t) });

function ok(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

function fail(message: string, details?: Record<string, unknown>): CallToolResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: message, ...details }, null, 2) }] };
}

/** Known, caller-fixable errors become tool errors; anything else is rethrown. */
function guard(fn: () => CallToolResult): CallToolResult {
  try {
    return fn();
  } catch (e) {
    if (e instanceof TaskValidationError) return fail("invalid task fields", { issues: e.issues });
    if (e instanceof TaskNotFoundError) return fail(e.message);
    if (e instanceof DecisionNotFoundError) return fail(`${e.message}; call decision_list to find it`);
    if (e instanceof InboxNoteNotFoundError) return fail(`${e.message}; call inbox_list for the current note ids`);
    if (e instanceof CommentInvalidError) return fail(e.message);
    if (e instanceof StoreBusyError) return fail("another program is saving at this moment and nothing was saved here; make the same call again");
    if (e instanceof TaskConflictError) {
      return fail("the task changed since you read it; re-read it with task_get and apply your change again", {
        id: e.id,
        updated_now: e.current,
      });
    }
    throw e;
  }
}

/** The fields worth showing in a list (no body). */
function summary(t: Task) {
  return {
    id: t.id,
    ...(t.key ? { key: t.key } : {}),
    title: t.title,
    ...(t.broken ? { broken: t.broken } : {}),
    status: t.status,
    owner: t.owner,
    ...(t.priority ? { priority: t.priority } : {}),
    ...(t.due ? { due: t.due } : {}),
    ...(t.scheduled ? { scheduled: t.scheduled } : {}),
    ...(t.project ? { project: t.project } : {}),
    ...(t.labels?.length ? { labels: t.labels } : {}),
    ...(t.waiting_on ? { waiting_on: t.waiting_on } : {}),
    ...(t.repo ? { repo: t.repo } : {}),
    ...(t.branch ? { branch: t.branch } : {}),
    ...(t.pr ? { pr: t.pr } : {}),
    ...(t.worker ? { worker: t.worker } : {}),
    ...(t.owner === "ai" ? { ready_for_agent: isReadyForAgent(t) } : {}),
  };
}

export interface ServerOptions {
  /** The leak scan presence_set and notice_send run over their text (tests pass a fake). */
  scan?: (text: string) => ScanResult | Promise<ScanResult>;
  /** The core checkout, for the leak scan. */
  codeRoot?: string;
  /** The presence tools' clock (tests pass a fixed one). */
  now?: () => Date;
  /** Caller harness for presence_set fallback (e.g. 'claude-code', 'codex', 'antigravity'). */
  harness?: string;
  /** Activity and comment actor name for this server instance (default DODD_ACTOR or 'claude'). */
  actor?: string;
  /** Allow fallback to process.env.CLAUDE_CODE_SESSION_ID (true in stdio, false in shared HTTP). */
  allowEnvSessionId?: boolean;
  /** Where job_start and job_log find the dashboard, and how long they wait (tests pass a fake). */
  jobs?: JobToolOptions;
}

export function createDoddServer(ws: Workspace, opts: ServerOptions = {}): McpServer {
  const server = new McpServer(
    { name: "dodd", version: "0.1.0" },
    {
      instructions:
        "Dodd is the user's personal task list and brain dump (not Jira). Use task_list / task_get to see work, " +
        "task_create / task_update to record it, task_link_session when this session works on a task, and " +
        "inbox_capture to drop an unstructured note for later triage. Read before you write: task_update takes " +
        "if_updated (the task's 'updated' value) and refuses a stale edit.",
    },
  );
  const workspaceRoot = dirname(ws.contentDir);
  const defaultHarness = opts.harness ?? process.env.DODD_HARNESS ?? "claude-code";
  const defaultActor = opts.actor ?? process.env.DODD_ACTOR ?? "claude";
  const allowEnvSessionId = opts.allowEnvSessionId ?? true;
  const runAct = <T>(fn: () => T): T => withActivityActor(defaultActor, fn, "mcp");
  const codeRoot = opts.codeRoot ?? resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  // Before any core tool registers: pack tools compose into the SDK's own list and call handlers.
  attachPackTools(server, { workspaceRoot, coreRoot: codeRoot });
  registerProjectContextTools(server, workspaceRoot);
  registerContentTools(server, workspaceRoot);
  const scan = opts.scan ?? defaultScan(codeRoot);
  registerPresenceTools(server, ws.stateDir, {
    scan,
    tasks: () => openTaskStore({ contentDir: ws.contentDir, stateDir: ws.stateDir }),
    now: opts.now ? () => opts.now!().getTime() : undefined,
    defaultHarness,
    allowEnvSessionId,
  });
  registerSessionLogTools(server, workspaceRoot, ws.contentDir);
  registerFeedbackTools(server, ws.stateDir, { harness: defaultHarness, actor: defaultActor, allowEnvSessionId });
  registerRoundTools(server, ws.stateDir, { harness: defaultHarness, runAct });
  const store = () => openTaskStore({ contentDir: ws.contentDir, stateDir: ws.stateDir });
  /** Best effort: a numbered task answer saved by a process that stopped before
   *  delivering reaches its task on the next read. It completes a write the user
   *  already made (an idempotent record), so these tools stay read-only. A failing
   *  delivery never fails the read: it stays pending and is reported (busy is
   *  transient and left out). */
  const PROBLEMS = new Set(["error", "no-task", "damaged"]);
  const deliverPending = (run: () => { id: string; status: string; error?: string }[]) => {
    try {
      return run().filter((r) => PROBLEMS.has(r.status));
    } catch (error) {
      return [{ id: "", status: "error", error: (error as Error).message }];
    }
  };
  /** The settings' project resolver (aliases to their key), or labels as stored when the settings cannot be read. */
  const projectOrStored = (settings: () => Parameters<typeof projectResolver>[0]) => {
    try {
      return projectResolver(settings());
    } catch {
      return storedProject;
    }
  };

  server.registerTool(
    "task_list",
    {
      title: "List Dodd tasks",
      description:
        "List tasks, most urgent first (overdue, due soon, priority). Open tasks only unless include_closed or status says otherwise. Returns fields without the body; use task_get for one task in full.",
      inputSchema: {
        status: z.array(z.string()).optional().describe("Only these status ids (project_list lists them)."),
        include_closed: z.boolean().optional().describe("Also list finished tasks (statuses in the closed category)."),
        owner: z.enum(OWNERS).optional().describe("'me' or 'ai'."),
        project: z.string().optional().describe("A project's key, name or alias: its tasks, including those still filed under an alias the project absorbed."),
        unfiled: z.boolean().optional().describe("Only tasks with no project (a project named 'none' is a project, not this)."),
        label: z.string().optional(),
        query: z.string().optional().describe("Case-insensitive text in the title or body."),
        ready_for_agent: z.boolean().optional().describe("Only AI tasks that have a brief, are still todo and are not scheduled for a later day."),
        scope: z.enum(WORK_SCOPES).optional().describe(`The records behind a count the brief or the dashboard shows, by its name: ${WORK_SCOPES.map((s) => `${s} (${SCOPE_DEFS[s].label})`).join("; ")}.`),
        due_by: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Only tasks due on or before this date."),
        limit: z.number().int().min(1).max(500).optional().describe("Default 50."),
      },
      annotations: { readOnlyHint: true },
    },
    (a) =>
      guard(() => {
        const s = store();
        const all = s.list();
        const q = a.query?.toLowerCase();
        const today = localDate();
        const projectOf = projectOrStored(() => s.settings());
        const rows = all
          .filter((t) => (a.status ? a.status.includes(t.status) : a.include_closed || isOpen(t)))
          .filter((t) => !a.owner || t.owner === a.owner)
          .filter((t) => inProject(t, { project: a.project, unfiled: a.unfiled }, projectOf))
          .filter((t) => !a.label || (t.labels ?? []).includes(a.label))
          .filter((t) => !q || `${t.title}\n${t.body}`.toLowerCase().includes(q))
          .filter((t) => !a.ready_for_agent || isReadyForAgent(t))
          .filter((t) => !a.scope || inScope(t, a.scope, today))
          .filter((t) => !a.due_by || (!!t.due && t.due <= a.due_by))
          .sort(compareTasks);
        const limit = a.limit ?? 50;
        // A broken file has no project, due date or priority left to filter by, so it is named whatever was asked.
        const broken = all.filter((t) => t.broken).map((t) => `${t.id}: content/${t.path}`);
        return ok({ total: rows.length, returned: Math.min(limit, rows.length), today, ...(a.scope ? { scope: a.scope } : {}), ...(broken.length ? { broken_files: broken } : {}), tasks: rows.slice(0, limit).map(summary) });
      }),
  );

  server.registerTool(
    "task_get",
    {
      title: "Read a Dodd task",
      description:
        "One task in full: every field, the markdown body (notes, checklist, '## Brief'), linked sessions with the command that reopens each (`resume`; `resume_unknown` lists the ones whose harness is not known), its file path, and the comments (the conversation about it: 'me' is the user, anything else an agent).",
      inputSchema: {
        id: TaskGetInput.shape.id.describe("Task id (e.g. T-0042) or its project key (e.g. CSA-12)."),
        if_updated: TaskGetInput.shape.if_updated.describe("Require the task's 'updated' value to match this one."),
      },
      annotations: { readOnlyHint: true },
    },
    (a) =>
      guard(() => {
        try {
          // The server is reached through stdio or the local HTTP request guard.
          // The activity actor label supplied by an MCP client carries no authority.
          const ctx = taskActionContext(ws, { kind: "local-mcp" });
          const { value: t } = taskGetAction.invoke(ctx, a);
          // Answers to this task's questions: deliver pending ones and repair damaged records first.
          // A no-task answer belongs to this task's report only when its question named this task.
          const namesThis = (id: string) => {
            try {
              const ref = getDecision(ws.stateDir, id)?.asked_by.ref.trim().toUpperCase();
              return ref === t.id || (!!t.key && ref === t.key);
            } catch {
              return false;
            }
          };
          const problems = deliverPending(() => deliverTaskAnswersFor(ws, t.id)).filter((r) => r.status !== "no-task" || namesThis(r.id));
          return ok({ ...forAgent(t), ...resumeOf(ws, t), ...commentsOf(ws, t.id), ...(problems.length ? { delivery_problems: problems } : {}) });
        } catch (e) {
          if (!(e instanceof ActionError)) throw e;
          if (e.code === "not-found") return fail(`no task ${a.id}; call task_list to find it`);
          return fail(e.message, { code: e.code });
        }
      }),
  );

  server.registerTool(
    "task_comment",
    {
      title: "Comment on a Dodd task",
      description:
        "Add a comment to a task: progress, a question for the user, what you found. It is shown in the task's conversation as written by this agent (the user's own comments show as 'me'). Pass session_id (the CLAUDE_CODE_SESSION_ID environment variable) so the user can open the session the comment came from. Read the existing comments with task_get first.",
      inputSchema: {
        id: z.string().describe("Task id (e.g. T-0042) or its project key (e.g. CSA-12)."),
        text: z.string().min(1).max(20_000).describe("Markdown."),
        session_id: z.string().optional().describe("This Claude Code session's id (CLAUDE_CODE_SESSION_ID)."),
      },
    },
    (a) =>
      guard(() =>
        runAct(() => {
          const session = a.session_id?.trim() || (allowEnvSessionId ? process.env.CLAUDE_CODE_SESSION_ID : undefined) || undefined;
          const s = store();
          const c = addComment(s, ws.contentDir, ws.stateDir, s.idOf(a.id), {
            text: a.text,
            author: { kind: "agent", name: defaultActor },
            session: session && isSessionId(session) ? session : undefined,
          });
          return ok(c);
        }),
      ),
  );

  server.registerTool(
    "task_create",
    {
      title: "Create a Dodd task",
      description:
        "Create a task. Only title is required. For work to hand to an agent set owner 'ai' and put a '## Brief' section in the body. The task is on disk when this returns.",
      inputSchema: z.strictObject(createShape), // a text under a name it doesn't know is refused, not dropped
    },
    (a) =>
      guard(() =>
        runAct(() => {
          const { body, ...fields } = a;
          return ok(forAgent(store().create(fields, body ?? "")));
        }),
      ),
  );

  server.registerTool(
    "task_update",
    {
      title: "Update a Dodd task",
      description:
        "Change fields of a task. null clears an optional field. 'body' replaces the whole body; 'append' adds a paragraph to the end of it instead (for progress notes). Pass if_updated (the 'updated' value you read) so a change made meanwhile is not overwritten.",
      // Strict: a field that isn't one of a task's is refused, not left out without a word.
      inputSchema: z.strictObject({
        id: z.string().describe("Task id (e.g. T-0042) or its project key (e.g. CSA-12)."),
        ...patchShape,
        append: z.string().max(20_000).optional().describe("Text to add at the end of the body, after a blank line."),
        if_updated: z.string().optional().describe("The task's whole 'updated' value from your last read; the update is refused if the task changed since, also by hand in its file."),
      }),
    },
    (a) =>
      guard(() =>
        runAct(() => {
          const { id, append, if_updated, ...patch } = a;
          const s = store();
          const tid = id.trim().toUpperCase();
          if (!append && !Object.keys(patch).length) return fail("nothing to change: pass at least one field, body or append");
          if (!append) return ok(forAgent(s.update(tid, patch, if_updated)));
          if (!s.get(tid)) return fail(`no task ${id}; call task_list to find it`);
          // Added to the notes as they are under the write lock, never to a copy read before it.
          return ok(forAgent(s.update(tid, (cur: Task) => {
            const base = (patch.body ?? cur.body).trimEnd();
            return { ...patch, body: `${base ? `${base}\n\n` : ""}${append.trim()}\n` };
          }, if_updated)));
        }),
      ),
  );

  server.registerTool(
    "task_link_session",
    {
      title: "Link a Claude session to a task",
      description:
        "Record that a Claude Code session worked on a task, so it can be found and resumed later (claude --resume <id>). Call it when you start working on a task. The current session's id is in the CLAUDE_CODE_SESSION_ID environment variable (bash: echo $CLAUDE_CODE_SESSION_ID; PowerShell: $env:CLAUDE_CODE_SESSION_ID).",
      inputSchema: {
        id: z.string().describe("Task id (e.g. T-0042) or its project key (e.g. CSA-12)."),
        session_id: z.string().describe("The Claude Code session id (a UUID)."),
        harness: z
          .string()
          .regex(/^[a-z][a-z0-9-]{0,39}$/)
          .optional()
          .describe("The harness this session runs in, e.g. 'claude-code' or 'codex'. Given, the session also becomes the task's worker (who is on it now)."),
      },
    },
    (a) =>
      guard(() =>
        runAct(() => {
          const sid = a.session_id.trim();
          if (!isSessionId(sid)) return fail(`not a session id: ${a.session_id}`);
          const ref = a.id.trim().toUpperCase();
          let harness = a.harness;
          // Another agent's connection says which agent it is; Claude Code's is also the one of clients that don't say.
          if (!harness && defaultHarness !== "claude-code") {
            const t = store().get(ref);
            // Unsaid, it never takes the task from another session, whose worker entry can be all that names its agent.
            // It may also link a session of another agent: what is on record for that one counts.
            const recorded = t?.worker && t.worker.session !== sid ? "" : recordedHarness(ws, t, sid) ?? sessionLogHarnesses(ws.contentDir, [sid]).get(sid) ?? defaultHarness;
            // Version 7 ids are Codex's: no other program's connection claims one.
            if (recorded === defaultHarness && (defaultHarness === "codex" || resumeCommandFor(sid))) harness = defaultHarness;
          }
          const task = store().linkSession(ref, sid, { harness });
          return ok({ ...summary(task), updated: revisionOf(task) });
        }),
      ),
  );

  server.registerTool(
    "inbox_capture",
    {
      title: "Capture to the Dodd brain dump",
      description:
        "Drop an unstructured note into the brain dump (content/inbox/) for later triage. Use it for anything worth not forgetting that is not yet a task. 'name: the rest' names the note by what comes before the colon (the title and file name); otherwise the first line, shortened, is the title. The whole text is always kept.",
      inputSchema: {
        text: z.string().min(1).max(20_000),
        source: z.string().max(200).optional().describe("Where it came from, e.g. 'session in <project>'."),
      },
    },
    (a) => guard(() => runAct(() => ok(captureNote(ws.contentDir, a.text, a.source)))),
  );

  server.registerTool(
    "inbox_list",
    {
      title: "List the Dodd brain dump",
      description: "Every note still waiting for triage, newest first, with its full text. not_read names notes whose files can't be read.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () => guard(() => {
      const { notes, skipped } = readNotes(ws.contentDir);
      return ok({ total: notes.length, notes: notes.map(({ id, title, text, captured }) => ({ id, title, text, captured })), ...(skipped.length ? { not_read: skipped } : {}) });
    }),
  );

  server.registerTool(
    "inbox_triage",
    {
      title: "Triage a brain-dump note into tasks",
      description:
        "Turn one inbox note into zero or more tasks and archive the note (moved to inbox/triaged/, naming the tasks it became). Calling it again for a note already triaged creates nothing and returns the same tasks with repeated: true. All tasks are validated first: if any field is invalid nothing is written. Pass an empty tasks list with a reason to archive a note that needs no task. Only call this after the user confirmed the proposed tasks.",
      inputSchema: {
        note_id: z.string().describe("The note id from inbox_list, e.g. inbox/2026-10-22-call-the-vendor.md."),
        tasks: z
          .array(z.strictObject(createShape)) // refused like task_create's: the note is archived, so a dropped text is gone
          .max(20)
          .describe("The tasks to create; each takes the same fields as task_create (source defaults to the archived note)."),
        reason: z.string().max(200).optional().describe("Why no task, when tasks is empty (e.g. 'duplicate of T-0012', 'done already')."),
      },
    },
    (a) =>
      guard(() =>
        runAct(() => {
          const inputs = a.tasks.map(({ body, ...fields }) => ({ fields, body }));
          const r = triageNote(store(), ws.contentDir, a.note_id.trim(), inputs, a.reason);
          return ok({ note: r.note, archived_as: r.archivedAs, tasks: r.tasks.map(summary), ...(r.repeated ? { repeated: true } : {}), ...(r.warning ? { warning: r.warning } : {}) });
        }),
      ),
  );

  server.registerTool(
    "inbox_archive",
    {
      title: "Archive a brain-dump note",
      description:
        "Move a note out of the inbox without making a task (it is kept in inbox/triaged/ with the reason). Use inbox_triage when the note becomes tasks.",
      inputSchema: {
        note_id: z.string(),
        reason: z.string().min(1).max(200).describe("e.g. 'duplicate of T-0012', 'done already', 'not needed'."),
        became: z.array(z.string()).max(20).optional().describe("Task ids it became, if you created them separately."),
      },
    },
    (a) => guard(() => runAct(() => ok({ archived_as: archiveNote(ws.contentDir, a.note_id.trim(), { reason: a.reason, became: a.became }) }))),
  );

  server.registerTool(
    "project_list",
    {
      title: "List Dodd projects, labels, statuses and priorities",
      description:
        "What a task can be filed under and set to: registered projects from manifests or task settings (group 'project'), free text already on tasks (group 'used'), defaultProject, labels, statuses with categories, and priorities. Use a stable project key when names overlap.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      guard(() => {
        const s = store();
        const tasks = s.list();
        const settings = s.settings();
        return ok({
          // A picker may start in a project's directory; tool output never carries machine paths.
          projects: projectChoices(ws.contentDir, tasks, settings).map(({ dir: _dir, ...choice }) => choice),
          ...(settings.defaultProject ? { defaultProject: settings.defaultProject } : {}),
          labels: labelChoices(tasks),
          statuses: settings.statuses.map((x) => ({ id: x.id, label: x.label, category: x.category })),
          priorities: settings.priorities.map((x) => ({ id: x.id, label: x.label })),
        });
      }),
  );

  server.registerTool(
    "project_add",
    {
      title: "Add a project to Dodd",
      description:
        "Add a project when the user asked for it, like Add project on the dashboard. It is saved when this returns, and project_context finds it by its folder. Refused, with nothing saved: a key or name that is taken, a folder that isn't there, that meets or is a worktree of another project's, or that is a whole drive or holds the home folder or Dodd's workspace. No tool changes or removes a project.",
      inputSchema: z.strictObject({
        key: z.string().describe("2 to 10 capital letters or digits, a letter first, e.g. CSA. Its tasks are numbered CSA-1, CSA-2. It can't change later."),
        name: z.string(),
        folder: z.string().optional().describe("The whole path of its folder on this computer."),
        description: z.string().optional().describe("What belongs in it, at most 500 characters."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (a) =>
      guard(() => {
        try {
          const { dir: _dir, ...project } = runAct(() => addProject(store(), workspaceRoot, { key: a.key, name: a.name, description: a.description, dir: a.folder }, { strictFolder: true }));
          return ok({ ...project, ...(a.folder?.trim() ? {} : { note: "Without a folder, project_context finds it by key or name only." }) });
        } catch (e) {
          if (e instanceof TaskSettingsInvalidError) return fail("the project was not added", { issues: e.issues.map(({ field, message }) => ({ field: field === "dir" ? "folder" : field, message })) });
          if (e instanceof TaskSettingsConflictError) return fail("the task settings changed at the same moment and nothing was saved here; make the same call again");
          if (e instanceof TaskSettingsCommentsError) return fail("the project was not added: the comments in content/tasks/settings.yaml would be lost. Ask the user to add it on the dashboard (Projects, Add project), which asks about them first");
          // The system's own words name a path of this computer.
          const code = (e as NodeJS.ErrnoException).code;
          if (code) return fail(`the project was not added: ${isLockFault(e) ? "Dodd's folder .dodd" : "content/tasks/settings.yaml"} can't be written (${code})`);
          throw e;
        }
      }),
  );

  server.registerTool(
    "decision_ask",
    {
      title: "Ask the user a question in Dodd",
      description:
        "Post a question with 2 to 6 answers to the user's Needs you list, for a choice you should not make alone and that can wait (the user answers in the dashboard, maybe hours later). Name who is asking: a task id or key (the answer then reaches that task; task_get shows it in its notes or comments), a job name, or this session's id. Returns the question id; check it later with decision_get. If you need the answer now, ask in the conversation instead.",
      inputSchema: {
        question: z.string().min(3).max(500),
        options: z.array(z.string().min(1).max(120)).min(2).max(6).describe("Short answers, e.g. ['Ship Friday', 'Wait for QA']."),
        allow_other: z.boolean().optional().describe("Accept a free-text answer too (default true)."),
        context: z.string().max(2000).optional().describe("What the user needs to know to answer, a few lines."),
        references: z.array(z.string().min(1).max(300)).max(10).optional().describe("Paths of the files the question rests on, at most 10. They are shown as text and never opened."),
        sessions: z.array(z.string().min(1).max(120)).max(10).optional().describe("Ids of the sessions it rests on, at most 10."),
        asked_by: z.object({ kind: z.enum(["task", "job", "session"]), ref: z.string().min(1).max(120) }),
      },
    },
    (a) => guard(() => runAct(() => ok(askDecision(ws.stateDir, a, { resolveTask: taskResolver(store()) })))),
  );

  server.registerTool(
    "decision_get",
    {
      title: "Read a question's answer",
      description: "A question from decision_ask, with the user's answer once given (answer.choice, answer.note). Reading a session's answered question marks it delivered; a task's answer is delivered as a task comment authored by dodd (delivery shows a problem), and a job's answer only by its next run.",
      inputSchema: { id: z.string().describe("The id decision_ask returned, e.g. Q-mg9x1k2a7f3c.") },
    },
    (a) =>
      guard(() =>
        runAct(() => {
          const q = getDecision(ws.stateDir, a.id.trim());
          if (!q) return fail(`no question ${a.id}; call decision_list to find it`);
          // A numbered task answer is settled by its delivery record, not by this read.
          const numberedTask = q.asked_by.kind === "task" && q.answer?.rev !== undefined;
          const problems = numberedTask ? deliverPending(() => [deliverTaskAnswer(ws, q.id, { rev: q.answer!.rev })]) : [];
          // A job's answer is acknowledged only by the run whose prompt contained it.
          if (q.answer && !q.delivered_at && !numberedTask && q.asked_by.kind !== "job") markDelivered(ws.stateDir, [q]);
          return ok({ ...(getDecision(ws.stateDir, q.id) ?? q), ...(problems.length ? { delivery: problems[0] } : {}) });
        }),
      ),
  );

  server.registerTool(
    "decision_list",
    {
      title: "List questions in Dodd",
      description: "Questions waiting for the user (default), or answered ones too, optionally only those a given task, job or session asked. not_read names questions whose files can't be read. Also completes delivery of saved task answers; delivery_problems lists any that cannot reach their task.",
      inputSchema: {
        include_answered: z.boolean().optional(),
        asked_by_ref: z.string().optional().describe("Only questions this task id, job name or session id asked."),
      },
      annotations: { readOnlyHint: true },
    },
    (a) =>
      guard(() => {
        const problems = deliverPending(() => deliverPendingTaskAnswers(ws));
        const { decisions: qs, unread } = readDecisions(ws.stateDir, {
          ...(a.include_answered ? {} : { open: true }),
          ...(a.asked_by_ref ? { asked_by: { ref: a.asked_by_ref } } : {}),
        });
        // Not in `total`: a question that couldn't be read may be waiting too.
        const not_read = unread.map(({ id, reason }) => ({ id, reason }));
        return ok({ total: qs.length, decisions: qs.slice(0, 50), ...(not_read.length ? { not_read } : {}), ...(problems.length ? { delivery_problems: problems } : {}) });
      }),
  );

  server.registerTool(
    "dodd_brief",
    {
      title: "Dodd snapshot brief",
      description:
        "Where things stand, in about 600 tokens: today's tasks (overdue, due, in progress, ready for an agent), questions and rounds of questions waiting, Needs you, job health, untracked sessions, active missions and the next actions sessions left behind. Read it first in a session about the user's work instead of scanning the workspace. Delivers any saved task answer that has not reached its task yet.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      deliverPending(() => deliverPendingTaskAnswers(ws));
      // The dashboard knows job health and every Needs you rule; ask it first. Its brief is used only when it
      // names this server's workspace: a dashboard for another workspace (the default URL while this server
      // serves a second workspace) would show that workspace's tasks and next actions as this one's.
      const base = trimTrailingSlashes(process.env.DODD_DASHBOARD_URL || "http://127.0.0.1:38472");
      let otherWorkspace = false;
      try {
        // Generous: a dev-mode dashboard compiles the route on its first request.
        const res = await fetch(`${base}/api/brief`, { signal: AbortSignal.timeout(10_000) });
        if (res.ok) {
          const text = await res.text();
          if (res.headers.get(BRIEF_WORKSPACE_HEADER) === workspaceFingerprint(ws)) {
            return { content: [{ type: "text", text: capBrief(text) }] };
          }
          otherWorkspace = true;
        }
      } catch {
        /* not running: build what the files can tell */
      }
      const unread: ("tasks" | "decisions" | "rounds" | "missions")[] = [];
      const read = <T>(source: typeof unread[number], load: () => T[]): T[] => {
        try {
          return load();
        } catch {
          unread.push(source);
          return [];
        }
      };
      // The same roadmap line the dashboard's brief gives (ready steps included), from the files.
      let roadmapsLine = "";
      try {
        roadmapsLine = roadmapsBriefLine(listRoadmaps(ws.contentDir, ws.stateDir));
      } catch {
        /* omit if unreadable, as the dashboard does */
      }
      const tasks = read("tasks", () => store().list());
      const text = buildBrief({
        tasks,
        projectOf: projectOrStored(() => store().settings()),
        decisions: read("decisions", () => {
          const found = readDecisions(ws.stateDir, { open: true });
          if (found.unread.length) unread.push("decisions");
          return found.decisions;
        }),
        rounds: read("rounds", () => {
          const found = readRounds(ws.stateDir);
          if (found.unread.length) unread.push("rounds");
          return briefRounds(found.rounds);
        }),
        missions: read("missions", () => activeMissions(ws.contentDir)),
        jobs: null,
        paused: null,
        untracked: null,
        needsYou: null,
        nextActions: withSavedNextActions(presenceNextActions(ws.stateDir, new Date(), 50), ws.contentDir, new Date(), tasks),
        dashboardUnavailable: true,
        extras: [unreadAnswersLine(ws.stateDir), roadmapsLine].filter(Boolean),
        unread,
        source: otherWorkspace
          ? "from the workspace files; the dashboard that answered serves another workspace (or is older than this server), so job health, Needs you and sessions are unknown"
          : "from the workspace files; the dashboard could not be reached, so job health, Needs you and sessions are unknown",
      });
      return { content: [{ type: "text", text }] };
    },
  );

  server.registerTool(
    "activity_list",
    {
      title: "What happened in Dodd",
      description:
        "Recent changes, newest first: tasks created, moved or edited, notes captured and triaged, questions asked and answered, rounds of questions asked, answered and withdrawn (area decision), sessions dismissed, schedules changed, jobs paused, mission status. Scheduled job runs are not included here (Activity > Feed on the dashboard shows them).",
      inputSchema: {
        days: z.number().int().min(1).max(90).optional().describe("How far back, default 7."),
        area: z.enum(["task", "inbox", "decision", "session", "job", "mission"]).optional(),
        limit: z.number().int().min(1).max(500).optional().describe("Default 50."),
      },
      annotations: { readOnlyHint: true },
    },
    (a) =>
      guard(() => {
        const since = new Date(Date.now() - (a.days ?? 7) * 86_400_000).toISOString();
        const kinds = a.area ? (a.area === "job" ? ["job.", "jobs."] : a.area === "decision" ? ["decision.", "round."] : [`${a.area}.`]) : undefined;
        const events = readActivity(ws.stateDir, { since, kinds, limit: a.limit ?? 50 });
        return ok({ total: events.length, events });
      }),
  );

  registerRoadmapTools(server, ws, guard, ok);
  registerJobTools(server, ws, opts.jobs);
  registerMissionTools(server, ws);

  return server;
}
