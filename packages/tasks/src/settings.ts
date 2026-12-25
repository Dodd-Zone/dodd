// Task settings: the projects tasks are filed under (each with a short key, so
// a task reads CSA-12 like a Jira ticket), the statuses and the priorities.
// One file, content/tasks/settings.yaml, edited on the dashboard's task
// settings page. A workspace without the file gets the built-in statuses and
// priorities and no projects, which is how tasks worked before the file.
//
// Every status has a category, and everything that reasons about a task
// (open or finished, Today's buckets, the board, the brief) uses the category,
// never the status name, so a status added here behaves like its category.

import { createHash } from "node:crypto";
import { lstatSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Lexer, parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { invalidManifestMessage, normalizeProjectName, PROJECT_KEY, projectMatches, readProjectDocuments, type InvalidProjectManifest, type ManifestRecord } from "@dodd/core-lib/project-identity";
export { PROJECT_KEY };
import { CATEGORIES, type TaskCategory } from "./derive.ts";
import type { ProjectKeyOf } from "./selectors.ts";
import { editSettingsText, saysSame } from "./settings-text.ts";

export { CATEGORIES };
export type { TaskCategory };

export const STATUS_ID = /^[a-z][a-z0-9_-]{0,23}$/;
export const PRIORITY_ID = /^[a-z0-9][a-z0-9_-]{0,15}$/;
export const TONES = ["danger", "warn", "accent", "none"] as const;

const StatusSchema = z
  .object({
    id: z.string().regex(STATUS_ID, "lowercase letters, digits, - or _, starting with a letter"),
    label: z.string().trim().min(1).max(40),
    category: z.enum(CATEGORIES),
    /** A column on the board. Default true; the built-in "dropped" is false. */
    board: z.boolean().optional(),
  })
  .strict();

const PrioritySchema = z
  .object({
    id: z.string().regex(PRIORITY_ID, "lowercase letters, digits, - or _"),
    label: z.string().trim().min(1).max(40),
    tone: z.enum(TONES).optional(),
  })
  .strict();

export const TaskProjectSchema = z
  .object({
    key: z.string().regex(PROJECT_KEY, "2 to 10 capital letters or digits, starting with a letter (e.g. CSA)"),
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(500).optional(),
    /** A content folder the project is about, workspace content-relative
     *  (projects/work/support-bot, missions/<slug>). */
    link: z.string().trim().max(200).optional(),
    /** The project's primary working directory on this machine (a path). */
    dir: z.string().trim().min(1).max(500).optional(),
    /** Other directories the project uses: a second checkout, docs, data. */
    dirs: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
    /** A CSS color for the project's chip and lane. */
    color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, "a hex color like #22d3ee").optional(),
    aliases: z.array(z.string()).optional(),
  })
  .strict();

export const TaskSettingsSchema = z
  .object({
    projects: z.array(TaskProjectSchema).max(200).default([]),
    /** The project a new task is filed under when it names none (a key from
     *  `projects`; e.g. BACKLOG). Without it such a task has no project. */
    defaultProject: z.string().regex(PROJECT_KEY, "a project key").optional(),
    statuses: z.array(StatusSchema).min(2).max(20),
    priorities: z.array(PrioritySchema).max(10),
  })
  .strict()
  .superRefine((s, ctx) => {
    const dup = (list: string[], field: string, what: string) => {
      const seen = new Set<string>();
      list.forEach((v, i) => {
        const k = v.toLowerCase();
        if (seen.has(k)) ctx.addIssue({ code: "custom", path: [field, i], message: `${what} ${v} is used twice` });
        seen.add(k);
      });
    };
    dup(s.statuses.map((x) => x.id), "statuses", "status");
    dup(s.priorities.map((x) => x.id), "priorities", "priority");
    dup(s.projects.map((x) => x.key), "projects", "key");
    dup(s.projects.map((x) => x.name), "projects", "name");
    if (s.defaultProject && !s.projects.some((x) => x.key === s.defaultProject)) ctx.addIssue({ code: "custom", path: ["defaultProject"], message: `${s.defaultProject} is not one of the projects` });
    if (!s.statuses.some((x) => x.category === "open")) ctx.addIssue({ code: "custom", path: ["statuses"], message: "keep at least one status in the open category (new tasks start there)" });
    if (!s.statuses.some((x) => x.category === "closed")) ctx.addIssue({ code: "custom", path: ["statuses"], message: "keep at least one status in the closed category (finished tasks go there)" });
  });

