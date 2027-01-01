// Reading and writing tasks. Every write goes to disk before the call returns,
// atomically (writeFileAtomic): a task is never only in memory, and a crash
// leaves the old file or the new one, never half of one.
//
// Ids are reserved by exclusively creating <stateDir>/tasks/ids/<id>, so the
// dashboard and an MCP server creating tasks at the same moment cannot both
// take the same number.

//
// Keys (CSA-12) are reserved the same way under <stateDir>/tasks/keys/.
//
// Deleting a task moves its file and its comments to content/.trash/tasks/,
// where restore() finds them; its id stays taken.

import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
// The subpath, not the index: the index also loads better-sqlite3, which the
// MCP server has no use for.
import { SETTLED_MS, stampOf } from "@dodd/core-lib/file-memory";
import { replaceFile, writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { NotUtf8Error, readToWrite } from "@dodd/core-lib/read-to-write";
import { projectMatches } from "@dodd/core-lib/project-identity";
import {
  OWNERS,
  ZERO_BYTES,
  TaskFieldsSchema,
  TaskPatchSchema,
  TaskValidationError,
  issuesOf,
  type Task,
  type TaskOwner,
  type TaskPatch,
  type TaskWorker,
} from "./schema.ts";
import { joinFrontmatter, rewriteFrontmatter, slugify, splitFrontmatter, type SplitDoc } from "./format.ts";
import { readData, splitFrontmatter as frontmatterParts } from "@dodd/core-lib/frontmatter";
import { dueMove, recordActivity } from "./activity.ts";
import { overSaves, StoreBusyError, withStoreWrite } from "./write-lock.ts";
import {
  DEFAULT_SETTINGS,
  TaskSettingsInvalidError,
  categoryOf,
  defaultStatus,
  findProject,
  loadTaskSettings,
  projectManifestError,
  saveTaskSettings,
  unusableSettings,
  type LoadedSettings,
  type TaskProject,
  type TaskSettings,
} from "./settings.ts";
import { patchOf, planTask, removesAnything, type PlannedMove, type TaskMove, type TaskNotMoved } from "./settings-moves.ts";
import { plainReason, settingsReadable } from "./task-usage.ts";

/** Where the tasks of a removed status, priority or project go: old -> new. */
export interface SettingsRemap {
  statuses?: Record<string, string>;
  priorities?: Record<string, string>;
  projects?: Record<string, string>;
}

export interface TaskStoreOptions {
  /** <workspace>/content */
  contentDir: string;
  /** <workspace>/.dodd */
  stateDir: string;
  /** Only read regular task files in this workspace when serving a scoped grant. */
  scopedReads?: boolean;
}

const ID_RE = /^T-(\d{4,})$/;
const FILE_RE = /^(T-\d{4,})(?:-.*)?\.md$/;
const KEY_RE = /^([A-Z][A-Z0-9]{1,9})-(\d+)$/;
const KNOWN = new Set([
  "id", "key", "title", "status", "owner", "project", "labels", "priority", "due", "scheduled", "estimate",
  "jira", "waiting_on", "sessions", "links", "refs", "source", "created", "updated", "done_at",
  "repo", "branch", "worktree", "pr",
]);

/** A `worker:` from disk, or undefined when it is not a {session?, harness?}
 *  object (a hand edit that does not fit is then kept in `extra` as written). */
function asWorker(v: unknown): TaskWorker | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const session = asString(o.session);
  const harness = asString(o.harness);
  if (!session && !harness) return undefined;
  return { ...(session ? { session } : {}), ...(harness ? { harness } : {}) };
}

/** There is no such file; on Linux also when a file stands on the way to it. */
export const isMissing = (e: unknown): boolean => ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "");

export class TaskNotFoundError extends Error {
  constructor(public readonly id: string) {
    super(`no task ${id}`);
  }
}

/** Someone else changed the task after the caller read it. */
export class TaskConflictError extends Error {
  constructor(public readonly id: string, public readonly current: string) {
    super(`task ${id} changed since it was read (now updated ${current})`);
  }
}

/** The notes that the first run of an update read, those it wanted to write, and the key it took. */
interface FirstRun { read?: string; wanted?: string; key?: string }

/** How long an update waits (ms) before its new look at a file that can't be read: an editor may have written half of it. */
const LOOK_AGAIN = 100;

function nowIso(): string {
  return new Date().toISOString();
}

/** An item of a list as text. "- Note: see this" is a mapping to YAML and a line of words to whoever wrote it. */
const itemText = (x: unknown): string =>
  (typeof x === "object" && x !== null && !Array.isArray(x) ? Object.entries(x).map(([k, v]) => (v === null ? `${k}:` : `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`)).join(", ") : String(x)).trim();

/** One value written by hand without a list ("labels: urgent") is a list of one. */
function asStringArray(v: unknown): string[] | undefined {
  if (!Array.isArray(v) && typeof v !== "string" && typeof v !== "number") return undefined;
  const out = [v].flat().map(itemText).filter(Boolean);
  return out.length ? out : undefined;
}

function asString(v: unknown): string | undefined {
  if (v === null || v === undefined) return undefined;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).trim();
  return s.length ? s : undefined;
}

/** Fill in what the settings say about a task: its status category and its
 *  priority's rank. */
function decorate(t: Task, s: TaskSettings): Task {
  t.category = categoryOf(s, t.status);
  const rank = t.priority ? s.priorities.findIndex((p) => p.id === t.priority) : -1;
  t.priority_rank = rank >= 0 ? rank : undefined;
  return t;
}

/** A file on disk -> a Task. Tolerant: hand-edited values that do not fit the
 *  schema are shown as they are rather than hiding the task. */
