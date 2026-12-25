// The task format: one markdown file per task, fields in YAML frontmatter, the
// body for notes, a `## Brief` section for AI-covered tasks, and `- [ ]` lines
// as a checklist.
//
// Fields the user did not set are left out of the file rather than written as
// empty values, so a task file stays as short as the task. Unknown frontmatter
// keys are kept untouched (someone may add their own in VS Code).

import { z } from "zod";
import { dateProblem } from "./derive.ts";

/** The built-in statuses and priorities: what a workspace without
 *  content/tasks/settings.yaml uses. The ones in use come from the settings
 *  (settings.ts); the store checks a value against them. */
export const STATUSES = ["todo", "doing", "waiting", "blocked", "done", "dropped"] as const;
export const OWNERS = ["me", "ai"] as const;
export const PRIORITIES = ["p1", "p2", "p3"] as const;

/** A status id from the settings (the built-in ones are STATUSES). */
export type TaskStatus = string;
export type TaskOwner = (typeof OWNERS)[number];
/** A priority id from the settings (the built-in ones are PRIORITIES). */
export type TaskPriority = string;

/** The built-in statuses that count as finished. With settings, a status is
 *  finished when its category is "closed" (derive.ts isOpen). */
export const CLOSED: readonly TaskStatus[] = ["done", "dropped"];

const statusId = z.string().regex(/^[a-z][a-z0-9_-]{0,23}$/, "a status id from the task settings");
const priorityId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,15}$/, "a priority id from the task settings");

/** A day on the calendar, written YYYY-MM-DD; one message saying what is wrong (dateProblem). */
const date = z.string().superRefine((s, ctx) => {
  const problem = dateProblem(s);
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
});
const shortText = (max: number) => z.string().trim().min(1).max(max);

/** An absolute path on this machine: "C:\x", "C:/x", "\\server\share" or "/x". */
export const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/;
/** A git branch name: no spaces, no "..", no leading "-" or "/". */
const BRANCH = /^(?![-/])(?!.*\.\.)[A-Za-z0-9._/+-]+$/;
/** A harness id: "claude-code", "codex", "cursor", ... */
const HARNESS = /^[a-z][a-z0-9-]{0,39}$/;

/** Where the task's code work happens: a checkout path, or owner/name. */
const repoField = shortText(500);
const branchField = shortText(200).regex(BRANCH, "a git branch name, e.g. feat/my-change");
const worktreeField = shortText(500).regex(ABSOLUTE_PATH, "an absolute path to the worktree");
const prField = shortText(500).regex(/^https?:\/\/\S+$/, "the pull request's URL (http or https)");

/** The session working the task now, and the harness it runs in. Not `owner`
 *  (who the task is for: me or ai). */
export const WorkerSchema = z
  .object({
    session: shortText(80).optional(),
    harness: z.string().trim().regex(HARNESS, "a harness id like claude-code or codex").optional(),
  })
  .strict()
  .refine((w) => Boolean(w.session || w.harness), "give session, harness or both");
export type TaskWorker = z.infer<typeof WorkerSchema>;

/** Everything a caller may set. `id`, `created`, `updated` and `done_at` are
 *  owned by the store and never taken from input. */
export const TaskFieldsSchema = z
  .object({
    title: shortText(200),
    /** Default: the first open status in the settings (the store fills it). */
    status: statusId.optional(),
    owner: z.enum(OWNERS).default("me"),
    project: shortText(120).optional(),
    labels: z.array(shortText(40)).max(20).optional(),
    priority: priorityId.optional(),
    due: date.optional(),
    scheduled: date.optional(),
    estimate: shortText(20).optional(),
    jira: z
      .string()
      .trim()
      .regex(/^[A-Z][A-Z0-9]+-\d+$/, "a Jira key like ABC-123")
      .optional(),
    waiting_on: shortText(120).optional(),
    sessions: z.array(shortText(80)).max(500).optional(),
    links: z.array(shortText(200)).max(50).optional(),
    /** Files and folders on this machine the task is about: paths only, nothing is copied. */
    refs: z.array(shortText(500)).max(50).optional(),
    source: shortText(200).optional(),
    /** Code work: the repo, branch, worktree and pull request the task is done in. */
    repo: repoField.optional(),
    branch: branchField.optional(),
    worktree: worktreeField.optional(),
    pr: prField.optional(),
    worker: WorkerSchema.optional(),
  })
  .strict();

export type TaskFields = z.infer<typeof TaskFieldsSchema>;

/** A file with a zero byte in it counts as damaged (store.ts damageOf), so Dodd never writes one. */
export const ZERO_BYTES = "the notes hold a zero byte, which a task file can't keep";

/** A patch: any field may be set, and `null` clears an optional one. */
export const TaskPatchSchema = z
  .object({
    title: shortText(200),
    status: statusId,
    owner: z.enum(OWNERS),
    project: shortText(120).nullable(),
    labels: z.array(shortText(40)).max(20).nullable(),
    priority: priorityId.nullable(),
    due: date.nullable(),
    scheduled: date.nullable(),
    estimate: shortText(20).nullable(),
    jira: z
      .string()
      .trim()
      .regex(/^[A-Z][A-Z0-9]+-\d+$/, "a Jira key like ABC-123")
      .nullable(),
    waiting_on: shortText(120).nullable(),
    sessions: z.array(shortText(80)).max(500).nullable(),
    links: z.array(shortText(200)).max(50).nullable(),
    refs: z.array(shortText(500)).max(50).nullable(),
    source: shortText(200).nullable(),
    repo: repoField.nullable(),
    branch: branchField.nullable(),
    worktree: worktreeField.nullable(),
    pr: prField.nullable(),
    worker: WorkerSchema.nullable(),
    /** Replace the whole markdown body (notes, brief, checklist). */
    body: z.string().max(100_000).refine((s) => !s.includes("\0"), ZERO_BYTES),
  })
  .partial()
  .strict();

export type TaskPatch = z.infer<typeof TaskPatchSchema>;

/** A task as read from disk. */
export interface Task extends Omit<TaskFields, "status" | "owner"> {
  id: string;
  status: TaskStatus;
  owner: TaskOwner;
  /** The task's key in its project, e.g. "CSA-12", set by the store when the
   *  project is one from the settings. `id` (T-0042) stays the stable name of
   *  the file; the key changes when the task moves to another project. */
  key?: string;
  /** From the settings, not stored: what the status means. */
  category?: import("./derive.ts").TaskCategory;
  /** From the settings, not stored: the priority's place in its list (0 first). */
  priority_rank?: number;
  created: string;
  /** The revision an edit is checked against. A stand-in (`broken`) has a word here, not a date. */
  updated: string;
  done_at?: string;
  /** Markdown after the frontmatter. */
  body: string;
  /** Workspace-relative path, e.g. "tasks/T-0042-fix-the-thing.md". */
  path: string;
  /** Frontmatter keys this library does not know, kept as they were. */
  extra: Record<string, unknown>;
  /** Set when the file cannot be read or parsed (a Git conflict, a bad hand edit): why. Such a task is a stand-in
   *  that names the file; it counts as open, and every edit is refused so the file is never overwritten. */
  broken?: string;
}

/** Field-level validation messages, for a 400 response or a tool error. */
export class TaskValidationError extends Error {
  constructor(public readonly issues: { field: string; message: string }[]) {
    super(`invalid task: ${issues.map((i) => `${i.field}: ${i.message}`).join("; ")}`);
  }
}

export function issuesOf(err: z.ZodError): { field: string; message: string }[] {
  return err.issues.map((i) => ({ field: i.path.join(".") || "(task)", message: i.message }));
}