export type TaskSettings = z.infer<typeof TaskSettingsSchema>;
export type TaskStatusDef = TaskSettings["statuses"][number];
export type TaskPriorityDef = TaskSettings["priorities"][number];
export type TaskProject = TaskSettings["projects"][number];

export const DEFAULT_SETTINGS: TaskSettings = {
  projects: [],
  statuses: [
    { id: "todo", label: "To do", category: "open" },
    { id: "doing", label: "Doing", category: "active" },
    // Blocked before Waiting: the board reads left to right as what needs you first (frame 0152).
    { id: "blocked", label: "Blocked", category: "blocked" },
    { id: "waiting", label: "Waiting", category: "waiting" },
    { id: "done", label: "Done", category: "closed" },
    { id: "dropped", label: "Dropped", category: "closed", board: false },
  ],
  priorities: [
    { id: "p1", label: "p1 (urgent)", tone: "danger" },
    { id: "p2", label: "p2" },
    { id: "p3", label: "p3" },
  ],
};

export class TaskSettingsInvalidError extends Error {
  constructor(public readonly issues: { field: string; message: string }[]) {
    super(`invalid task settings: ${issues.map((i) => `${i.field}: ${i.message}`).join("; ")}`);
  }
}

export class TaskSettingsConflictError extends Error {
  constructor(what = "task settings changed since they were read") {
    super(what);
  }
}

/** The file has a form that this save can't change in place, and written new it would lose a person's comments. Nothing is written until
 *  the caller says `dropComments`. `mtime`: of the file that was looked at, for that second save. */
export class TaskSettingsCommentsError extends Error {
  constructor(public readonly mtime: number) {
    super("Nothing was saved: this change can't be made inside content/tasks/settings.yaml, and writing the file new loses the comments in it.");
  }
}

/** Identity of the registered projects a form was built from. A manifest that is
 *  added, retired or edited changes it without touching settings.yaml, so a form
 *  loaded earlier cannot restore a project that has since been retired. */
export function identityRevision(manifests: readonly ManifestRecord[]): string {
  const lines = manifests.map(({ manifest, revision }) => `${manifest.key}:${revision}`).sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 32);
}

export function settingsPath(contentDir: string): string {
  return join(contentDir, "tasks", "settings.yaml");
}

export interface LoadedSettings extends TaskSettings {
  /** mtime of the file when read (0 when it does not exist), for ifMtime. */
  mtime: number;
  /** Why the file was ignored, when it could not be used. */
  error?: string;
  identityError?: string;
  manifestIssues?: { invalid: InvalidProjectManifest[]; stableKeys: string[]; canonicalKeys: string[] };
  /** Token for `ifIdentity` on save; see identityRevision. */
  identityRevision: string;
  /** Projects a project.yaml registers, by key: its folder (content/...). Their
   *  name, description, folder link and color come from that manifest and are
   *  edited there (the project's Settings tab), so the task settings show them
   *  read-only; a save that changes them is refused. */
  registered?: Record<string, string>;
}

/** Read the settings. A missing file is the defaults; a broken one is the
 *  defaults plus `error`, so a typo in hand-edited YAML never hides the tasks. */