function taskFromDoc({ data, body }: SplitDoc, relPath: string, fallbackId: string, settings: TaskSettings): Task {
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) if (!KNOWN.has(k)) extra[k] = v;
  const worker = asWorker(data.worker);
  if (worker) delete extra.worker;
  // A status or priority the settings do not have (a broken settings file, a
  // hand edit) is kept as written, so saving any other field never rewrites
  // it; an unknown status counts as open (categoryOf).
  const rawStatus = asString(data.status);
  const status = rawStatus ?? defaultStatus(settings);
  const owner = OWNERS.includes(data.owner as TaskOwner) ? (data.owner as TaskOwner) : "me";
  const key = asString(data.key);
  return decorate({
    id: asString(data.id) ?? fallbackId,
    key: key && KEY_RE.test(key) ? key : undefined,
    title: asString(data.title) ?? fallbackId,
    status,
    owner,
    project: asString(data.project),
    labels: asStringArray(data.labels),
    priority: asString(data.priority),
    due: asString(data.due),
    scheduled: asString(data.scheduled),
    estimate: asString(data.estimate),
    jira: asString(data.jira),
    waiting_on: asString(data.waiting_on),
    sessions: asStringArray(data.sessions),
    links: asStringArray(data.links),
    refs: asStringArray(data.refs),
    source: asString(data.source),
    repo: asString(data.repo),
    branch: asString(data.branch),
    worktree: asString(data.worktree),
    pr: asString(data.pr),
    worker,
    created: asString(data.created) ?? "",
    updated: asString(data.updated) ?? "",
    done_at: asString(data.done_at),
    body,
    path: relPath,
    extra,
  }, settings);
}

/** Why a file's text is no whole task, or null. These parse without an error, but a save would write over what is
 *  there. A file with no frontmatter at all is a plain note and stays a task. */
function damageOf(text: string): string | null {
  const t = text.replace(/^\uFEFF/, "");
  if (!t.trim()) return "the file is empty";
  if (t.includes("\0")) return "it holds zero bytes, as after a power cut";
  // Blank lines first hide the frontmatter: every reader of a task file looks for --- on the first line only.
  const lines = t.split("\n");
  const first = lines.findIndex((l) => l.trim());
  if (/^<{7}(?:\s|$)/.test(lines[first])) return "it starts with a Git conflict";
  if (first > 0 && /^\uFEFF?---[ \t]*(?:(?:ya?ml|json)[ \t]*)?\r?$/i.test(lines[first])) return "its frontmatter does not start on the first line";
  if (!/^---(?!-)/.test(t)) return null;
  const parts = frontmatterParts(t);
  if (!parts) return "its frontmatter has no closing ---";
  const data = readData(parts);
  return data == null || (typeof data === "object" && !Array.isArray(data)) ? null : "its frontmatter has no fields (name: value)";
}

/** A task file's frontmatter, for a reader that does not open the store. Throws where the store would show the file
 *  as broken. */
export function taskFileData(text: string): Record<string, unknown> {
  const damage = damageOf(text);
  if (damage) throw new Error(damage);
  return splitFrontmatter(text).data;
}

/** The first key in a broken file's frontmatter: up to the closing ---, or the first empty line without one. The
 *  notes below may name other tasks' keys. */