export function loadTaskSettings(contentDir: string, manifests?: readonly ManifestRecord[]): LoadedSettings {
  const invalid: InvalidProjectManifest[] = [];
  try { manifests ??= readProjectDocuments(dirname(resolve(contentDir)), (issue) => invalid.push(issue)).canonical; }
  catch (error) {
    const legacy = loadTaskSettings(contentDir, []);
    const identityError = (error as Error).message;
    // The file's own fault stays visible beside the project files': `error` then differs from `identityError`.
    return { ...legacy, error: legacy.error ?? identityError, identityError, identityRevision: "unavailable" };
  }
  const settings = readLegacySettings(contentDir, manifests, invalid);
  const keys = new Set(manifests.map(({ manifest }) => manifest.key));
  // A legacy row that a manifest claims as an alias (its former key or name) is the
  // same project: its names stay as aliases and the row no longer answers on its own,
  // so a new task filed under the old label takes the registered key.
  const claim = (row: TaskProject) => claimedBy(manifests, row);
  const absorbed = new Map<string, TaskProject[]>();
  const remaining = settings.projects.filter((row) => {
    if (keys.has(row.key)) return true;
    const owner = claim(row);
    if (!owner) return true;
    absorbed.set(owner.manifest.key, [...(absorbed.get(owner.manifest.key) ?? []), row]);
    return false;
  });
  const portable = manifests.map(({ manifest, directory }): TaskProject => {
    const old = settings.projects.find((project) => project.key === manifest.key);
    const oldName = old && normalizeProjectName(old.name) !== normalizeProjectName(manifest.name) ? [old.name] : [];
    const folded = (absorbed.get(manifest.key) ?? []).flatMap((row) => [row.key, row.name, ...(row.aliases ?? [])]);
    return {
      key: manifest.key, name: manifest.name,
      description: manifest.purpose?.slice(0, 500), link: directory.slice("content/".length),
      color: manifest.branding?.accent, aliases: [...new Set([...(manifest.aliases ?? []), ...oldName, ...(old?.aliases ?? []), ...folded])],
    };
  });
  const portableKeys = new Set(portable.map(({ key }) => key));
  const projects = [...remaining.filter(({ key }) => !portableKeys.has(key)), ...portable];
  const registered = Object.fromEntries(manifests.map(({ manifest, directory }) => [manifest.key, directory]));
  if (!invalid.length) return { ...settings, projects, registered };

  // A broken manifest can still claim a legacy row through its key or an
  // alias. Include the row's other labels so they cannot bypass the guard.
  const claimed = new Set<string>();
  for (const issue of invalid) {
    const claimedRows = settings.projects.filter((row) => {
      if (keys.has(row.key)) return false;
      const normalized = [row.key, row.name].map(normalizeProjectName);
      return issue.keys.some((key) => normalizeProjectName(key) === normalized[0])
        || issue.aliases.some((alias) => normalized.includes(normalizeProjectName(alias)))
        || row.link === issue.file.slice("content/".length, -"/project.yaml".length);
    });
    for (const row of claimedRows) {
      claimed.add(row.key);
      issue.aliases.push(row.key, row.name, ...(row.aliases ?? []));
    }
  }
  const identityError = invalid.map(({ file, line }) => invalidManifestMessage(file, line)).join(" ");
  return {
    ...settings, projects, registered, identityError, identityRevision: "unavailable",
    manifestIssues: { invalid, canonicalKeys: [...keys], stableKeys: projects.filter(({ key }) => !claimed.has(key)).map(({ key }) => key) },
  };
}

/** A broken manifest's key still participates in conflict detection. A healthy
 *  canonical key takes precedence over aliases, as in projectMatches. */
export function projectManifestError(settings: LoadedSettings, value: string | null | undefined): string | undefined {
  if (!settings.manifestIssues) return settings.identityError;
  if (!value) return undefined;
  const { invalid, canonicalKeys, stableKeys } = settings.manifestIssues;
  const query = normalizeProjectName(value);
  const exact = invalid.find(({ keys }) => keys.some((key) => normalizeProjectName(key) === query));
  if (exact) return invalidManifestMessage(exact.file, exact.line);
  if (canonicalKeys.some((key) => normalizeProjectName(key) === query)) return undefined;
  const unknown = invalid.find(({ identityIncomplete }) => identityIncomplete);
  if (!unknown && stableKeys.some((key) => normalizeProjectName(key) === query)) return undefined;
  const possible = invalid.find(({ names, aliases }) =>
    [...names, ...aliases].some((label) => normalizeProjectName(label) === query)) ?? unknown;
  return possible && invalidManifestMessage(possible.file, possible.line);
}

/** A task's stored project label -> the project it counts under, or null for a task with no project.
 *  Used by every count and filter (selectors.ts projectCounts, the Tasks filter, MCP task_list), so a label
 *  a registered project absorbed as an alias (OLDAPP under APP) counts and lists under that project's
 *  key. The same rule as findProject: exactly one match by key, else by name or alias. A label whose
 *  project identity is broken (projectManifestError, for the label or the key it would resolve to), an
 *  ambiguous one, or one no project claims stays as it is stored. */
export function projectResolver(settings: TaskSettings & Partial<Pick<LoadedSettings, "manifestIssues" | "identityError">>): ProjectKeyOf {
  const memo = new Map<string, string>();
  return (stored) => {
    const v = stored?.trim();
    if (!v) return null;
    const hit = memo.get(v);
    if (hit !== undefined) return hit;
    const loaded = settings as LoadedSettings;
    const matches = projectMatches(settings.projects, v);
    const key = matches.length === 1 ? matches[0].key : undefined;
    const out = key && !projectManifestError(loaded, v) && !projectManifestError(loaded, key) ? key : v;
    memo.set(v, out);
    return out;
  };
}

/** The registered project whose aliases name this legacy row (its former key or name). */
function claimedBy(manifests: readonly ManifestRecord[], row: TaskProject): ManifestRecord | undefined {
  return manifests.find(({ manifest }) => manifest.key !== row.key
    && (manifest.aliases ?? []).some((alias) => [row.key, row.name].some((name) => normalizeProjectName(alias) === normalizeProjectName(name))));
}

/** The settings file's text with its byte order mark, or null when there is none: a normal new start. Throws for everything else that is not
 *  a file to read settings from. It says what is good, not what is damaged, because the YAML reader takes much that
 *  is neither for "no projects". */
function settingsText(contentDir: string): string | null {
  const file = settingsPath(contentDir);
  const there = (entry: string) => {
    try {
      lstatSync(entry);
      return true;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") return false;
      throw e;
    }
  };
  if (!there(file)) {
    // Windows says "not there" also below a file, so the nearest thing above must be a folder.
    const above = [dirname(file), contentDir].find(there);
    if (above && !statSync(above).isDirectory()) throw new Error("a file stands where its folder belongs");
    return null;
  }
  if (!statSync(file).isFile()) throw new Error("it is not a file");
  const bytes = readFileSync(file);
  if (!bytes.length) throw new Error("it is empty");
  if (bytes.includes(0)) throw new Error("it holds zero bytes");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error("it is not UTF-8 text");
  }
  // The YAML reader does not end a line at a lone CR: after a comment it would see nothing of the rest.
  if (/\r(?!\n)/.test(text)) throw new Error("it has a line that ends in a lone carriage return");
  return text;
}

const readLegacySettings = (contentDir: string, manifests: readonly ManifestRecord[], invalid?: readonly InvalidProjectManifest[]): LoadedSettings =>
  readSettingsFile(contentDir, manifests, invalid).settings;

/** The settings with the text they were read from, null when there is no file. */
function readSettingsFile(contentDir: string, manifests: readonly ManifestRecord[], invalid?: readonly InvalidProjectManifest[]): { settings: LoadedSettings; text: string | null } {
  const file = settingsPath(contentDir);
  const identityToken = identityRevision(manifests);
  let mtime = 0;
  const unusable = (error: string) => ({ settings: { ...DEFAULT_SETTINGS, mtime, identityRevision: identityToken, error }, text: null });
  let text: string | null;
  try {
    // The date is taken before the text: a change between the two then makes the next save a conflict.
    let before = 0;
    try { before = statSync(file).mtimeMs; } catch { /* no file, or settingsText says why it can't be read */ }
    text = settingsText(contentDir);
    if (text !== null) mtime = before;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return unusable(code ? `settings.yaml can't be read (${code})` : `settings.yaml can't be used: ${(e as Error).message}`);
  }
  // Only a file that isn't there is the defaults without a word: every other one that can't be read is named.
  if (text === null) return { settings: { ...DEFAULT_SETTINGS, mtime: 0, identityRevision: identityToken }, text };
  const said = settingsIn(text, manifests, invalid);
  return "error" in said ? unusable(said.error) : { settings: { ...said.settings, mtime, identityRevision: identityToken }, text };
}