function keyInText(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^\uFEFF?---[ \t]*$/.test(l)) + 1;
  if (!start) return undefined;
  const end = lines.findIndex((l, i) => i >= start && (/^---[ \t]*$/.test(l) || !l.trim()));
  for (const l of lines.slice(start, end < 0 ? undefined : end)) {
    const m = /^key: *(["']?)([A-Z][A-Z0-9]{1,9}-\d+)\1 *$/.exec(l);
    if (m) return m[2];
  }
  return undefined;
}

/** The `updated` of a stand-in. No task matches it, not even one without `updated`, so an edit that started from the
 *  stand-in is a conflict once the file is repaired and never replaces what the owner wrote. */
const UNREADABLE = "unreadable";

/** The stand-in for a task file that cannot be read or parsed. It keeps the id from the file name and the key in
 *  its frontmatter, so a lookup by either still finds it and the key is not given to another task. */
function brokenTask(text: string, relPath: string, id: string, error: unknown, settings: TaskSettings): Task {
  const why = ((error as Error)?.message ?? String(error)).split("\n")[0].replace(/:$/, "");
  const file = relPath.slice(relPath.lastIndexOf("/") + 1);
  return decorate({
    id,
    key: keyInText(text),
    title: `Broken task file: ${file}`,
    status: defaultStatus(settings),
    owner: "me",
    created: "",
    updated: UNREADABLE,
    body: `Dodd can't read content/${relPath}: ${why}\n\nRepair the file by hand. Until then it shows as open, and Dodd refuses to change it.\n`,
    path: relPath,
    extra: {},
    broken: why,
  }, settings);
}

/** What list() keeps of one file: the parsed text, never anything taken from the settings. */
interface Remembered {
  stamp: string;
  doc: SplitDoc;
}

/** Per tasks folder, for the whole process: callers open a store for every request, and the dashboard's startup code and its
 *  pages are separate bundles, so it hangs on globalThis. A file's entry holds only while its stamp is the same, and only list()
 *  reads it; idOf() asks list() where to look. `clockLead`: the furthest the wall clock has run ahead of the process's steady clock. */
const MEMORY = Symbol.for("dodd.task-list");
const memory = ((globalThis as Record<symbol, unknown>)[MEMORY] ??= { remembered: new Map(), clockLead: -Infinity }) as {
  remembered: Map<string, Map<string, Remembered>>;
  clockLead: number;
};

/** A clock set back can give a later save the dates of an earlier one, so nothing kept from before is used. */
function forgetAfterClockStepBack(): void {
  const lead = Date.now() - performance.now();
  if (lead < memory.clockLead - 500) {
    memory.remembered.clear();
    memory.clockLead = lead;
  } else memory.clockLead = Math.max(memory.clockLead, lead);
}

/** A copy to keep, or undefined when it would not be the same as what was read: odd values in the frontmatter can't
 *  be copied (a YAML merge symbol) or come out as another type (binary). Such a file is read every time. */
function copyToKeep(doc: SplitDoc): SplitDoc | undefined {
  try {
    const data = structuredClone(doc.data);
    return isDeepStrictEqual(data, doc.data) ? { data, body: doc.body } : undefined;
  } catch {
    return undefined;
  }
}

function frontmatterOf(t: Task): Record<string, unknown> {
  return {
    id: t.id,
    key: t.key,
    title: t.title,
    status: t.status,
    owner: t.owner,
    priority: t.priority,
    due: t.due,
    scheduled: t.scheduled,
    estimate: t.estimate,
    project: t.project,
    labels: t.labels?.length ? t.labels : undefined,
    jira: t.jira,
    waiting_on: t.waiting_on,
    links: t.links?.length ? t.links : undefined,
    refs: t.refs?.length ? t.refs : undefined,
    sessions: t.sessions?.length ? t.sessions : undefined,
    source: t.source,
    repo: t.repo,
    branch: t.branch,
    worktree: t.worktree,
    pr: t.pr,
    worker: t.worker,
    created: t.created,
    updated: t.updated,
    done_at: t.done_at,
    ...t.extra,
  };
}

/** A task's revision for somebody who reads it now and writes later: `updated`, and behind a # a mark of its properties and notes. An edit
 *  of them by hand leaves `updated` as it was; the mark shows it. A comment in the header is in neither. It is the mark of the text that the store writes, so a task has the same one before
 *  and after it is stored. The store takes both forms back. */
export const revisionOf = (t: Task): string => `${t.updated}#${createHash("sha256").update(joinFrontmatter(frontmatterOf(t), t.body)).digest("hex").slice(0, 12)}`;
/** The task's revision in the form that the caller has. */
export const revisionAs = (t: Task, seen: string | undefined): string => (seen !== t.updated && /#[0-9a-f]{12}$/.test(seen ?? "") ? revisionOf(t) : t.updated);

export function openTaskStore(opts: TaskStoreOptions) {
  const dir = join(opts.contentDir, "tasks");
  const trashDir = join(opts.contentDir, ".trash", "tasks");
  const idDir = join(opts.stateDir, "tasks", "ids");
  const keyDir = join(opts.stateDir, "tasks", "keys");

  /** Read on every call, like the tasks: an edit on the settings page or in
   *  VS Code applies at once. */
  function settings(): LoadedSettings {
    return loadTaskSettings(opts.contentDir);
  }

  function filesIn(d: string): { id: string; file: string }[] {
    if (!existsSync(d)) return [];
    return readdirSync(d)
      .map((file) => ({ file, m: file.match(FILE_RE) }))
      .filter((x): x is { file: string; m: RegExpMatchArray } => Boolean(x.m))
      .map(({ file, m }) => ({ id: m[1], file }));
  }

  function files(): { id: string; file: string }[] {
    if (opts.scopedReads) {
      if (!existsSync(dir) || realpathSync(dir) !== join(realpathSync(opts.contentDir), "tasks")) return [];
      return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const match = entry.isFile() && FILE_RE.exec(entry.name);
        return match ? [{ id: match[1], file: entry.name }] : [];
      });
    }
    return filesIn(dir);
  }

  /** One file -> its task, or a stand-in that says why it cannot be read (brokenTask). A scoped read throws
   *  instead, and so does a file that is gone. `keep` gets the parsed text, never that of a stand-in: a file can
   *  be unreadable for a moment without its stamp changing. `known`: the file's text, when the caller has read it. */
  function readIn(base: string, shown: string, id: string, file: string, s: TaskSettings, keep?: (doc: SplitDoc) => void, known?: string): Task {
    let text = "";
    try {
      text = known ?? readFileSync(join(base, file), "utf8");
      const damage = damageOf(text);
      if (damage) throw new Error(damage);
      const doc = splitFrontmatter(text);
      const task = taskFromDoc(doc, `${shown}/${file}`, id, s);
      keep?.(doc);
      return task;
    } catch (error) {
      if (opts.scopedReads || (error as NodeJS.ErrnoException).code === "ENOENT") throw error;
      return brokenTask(text, `${shown}/${file}`, id, error, s);
    }
  }

  function readAll(base: string, shown: string, found: { id: string; file: string }[], s: TaskSettings, keep?: (doc: SplitDoc) => void): Task[] {
    return found.flatMap(({ id, file }) => {
      try {
        return [readIn(base, shown, id, file, s, keep)];
      } catch {
        // Deleted since the listing, or a scoped read: a broken sibling must not expose its diagnostics or mask
        // a readable task when a granted action resolves a project key.
        return [];
      }
    });
  }

  function read(id: string, file: string, s: TaskSettings = settings(), known?: string): Task {
    return readIn(dir, "tasks", id, file, s, undefined, known);
  }

  /** A task to change, and the very text it was read from: what is written is made from that one, never from a second read
   *  that an editor's save can come before. `refused`: why the file can't be changed. */
  function readToChange(id: string, file: string, s: TaskSettings): { raw: string; cur: Task } | { refused: unknown } {
    let raw: string | undefined, refused: unknown;
    try {
      raw = readToWrite(join(dir, file), `content/tasks/${file}`);
    } catch (e) {
      refused = e instanceof NotUtf8Error ? new TaskValidationError([{ field: "file", message: e.message }]) : e;
    }
    try {
      const cur = read(id, file, s, raw);
      if (cur.broken) return { refused: new TaskValidationError([{ field: "file", message: `content/${cur.path} can't be read (${cur.broken}); repair it by hand first` }]) };
      return raw === undefined ? { refused } : { raw, cur };
    } catch (e) {
      return { refused: e };
    }
  }

  /** Every task, each read from its file. Whatever writes a task, or decides what to write there or into
   *  a question, uses this and read(). */
  function listFromDisk(): Task[] {
    return readAll(dir, "tasks", files(), settings());
  }

  /** Every task, for showing and searching. A file whose stamp has not changed is not read again; the settings are
   *  applied on every call. A scoped read always goes to disk. */
  function list(): Task[] {
    if (opts.scopedReads) return listFromDisk();
    const s = settings();
    forgetAfterClockStepBack();
    const known = memory.remembered.get(dir);
    // Built anew each time, so a file that is gone is forgotten.
    const kept = new Map<string, Remembered>();
    const tasks = files().flatMap(({ id, file }) => {
      // Both taken before the read: a file replaced meanwhile then no longer matches what is kept for it.
      const readAt = Date.now();
      const now = stampOf(join(dir, file));
      const hit = known?.get(file);
      if (hit && hit.stamp === now?.stamp) {
        kept.set(file, hit);
        // The caller gets its own copy: nothing it changes reaches the next one.
        return [taskFromDoc({ data: structuredClone(hit.doc.data), body: hit.doc.body }, `tasks/${file}`, id, s)];
      }
      const keep = now && readAt - now.changed >= SETTLED_MS
        ? (doc: SplitDoc) => {
            const copy = copyToKeep(doc);
            if (copy) kept.set(file, { stamp: now.stamp, doc: copy });
          }
        : undefined;
      return readAll(dir, "tasks", [{ id, file }], s, keep);
    });
    memory.remembered.set(dir, kept);
    return tasks;
  }

  /** A task named by its id (T-0042) or its key (CSA-12) -> its id. */
  function idOf(ref: string): string {
    const r = ref.trim().toUpperCase();
    if (!KEY_RE.test(r) || ID_RE.test(r)) return r;
    const carrier = (tasks: Task[]) => tasks.find((t) => t.key === r);
    if (opts.scopedReads) return carrier(listFromDisk())?.id ?? r;
    // What list() remembers only says where to look: a write goes to the task found here, so its file is read again.
    // Without anything remembered, list() has just read every file.
    const remembers = Boolean(memory.remembered.get(dir)?.size);
    const found = carrier(list());
    if (!remembers) return found?.id ?? r;
    if (found) {
      const file = basename(found.path);
      const [onDisk] = readAll(dir, "tasks", [{ id: FILE_RE.exec(file)![1], file }], settings());
      if (onDisk?.key === r) return onDisk.id;
    }
    return carrier(listFromDisk())?.id ?? r;
  }

  function fileOf(ref: string): string | null {
    const id = idOf(ref);
    return files().find((f) => f.id === id)?.file ?? null;
  }

  function get(ref: string): Task | null {
    const id = idOf(ref);
    const file = fileOf(id);
    return file ? read(id, file) : null;
  }

  /** Take a free name in `reserveDir` (`name(n)` for n = the highest used + 1
   *  upwards), creating the file exclusively so no other writer gets it. */
  function reserve(reserveDir: string, used: Set<number>, match: RegExp, name: (n: number) => string): string {
    mkdirSync(reserveDir, { recursive: true });
    for (const f of readdirSync(reserveDir)) {
      const m = f.match(match);
      if (m) used.add(Number(m[1]));
    }
    let n = used.size ? Math.max(...used) + 1 : 1;
    for (;;) {
      const candidate = name(n);
      try {
        closeSync(openSync(join(reserveDir, candidate), "wx"));
        return candidate;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        n += 1; // taken by a concurrent writer: try the next one
      }
    }
  }

  /** Take the next free id. A task in the trash keeps its id. */
  function reserveId(): string {
    const used = new Set<number>();
    for (const f of [...files(), ...filesIn(trashDir)]) used.add(Number(f.id.slice(2)));
    return reserve(idDir, used, ID_RE, (n) => `T-${String(n).padStart(4, "0")}`);
  }

  /** Take the next free key in a project ("CSA" -> "CSA-13"). */
  function reserveKey(projectKey: string): string {
    const used = new Set<number>();
    const s = settings();
    for (const t of [...listFromDisk(), ...trashed(s)]) {
      const m = t.key?.match(KEY_RE);
      if (m && m[1] === projectKey) used.add(Number(m[2]));
    }
    const re = new RegExp(`^${projectKey}-(\\d+)$`);
    return reserve(keyDir, used, re, (n) => `${projectKey}-${n}`);
  }

  /** A project value as given (key, name or free text) -> what is stored:
   *  the key of a project in the settings, or the text as it was. */
  function projectValue(s: TaskSettings, value: string | undefined): string | undefined {
    if (!value) return undefined;
    const matches = projectMatches(s.projects, value);
    if (matches.length > 1) throw new TaskValidationError([{ field: "project", message: `Ambiguous project. Choose a key: ${matches.map(({ key }) => key).join(", ")}.` }]);
    return matches[0]?.key ?? value.trim().replace(/^@/, "");
  }

  function checkProjectManifest(s: LoadedSettings, project: string | null | undefined) {
    const error = projectManifestError(s, project)
      ?? (s.manifestIssues && project ? projectManifestError(s, findProject(s, project)?.key) : undefined);
    if (error) throw new TaskValidationError([{ field: "project", message: error }]);
  }

  function checkAgainstSettings(s: LoadedSettings, f: { status?: string | null; priority?: string | null }) {
    const issues: { field: string; message: string }[] = [];
    if (f.status && !s.statuses.some((x) => x.id === f.status)) {
      issues.push({ field: "status", message: `one of ${s.statuses.map((x) => x.id).join(", ")}` });
    }
    if (f.priority && !s.priorities.some((x) => x.id === f.priority)) {
      issues.push({ field: "priority", message: s.priorities.length ? `one of ${s.priorities.map((x) => x.id).join(", ")}` : "no priorities are set up" });
    }
    if (issues.length) throw new TaskValidationError(issues);
  }

  /** Check fields for create without writing: the schema, then the settings'
   *  statuses and priorities. Throws TaskValidationError. */
  function validate(input: unknown): void {
    const parsed = TaskFieldsSchema.safeParse(input);
    if (!parsed.success) throw new TaskValidationError(issuesOf(parsed.error));
    const s = settings();
    createProjectValue(s, parsed.data.project);
    checkAgainstSettings(s, parsed.data);
  }

  /** A task's project is chosen with the settings: without them the default is missing, or a key is lost. */
  function needSettings(s: LoadedSettings) {
    if (!settingsReadable(s)) throw new TaskValidationError([{ field: "project", message: "content/tasks/settings.yaml can't be used; repair it first." }]);
  }

  function createProjectValue(s: LoadedSettings, project: string | undefined) {
    needSettings(s);
    // A task that names no project goes to the settings' defaultProject, if any.
    checkProjectManifest(s, project ?? s.defaultProject);
    return projectValue(s, project) ?? s.defaultProject;
  }

  function create(input: unknown, body = ""): Task {
    const parsed = TaskFieldsSchema.safeParse(input);
    if (!parsed.success) throw new TaskValidationError(issuesOf(parsed.error));
    if (body.includes("\0")) throw new TaskValidationError([{ field: "body", message: ZERO_BYTES }]);
    const s = settings();
    const project = createProjectValue(s, parsed.data.project);
    checkAgainstSettings(s, parsed.data);
    const f = { ...parsed.data, status: parsed.data.status ?? defaultStatus(s), project };
    const id = reserveId();
    const registered = findProject(s, f.project);
    const key = registered ? reserveKey(registered.key) : undefined;
    const now = nowIso();
    const file = `${id}-${slugify(f.title)}.md`;
    const task: Task = decorate({
      ...f,
      labels: f.labels?.length ? f.labels : undefined,
      id,
      key,
      created: now,
      updated: now,
      done_at: categoryOf(s, f.status) === "closed" ? now : undefined,
      body,
      path: `tasks/${file}`,
      extra: {},
    }, s);
    writeFileAtomic(join(dir, file), joinFrontmatter(frontmatterOf(task), body));
    recordActivity(opts.stateDir, {
      kind: "task.created",
      ref: id,
      title: `${key ?? id} ${task.title}`,
      detail: [task.owner === "ai" ? "for an agent" : null, task.project, task.due ? `due ${task.due}` : null].filter(Boolean).join(", ") || undefined,
      href: `/tasks?task=${id}`,
    });
    return task;
  }

  /** Create a task, unless `find` names one that is there already: both under the store's write lock, so two
   *  callers can't make two. `find` sees every task as it is on disk, and may throw to create nothing. */
  function createUnless(find: (tasks: Task[]) => Task | undefined, input: unknown, body = ""): { task: Task; created: boolean } {
    return withStoreWrite(opts.stateDir, "task", () => {
      const found = find(listFromDisk());
      return found ? { task: found, created: false } : { task: create(input, body), created: true };
    });
  }

  /** Apply a patch. `ifUpdated` (the `updated` value the caller saw, or its revisionOf) turns a
   *  concurrent edit into a TaskConflictError instead of a silent overwrite.
   *  `patchInput` is a patch, or a function that makes one from the task as it is under the lock. A new value built
   *  from the old one (a paragraph added, a list extended) must be made there: a copy read earlier can be stale, or
   *  the stand-in for a file that was unreadable for a moment, and would be saved over the owner's text. */
  function update(ref: string, patchInput: unknown, ifUpdated?: string, log: "auto" | "none" = "auto"): Task {
    // An editor that saves meanwhile knows no lock: then the patch goes into the text it saved, or it is refused.
    const first: FirstRun = {};
    return withStoreWrite(opts.stateDir, "task", () => overSaves("task", () => updateLocked(ref, patchInput, ifUpdated, log, first)));
  }

  function updateLocked(ref: string, patchInput: unknown, ifUpdated: string | undefined, log: "auto" | "none", first: FirstRun): Task {
    const id = idOf(ref);
    const s = settings();
    const check = (input: unknown): TaskPatch => {
      const parsed = TaskPatchSchema.safeParse(input);
      if (!parsed.success) throw new TaskValidationError(issuesOf(parsed.error));
      if (parsed.data.project !== undefined) checkProjectManifest(s, parsed.data.project);
      checkAgainstSettings(s, parsed.data);
      return parsed.data;
    };
    const given = typeof patchInput === "function" ? undefined : check(patchInput);
    const file = fileOf(id);
    if (!file) throw new TaskNotFoundError(id);
    const seen = readToChange(id, file, s);
    // Read twice: an editor that has emptied the file since the first read has only begun to save.
    const now = readToChange(id, file, s);
    if ("refused" in seen || "refused" in now) {
      // Never written in this call: a file that can be read a moment later may still be growing. The new look only chooses the words.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOOK_AGAIN);
      const again = readToChange(id, file, s);
      if ("refused" in again) throw again.refused;
      throw new StoreBusyError("task", `${file} is being saved by another program; the task was not changed. Try again`);
    }
    const { raw, cur } = seen;
    if (ifUpdated !== undefined && (ifUpdated !== revisionAs(cur, ifUpdated) || ifUpdated === UNREADABLE)) throw new TaskConflictError(id, revisionAs(cur, ifUpdated));
    const made = (from: Task): TaskPatch => given ?? check((patchInput as (cur: Task) => TaskPatch)(from));
    const p = made(cur);
    // Notes built from a text that changed between the two looks: the newer one may be a part of what the editor saves.
    if (now.raw !== raw && p.body !== made(now.cur).body) throw new StoreBusyError("task", `${file} is being saved by another program; the task was not changed. Try again`);
    // The version that the caller saw must be the one of both looks: the next run could meet a save that has come as far as the old text.
    if (ifUpdated !== undefined && ifUpdated !== revisionAs(now.cur, ifUpdated)) throw new TaskConflictError(id, revisionAs(now.cur, ifUpdated));
    first.read ??= cur.body;
    // Notes that are the same whatever the file says would replace what the editor saved since the first run. An editor
    // leaves `updated` alone, so `ifUpdated` doesn't always tell.
    if (cur.body !== first.read && p.body !== undefined && p.body === first.wanted && p.body.trim() !== cur.body.trim()) throw new TaskConflictError(id, revisionAs(cur, ifUpdated));
    first.wanted ??= p.body;
    if (p.project === undefined) checkProjectManifest(s, cur.project);
    if (typeof p.project === "string") p.project = projectValue(s, p.project) ?? null;
    // One number for all runs: a second one would leave a gap.
    const newKey = (project: string) => (first.key?.startsWith(`${project}-`) ? first.key : (first.key = reserveKey(project)));
    const next: Task = { ...cur };
    for (const [k, v] of Object.entries(p) as [keyof TaskPatch, unknown][]) {
      if (k === "body") continue;
      (next as unknown as Record<string, unknown>)[k] = v === null ? undefined : v;
    }
    if (p.body !== undefined) next.body = p.body;
    // A worker set or cleared through the API replaces a hand-written one kept in extra.
    if (p.worker !== undefined && "worker" in next.extra) {
      next.extra = { ...next.extra };
      delete next.extra.worker;
    }
    if (next.labels && !next.labels.length) next.labels = undefined;
    if (p.status && p.status !== cur.status) {
      const closed = (st: string) => categoryOf(s, st) === "closed";
      next.done_at = closed(p.status) ? nowIso() : undefined;
      if (categoryOf(s, p.status) !== "waiting" && p.waiting_on === undefined) next.waiting_on = undefined;
    }
    // A move to another project takes a key there; out of the settings' projects, no key.
    if (p.project !== undefined && next.project !== cur.project) {
      needSettings(s);
      const registered = findProject(s, next.project);
      // A task that only changes from a project's name to its key keeps the number it has there.
      next.key = !registered ? undefined : cur.key?.startsWith(`${registered.key}-`) ? cur.key : newKey(registered.key);
    } else if (!next.key && settingsReadable(s) && findProject(s, next.project)) {
      // A free-text project that a settings project now matches (added after
      // the task): store its key, and give the task a key there.
      const registered = findProject(s, next.project)!;
      next.project = registered.key;
      next.key = newKey(registered.key);
    }
    // The legacy revision must advance even within a clock tick or after a
    // backwards clock adjustment, otherwise a stale notes patch can pass.
    next.updated = new Date(Math.max(Date.now(), (Date.parse(cur.updated) || 0) + 1)).toISOString();
    decorate(next, s);
    replaceFile(join(dir, file), raw, rewriteFrontmatter(raw, frontmatterOf(cur), frontmatterOf(next), next.body));
    if (log === "auto") {
      const href = `/tasks?task=${id}`;
      const title = `${next.key ?? id} ${next.title}`;
      if (next.status !== cur.status) {
        // Kept in the line, so a later change of the settings can't rewrite it. None where the settings don't say.
        const category = (status: string) => (s.error && s.error !== s.identityError ? undefined : s.statuses.find((x) => x.id === status)?.category);
        recordActivity(opts.stateDir, { kind: "task.status", ref: id, title, detail: `${cur.status} -> ${next.status}`, href, categories: { from: category(cur.status), to: category(next.status) } });
      } else {
        const changed = Object.keys(p).filter((k) => JSON.stringify((cur as unknown as Record<string, unknown>)[k]) !== JSON.stringify((next as unknown as Record<string, unknown>)[k]));
        if (changed.length) {
          const due = changed.includes("due") ? dueMove({ from: cur.due ?? null, to: next.due ?? null }) : undefined;
          recordActivity(opts.stateDir, { kind: "task.edited", ref: id, title, detail: changed.map((k) => (k === "body" ? "notes" : k)).join(", "), href, ...(due ? { due } : {}) });
        }
      }
    }
    return next;
  }

  /** Add a session id to a task (no duplicates). With a harness ("claude-code",
   *  "codex", ...) the session also becomes the task's `worker`. */
  function linkSession(ref: string, sessionId: string, link: { harness?: string } = {}): Task {
    const id = idOf(ref);
    const cur = get(id);
    if (!cur) throw new TaskNotFoundError(id);
    const known = cur.sessions?.includes(sessionId) ?? false;
    const worker: TaskWorker | undefined = link.harness ? { session: sessionId, harness: link.harness } : undefined;
    const sameWorker = !worker || (cur.worker?.session === worker.session && cur.worker?.harness === worker.harness);
    if (known && sameWorker) return cur;
    const next = update(id, (t: Task) => ({
      ...(t.sessions?.includes(sessionId) ? {} : { sessions: [...(t.sessions ?? []), sessionId] }),
      ...(worker ? { worker } : {}),
    }), undefined, "none");
    const detail = `session ${sessionId.slice(0, 8)} ${known ? "is the worker" : "linked"}${worker ? ` (${worker.harness})` : ""}`;
    recordActivity(opts.stateDir, { kind: "task.session", ref: id, title: `${next.key ?? id} ${next.title}`, detail, href: `/tasks?task=${id}` });
    return next;
  }

  /** The comments of a task in a tasks folder. What is no id of the store, or would lead out of the folder, is no task. */
  function commentsOf(base: string, id: string): string {
    const root = resolve(base), path = resolve(root, "comments", `${id}.jsonl`);
    if (!ID_RE.test(id) || !path.startsWith(root + sep)) throw new TaskNotFoundError(id);
    return path;
  }

  /** Whether a tasks folder has comments of a task. A folder that refuses to be opened is a fault: `existsSync` takes it for one without them. */
  function hasComments(base: string, id: string): boolean {
    try {
      return readdirSync(join(base, "comments")).includes(basename(commentsOf(base, id)));
    } catch (e) {
      if (isMissing(e)) return false;
      throw e;
    }
  }

  /** Moves a task and its comments, both or neither: when the comments are refused, the task goes back, so the same can be tried again.
   *  Comments that a move left behind in `to` (versions before this one could) are put in front of these, never written over. */
  function moveTask(id: string, file: string, from: string, to: string): void {
    const [comments, there] = [commentsOf(from, id), commentsOf(to, id)];
    mkdirSync(join(to, "comments"), { recursive: true });
    renameSync(join(from, file), join(to, file));
    try {
      if (!hasComments(from, id)) return;
      if (hasComments(to, id)) {
        // latin1 gives every byte back as it was, also those of a file that isn't UTF-8.
        const both = [there, comments].map((f) => readFileSync(f, "latin1"));
        const lines = both.flatMap((text) => text.split("\n").filter(Boolean));
        // UTF-16 has a zero byte beside each line end: taken apart and put together it would be broken.
        const [older, newer] = both as [string, string];
        // One byte more between two UTF-16 parts would shift the second. Everywhere else a last line without an end gets one.
        const wide = (two: string) => two.includes("\0") || two === "\xff\xfe" || two === "\xfe\xff";
        const gap = older.endsWith("\n") || (wide(older.slice(-2)) && wide(newer.slice(0, 2))) ? "" : "\n";
        // A try that was refused after this write has put the older ones in front already.
        const whole = newer.startsWith(older) ? newer : `${older}${gap}${newer}`;
        writeFileAtomic(comments, whole.includes("\0") ? whole : `${[...new Set(lines)].join("\n")}\n`, "latin1");
        rmSync(there);
      }
      renameSync(comments, there);
    } catch (e) {
      renameSync(join(to, file), join(from, file));
      throw e;
    }
  }

  /** Move a task (and its comments) to content/.trash/tasks/. Its id and key
   *  stay taken; restore() brings it back. */
  function trash(ref: string): Task {
    return withStoreWrite(opts.stateDir, "task", () => trashLocked(ref));
  }

  function trashLocked(ref: string): Task {
    const id = idOf(ref);
    const file = fileOf(id);
    if (!file) throw new TaskNotFoundError(id);
    const cur = read(id, file);
    moveTask(id, file, dir, trashDir);
    recordActivity(opts.stateDir, { kind: "task.deleted", ref: id, title: `${cur.key ?? id} ${cur.title}`, detail: "moved to the trash", href: `/tasks/settings#trash` });
    return cur;
  }

  /** Tasks in the trash, most recently updated first. */
  function trashed(s: TaskSettings = settings()): Task[] {
    return readAll(trashDir, ".trash/tasks", filesIn(trashDir), s)
      .sort((a, b) => b.updated.localeCompare(a.updated));
  }

  function restore(id: string): Task {
    return withStoreWrite(opts.stateDir, "task", () => restoreLocked(id));
  }

  function restoreLocked(id: string): Task {
    const file = filesIn(trashDir).find((f) => f.id === id)?.file;
    if (!file) throw new TaskNotFoundError(id);
    if (fileOf(id)) throw new Error(`a task ${id} already exists; remove or rename it first`);
    moveTask(id, file, trashDir, dir);
    const t = read(id, file);
    recordActivity(opts.stateDir, { kind: "task.restored", ref: id, title: `${t.key ?? id} ${t.title}`, detail: "restored from the trash", href: `/tasks?task=${id}` });
    return t;
  }

  /** Save the settings, then move the tasks that used a status, priority or
   *  project the new settings drop: to `remap[kind][old]`, else to the default
   *  status, no priority, or no project. A value that was in no list before
   *  moves only when `remap` names it. A task that can't be moved stops no
   *  other one. `notMoved` names every task that still holds a removed value and
   *  where it was to go; a save with the same remap finishes it. `dropComments`:
   *  see saveTaskSettings. Returns the
   *  saved settings, how many tasks moved, and each kind of move with its count. `unlisted`: why the tasks could not be listed afterwards, so
   *  that `notMoved` is not known. */
  function saveSettings(input: unknown, ifMtime?: number, remap: SettingsRemap = {}, ifIdentity?: string, dropComments = false): { settings: LoadedSettings; moved: number; movedBy: TaskMove[]; notMoved: TaskNotMoved[]; unlisted?: string } {
    // The old settings say which projects were real ones (a free-text project
    // is left alone).
    const old = settings();
    // What moves is told by comparing with them: a read that failed here would leave a removed project's tasks behind.
    if (!settingsReadable(old)) throw unusableSettings(old.error!);
    // A tasks folder that can't be listed stops the save before anything is written.
    files();
    const saved = saveTaskSettings(opts.contentDir, input, ifMtime, ifIdentity, dropComments);
    // Built-in lists stand in for a file that can't be read back: moving by them would move tasks that need no move.
    if (!settingsReadable(saved)) throw new Error("The settings are saved in content/tasks/settings.yaml, but it can't be read back, so no task was moved. Save the same again to finish.");
    const plan = (t: Task) => planTask(t, old, saved, remap);
    /** The settings are written by now, so a listing that fails is no failed save: it is told beside what was saved. */
    let refused: string | undefined;
    const listing = <T>(read: () => T): T | null => {
      try {
        return read();
      } catch (e) {
        refused = plainReason(e);
        return null;
      }
    };
    /** A write goes to the file that has the task's id in its name, so only that file's task may be written. */
    const owners = () => new Map(files().reverse().map((f) => [f.id, f.file]));
    // Listed after the save: from here on no writer can give a task a removed status.
    const tasks = listing(listFromDisk);
    let ids = tasks && listing(owners);
    const early = refused;
    const ownFile = (t: Task) => ids?.get(t.id) === basename(t.path);
    const failed = new Map<string, string>();
    const movedBy = new Map<string, TaskMove>();
    let moved = 0;
    let planned = 0;
    const nothing = new Error("nothing to move");
    for (const t of ids ? tasks! : []) {
      if (t.broken || !plan(t).moves.length) continue;
      planned += 1;
      if (!ownFile(t)) continue;
      try {
        let done: PlannedMove[] = [];
        // Planned again from the task as it is under the lock: another writer may have changed it.
        update(t.id, (cur: Task) => {
          done = plan(cur).moves;
          if (!done.length) throw nothing;
          return patchOf(done);
        }, undefined, "none");
        moved += 1;
        for (const { kind, from, to } of done) {
          const id = JSON.stringify([kind, from, to]);
          movedBy.set(id, { kind, from, to, count: (movedBy.get(id)?.count ?? 0) + 1 });
        }
      } catch (e) {
        if (e !== nothing) failed.set(t.path, plainReason(e));
      }
    }
    // What is left is found by looking: locked, changed or made meanwhile, or in a file with another id.
    const touches = planned > 0 || removesAnything(old, saved, remap);
    const left = listing(listFromDisk);
    ids = left && listing(owners);
    const notMoved: TaskNotMoved[] = (ids ? left! : []).flatMap((t) => {
      const id = FILE_RE.exec(basename(t.path))![1];
      if (t.broken) return touches ? [{ id, reason: `content/${t.path} can't be read: ${plainReason(t.broken)}`, moves: [] }] : [];
      const moves = plan(t).moves.map(({ kind, stored, to }) => ({ kind, from: stored, to }));
      if (!moves.length) return [];
      const reason = !ownFile(t) ? `content/${t.path} is not the file of the id it names; correct it by hand` : failed.get(t.path) ?? (early ? `the tasks could not be listed: ${early}` : "it was changed or made during the save");
      return [{ id, reason, moves }];
    });
    recordActivity(opts.stateDir, { kind: "tasks.settings", ref: "settings", title: "Task settings saved", detail: moved ? `${moved} task${moved === 1 ? "" : "s"} moved` : undefined, href: "/tasks/settings" });
    return { settings: saved, moved, movedBy: [...movedBy.values()], notMoved, ...(touches && !ids ? { unlisted: refused } : {}) };
  }

  /** Add one project to the settings (the project picker's "Add project"). `dropComments` and `ifMtime`: see saveTaskSettings. */
  function addProject(input: unknown, dropComments = false, ifMtime?: number, check?: () => void): TaskProject {
    // Agents in several processes add too. The file's date alone doesn't keep two saves of one moment apart, and two
    // that add at once would both pass a `check` of the caller's that ran before the lock.
    return withStoreWrite(opts.stateDir, "task", () => {
      check?.();
      return addProjectLocked(input, dropComments, ifMtime);
    });
  }

  function addProjectLocked(input: unknown, dropComments: boolean, ifMtime?: number): TaskProject {
    const cur = loadTaskSettings(opts.contentDir);
    const error = cur.identityError ?? cur.error;
    if (error) throw new TaskSettingsInvalidError([{ field: settingsReadable(cur) ? "settings.yaml" : "content/tasks/settings.yaml", message: error }]);
    const key = (input as { key?: unknown } | null)?.key;
    if (cur.projects.some((project) => project.key === key)) throw new TaskSettingsInvalidError([{ field: "projects", message: "That project key already exists." }]);
    const { mtime, error: _e, identityError: _i, identityRevision, ...s } = cur;
    const saved = saveTaskSettings(opts.contentDir, { ...s, projects: [...s.projects, input] }, ifMtime ?? mtime, identityRevision, dropComments);
    return saved.projects.find((project) => project.key === key)!;
  }

  return { dir, settings, idOf, list, listFromDisk, get, validate, create, createUnless, update, linkSession, trash, trashed, restore, saveSettings, addProject };
}

export type TaskStore = ReturnType<typeof openTaskStore>;

// Derived facts (overdue, ready for an agent, sort order) live in derive.ts,
// which the browser can import too.
export { isOpen, isOverdue, isDueToday, isScheduledNow, isReadyForAgent, compareTasks, categoryOfTask, slugsNamedBy } from "./derive.ts";