/** What a settings file with this text says; `raw` also has the keys that this version doesn't know. */
function settingsIn(text: string, manifests: readonly ManifestRecord[], invalid: readonly InvalidProjectManifest[] = []): { settings: TaskSettings; raw: Record<string, unknown> } | { error: string } {
  const unusable = (error: string) => ({ error });
  let raw: unknown;
  try {
    raw = text.split("\n").every((line) => /^\s*(#|$)/.test(line)) ? {} : parseYaml(text);
  } catch (e) {
    return unusable(`settings.yaml is not valid YAML: ${(e as Error).message}`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return unusable("settings.yaml can't be used: it holds no settings");
  const r = raw as Record<string, unknown>;
  // A file may set only some sections; the rest stay the defaults. A hand-edited
  // defaultProject that names no project is dropped rather than failing the file.
  const projects = r.projects ?? [];
  const keys = Array.isArray(projects) ? projects.map((p) => (p as { key?: unknown } | null)?.key) : [];
  const parsed = TaskSettingsSchema.safeParse({
    projects,
    defaultProject: keys.includes(r.defaultProject) ? r.defaultProject : undefined,
    // `statuses:` with nothing under it is a list that was lost, not one that was never given.
    statuses: r.statuses === undefined ? DEFAULT_SETTINGS.statuses : r.statuses,
    priorities: r.priorities ?? DEFAULT_SETTINGS.priorities,
  });
  if (!parsed.success) return unusable(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const requestedDefault = r.defaultProject;
  const defaultProject = manifests.find(({ manifest }) => manifest.key === requestedDefault)?.manifest.key ?? parsed.data.defaultProject
    ?? (typeof requestedDefault === "string" && PROJECT_KEY.test(requestedDefault)
      && invalid.some(({ keys, identityIncomplete }) => identityIncomplete || keys.includes(requestedDefault)) ? requestedDefault : undefined);
  return { settings: { ...parsed.data, ...(defaultProject ? { defaultProject } : {}) }, raw: r };
}

/** A save over a file that can't be used would replace it with less than it holds. */
export function unusableSettings(error: string): TaskSettingsInvalidError {
  return new TaskSettingsInvalidError([{ field: "content/tasks/settings.yaml", message: `${error.split("\n")[0]}. Nothing was saved; repair the file first.` }]);
}

const HEAD = "# Task settings, edited on the dashboard (Tasks, Settings). See the core's docs/tasks-and-mcp.md.";
const FIELDS = [TaskSettingsSchema, TaskProjectSchema, StatusSchema, PrioritySchema].flatMap((schema) => Object.keys(schema.shape));

/** Whether a person's comment stands in the text: Dodd's own first line is none. */
function hasComments(text: string): boolean {
  let scalar = false;
  for (const token of new Lexer().lex(text)) {
    if (!scalar && token.startsWith("#") && token.trimEnd() !== HEAD) return true;
    scalar = token === "\u001F"; // what follows is the text of a value
  }
  return false;
}

/** The text of a file that says `doc`: `text` with the differences changed in place, and where that is not possible (an anchor whose
 *  value goes while another one refers to it, a mapping between braces) all of it new, without its comments (`loses`: it had some). Either is read back first. */
function settingsFileText(text: string | null, doc: TaskSettings, manifests: readonly ManifestRecord[]): { text: string; loses: boolean } {
  const now = text === null ? undefined : settingsIn(text, manifests);
  if (now && "error" in now) throw unusableSettings(now.error);
  const others = Object.fromEntries(Object.entries(now?.raw ?? {}).filter(([key]) => !Object.hasOwn(TaskSettingsSchema.shape, key)));
  const saysIt = (written: string) => {
    const back = settingsIn(written, manifests);
    if ("error" in back) return false;
    const { projects, defaultProject, statuses, priorities, ...rest } = back.raw;
    return saysSame(back.settings, doc) && isDeepStrictEqual(rest, others);
  };
  const eol = text?.includes("\r\n") ? "\r\n" : "\n";
  if (now) {
    const mark = text!.startsWith("\uFEFF") ? "\uFEFF" : "";
    // A default that names no project is ignored and stays as it is, unless this save makes a project with that key.
    const { defaultProject } = now.raw;
    const stored = { ...now.settings, defaultProject: now.settings.defaultProject ?? (doc.projects.some(({ key }) => key === defaultProject) ? defaultProject : undefined) };
    try {
      const body = editSettingsText(text!.slice(mark.length), stored, doc, FIELDS);
      let heads = 0;
      const lines = body.split("\n").filter((line) => line.trimEnd() !== HEAD || !heads++);
      const edited = mark + (heads ? "" : HEAD + eol) + lines.join("\n");
      if (saysIt(edited)) return { text: edited, loses: false };
    } catch { /* a form that can't be changed in place */ }
    // Tasks can move without a change of the settings.
    if (saysIt(text!)) return { text: text!, loses: false };
  }
  const whole = `${HEAD}\n${stringifyYaml({ ...doc, ...others })}`.replaceAll("\n", eol);
  if (!saysIt(whole)) throw new Error("The task settings can't be written so that they read back the same. Nothing was saved.");
  return { text: whole, loses: text !== null && hasComments(text) };
}

/** Validate and write the settings. `ifMtime` and `ifIdentity` (both from
 *  loadTaskSettings) turn a concurrent edit, or a registered project added,
 *  retired or edited since the form was read, into TaskSettingsConflictError.
 *  Comments go only with `dropComments`; without it such a save is a TaskSettingsCommentsError. */
export function saveTaskSettings(contentDir: string, input: unknown, ifMtime?: number, ifIdentity?: string, dropComments = false): LoadedSettings {
  const manifests = readProjectDocuments(dirname(resolve(contentDir))).canonical;
  if (ifIdentity !== undefined && ifIdentity !== identityRevision(manifests)) {
    throw new TaskSettingsConflictError("registered projects changed since the settings were read; reload before saving");
  }
  const current = loadTaskSettings(contentDir, manifests);
  if (current.error) throw unusableSettings(current.error);
  // Read again: what is changed is this text, and this read can fail where the one above did not.
  const file = readSettingsFile(contentDir, []);
  if (file.settings.error) throw unusableSettings(file.settings.error);
  const canonical = current.projects.filter((project) => manifests.some(({ manifest }) => manifest.key === project.key));
  // Loader metadata that rides along when loaded settings are sent back is not part of the file.
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const { identityRevision: _revision, identityError: _identity, manifestIssues: _manifests, registered: _registered, ...rest } = input as Record<string, unknown>;
    input = rest;
  }
  const draft = input && typeof input === "object" ? input as Record<string, unknown> : undefined;
  const defaultIsCanonical = canonical.some(({ key }) => key === draft?.defaultProject);
  let proposed = input;
  if (draft && Array.isArray(draft.projects) && canonical.length) {
    const changed = draft.projects.some((row) => {
      const project = canonical.find(({ key }) => key === row?.key);
      if (!project) return false;
      const candidate = TaskProjectSchema.safeParse(row);
      return !candidate.success || (Object.keys(candidate.data) as (keyof TaskProject)[])
        .some((field) => JSON.stringify(candidate.data[field] || undefined) !== JSON.stringify(project[field] || undefined));
    });
    if (changed) throw new TaskSettingsInvalidError([{ field: "projects", message: "Edit canonical project metadata in its project manifest." }]);
    const stored = file.settings.projects;
    const projects: unknown[] = draft.projects.filter((row) => !canonical.some(({ key }) => key === row?.key));
    // The rows of registered projects, and those that a manifest absorbed as aliases, are not on the form: they keep their place.
    stored.forEach((row, i) => {
      if (!canonical.some(({ key }) => key === row.key) && !claimedBy(manifests, row)) return;
      const places = stored.slice(0, i).map(({ key }) => projects.findIndex((p) => (p as TaskProject | null)?.key === key));
      projects.splice((places.filter((at) => at >= 0).at(-1) ?? -1) + 1, 0, row);
    });
    proposed = { ...draft, projects,
      defaultProject: defaultIsCanonical ? undefined : draft.defaultProject };
  }
  const parsed = TaskSettingsSchema.safeParse(proposed);
  if (!parsed.success) {
    throw new TaskSettingsInvalidError(parsed.error.issues.map((i) => ({ field: i.path.join(".") || "(settings)", message: i.message })));
  }
  const clean = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && !v.length))) as T;
  const defaultProject = defaultIsCanonical ? draft?.defaultProject as string : parsed.data.defaultProject;
  const { text, loses } = settingsFileText(file.text, {
    projects: parsed.data.projects.map(clean),
    ...(defaultProject ? { defaultProject } : {}),
    statuses: parsed.data.statuses.map(clean),
    priorities: parsed.data.priorities.map(clean),
  }, manifests);
  // The same save again, after one that was cut short, is no conflict: it writes what is already there.
  if (ifMtime !== undefined && ifMtime !== file.settings.mtime && file.text !== text) throw new TaskSettingsConflictError();
  // The text that was changed must still be the file's.
  const at = settingsPath(contentDir);
  if ((statSync(at, { throwIfNoEntry: false })?.mtimeMs ?? 0) !== file.settings.mtime) throw new TaskSettingsConflictError();
  if (loses && !dropComments) throw new TaskSettingsCommentsError(file.settings.mtime);
  writeFileAtomic(at, text);
  return loadTaskSettings(contentDir, manifests);
}

/** The status a new task gets when none is given: the first open one. */
export function defaultStatus(s: TaskSettings): string {
  return (s.statuses.find((x) => x.category === "open") ?? s.statuses[0]).id;
}

/** The category of a status; an unknown status (hand-edited) counts as open. */
export function categoryOf(s: TaskSettings, status: string): TaskCategory {
  return s.statuses.find((x) => x.id === status)?.category ?? "open";
}

/** A project by key or by name, ignoring case and a leading "@". */
export function findProject(s: TaskSettings, value: string | undefined): TaskProject | undefined {
  if (!value) return undefined;
  const matches = projectMatches(s.projects, value);
  return matches.length === 1 ? matches[0] : undefined;
}
