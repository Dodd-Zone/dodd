// The one settings form of a project (RD-40), whatever keeps the project: a project.yaml, or only an entry in the
// task settings. Pure: the shapes, what each kind stores, what a save changes and why one is refused.
// lib/data/project-settings-form.ts reads and writes the disk. A page imports the types only.

import { normalizeProjectName, ProjectManifestSchema, type ProjectManifest } from "@dodd/core-lib/project-identity";
import { TaskProjectSchema, type TaskProject, type TaskProjectPatch } from "@dodd/tasks";
import { LOGO_MAX_BYTES, sniffImage, type LogoType } from "./project-branding";

export type ProjectKind = "file" | "settings";

export interface ProjectValues {
  name: string;
  description: string | null;
  status: string | null;
  color: string | null;
  aliases: string[];
  defaultTab: string | null;
}

export interface ProjectRepository { name: string; path: string | null; remote: string | null; missing: boolean }

export interface ProjectSettingsForm {
  key: string;
  kind: ProjectKind;
  /** Opaque; a save sends it back as `ifRevision`. */
  revision: string;
  /** ISO time from before it was read: of two forms, the later one is what is stored. */
  readAt: string;
  values: ProjectValues;
  /** Which of `values`, and "logo", this kind can store. A save that names another one is refused. */
  editable: string[];
  /** `path` is inside the project's folder, as project.yaml names it; without a `href` it can't be shown, and `unread` says why. */
  logo: { href: string | null; path: string } | null;
  folder: string | null;
  /** Of a project without a file: every folder that the task settings name, the working directory first. */
  folders?: string[];
  /** Of a project with a file: what this computer alone says of it, and the revision a change of it sends back. Absent while
   *  that file can't be read. */
  local?: { revision: string | null; dirs: string[] };
  repositories: ProjectRepository[];
  unread: { source: string; reason: string }[];
}

export type SavedProjectSettings = ProjectSettingsForm & { warnings: string[] };

export interface Issue { field: string; message: string }

export class ProjectSettingsError extends Error {
  constructor(
    readonly status: 404 | 409 | 422 | 503,
    message: string,
    readonly issues?: Issue[],
    readonly reason?: "changed",
  ) {
    super(message);
  }
}

export const invalid = (issues: Issue[]) => new ProjectSettingsError(422, issues.map((i) => `${i.field}: ${i.message}`).join("; "), issues);

export const EDITABLE: Record<ProjectKind, string[]> = {
  file: ["name", "description", "status", "color", "aliases", "defaultTab", "logo"],
  settings: ["name", "description", "color", "aliases"],
};

/** As many as a project.yaml takes. */
const ALIAS_LIMIT = 50;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** `{ ifRevision, patch?, logo? }` and nothing else: a key the save doesn't know would be dropped silently. */
export function readSaveRequest(body: unknown): { ifRevision: string; patch: Record<string, unknown>; logo: unknown } {
  if (!isObject(body)) throw invalid([{ field: "(body)", message: "send { ifRevision, patch, logo }" }]);
  const unknown = Object.keys(body).filter((key) => !["ifRevision", "patch", "logo"].includes(key));
  if (unknown.length) throw invalid(unknown.map((field) => ({ field, message: "not part of this save; a value belongs in patch" })));
  if (typeof body.ifRevision !== "string" || !body.ifRevision) throw invalid([{ field: "ifRevision", message: "required" }]);
  if (body.patch !== undefined && !isObject(body.patch)) throw invalid([{ field: "patch", message: "an object of changed values" }]);
  return { ifRevision: body.ifRevision, patch: (body.patch as Record<string, unknown>) ?? {}, logo: body.logo };
}

/** The patch as the values it changes. A field this kind can't store, and an alias it would lose, are refused. */
export function planChanges(kind: ProjectKind, current: ProjectValues, patch: Record<string, unknown>): { changes: Partial<ProjectValues>; issues: Issue[] } {
  const changes: Record<string, unknown> = {};
  const issues: Issue[] = [];
  for (const [field, raw] of Object.entries(patch)) {
    if (raw === undefined) continue;
    if (field === "logo" || !EDITABLE[kind].includes(field)) {
      const message = field === "logo" ? "send it beside patch, as `logo`"
        : !(field in current) ? "not a value of this form"
        : "a project without a project.yaml can't store it";
      issues.push({ field, message });
      continue;
    }
    let value = raw;
    if (field === "aliases") {
      if (!Array.isArray(raw) || raw.some((a) => typeof a !== "string")) {
        issues.push({ field, message: "a list of names" });
        continue;
      }
      const sent = (raw as string[]).map((a) => a.trim());
      // Sent back as they are, in any order, they change nothing, also when a file edited by hand is over a limit.
      if ([...sent].sort().join("\n") === [...current.aliases].sort().join("\n")) continue;
      const next = [...new Map(sent.map((a) => [normalizeProjectName(a), a])).values()];
      const lost = current.aliases.filter((a) => !next.some((b) => normalizeProjectName(a) === normalizeProjectName(b)));
      if (lost.length) {
        issues.push({ field, message: `an alias can't be removed, tasks and links may still use it: ${lost.join(", ")}` });
        continue;
      }
      if (next.length > ALIAS_LIMIT || next.some((a) => !a || a.length > 120)) {
        issues.push({ field, message: `up to ${ALIAS_LIMIT} names of 1 to 120 characters` });
        continue;
      }
      value = next;
    } else {
      // Anything but text is refused here: an object would be merged away, not stored.
      if (typeof raw !== "string" && (raw !== null || field === "name")) {
        issues.push({ field, message: field === "name" ? "must be text" : "must be text or null" });
        continue;
      }
      // An emptied optional field is removed.
      if (field !== "name" && typeof raw === "string" && !raw.trim()) value = null;
      if (typeof value === "string") value = value.trim();
      if (value === current[field as keyof ProjectValues]) continue;
    }
    changes[field] = value;
  }
  return { changes: changes as Partial<ProjectValues>, issues };
}

/** A new name or alias that already names another project would leave its tasks with no clear owner. */
export function nameClashes(current: ProjectValues, changes: Partial<ProjectValues>, others: { key: string; name: string; aliases?: string[] }[]): Issue[] {
  const had = new Set([current.name, ...current.aliases].map(normalizeProjectName));
  const added = [
    ...(typeof changes.name === "string" ? [{ field: "name", value: changes.name }] : []),
    ...(changes.aliases ?? []).map((value) => ({ field: "aliases", value })),
  ].filter(({ value }) => !had.has(normalizeProjectName(value)));
  return added.flatMap(({ field, value }) => {
    const other = others.find((p) => [p.key, p.name, ...(p.aliases ?? [])].some((label) => normalizeProjectName(label) === normalizeProjectName(value)));
    return other ? [{ field, message: `${value} already names the project ${other.key}` }] : [];
  });
}

/** The aliases a project.yaml has after the save: `updateProjectMetadata` keeps the old ones and the old name. */
export function aliasesAfter(current: ProjectValues, changes: Partial<ProjectValues>): string[] {
  const all = [...current.aliases, ...(changes.name === undefined ? [] : [current.name]), ...(changes.aliases ?? [])];
  return [...new Map(all.map((a) => [normalizeProjectName(a), a])).values()];
}

/** A project.yaml takes over a task-settings entry whose key or name is one of its aliases (@dodd/tasks), and the
 *  entry is then no project of its own. Give the manifests and the entries as the save would leave them. */
export function takenOver(manifests: { key: string; aliases?: string[] }[], entries: { key: string; name: string }[]): string[] {
  return entries.flatMap(({ key, name }) => manifests.flatMap((m) => {
    const label = m.key === key ? undefined : (m.aliases ?? []).find((a) => [key, name].some((n) => normalizeProjectName(n) === normalizeProjectName(a)));
    return label ? [`with ${label} as an alias of ${m.key}, the project ${key} would be gone`] : [];
  }));
}

const FIELD: Record<string, string> = { purpose: "description", "branding.accent": "color", "branding.logo": "logo", "ui.defaultTab": "defaultTab" };

/** project.yaml takes no text that reads like a path of this PC, and `a: b` reads like a drive. */
const LOOKS_LIKE_A_PATH = "project.yaml can't store it, it reads like a path of this computer (one letter and a colon at the start, or a slash before a word)";

const schemaIssues = (error: { issues: { path: PropertyKey[]; code: string; message: string }[] }): Issue[] =>
  error.issues.map(({ path, code, message }) => {
    const at = path.map(String);
    const field = FIELD[at.slice(0, 2).join(".")] ?? FIELD[at[0]] ?? at[0] ?? "(project)";
    return { field, message: code === "custom" ? LOOKS_LIKE_A_PATH : message };
  });

/** An object with the changes applied: null removes, an absent key is kept, an object left empty goes. */
function applied(base: object, patch: object): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else if (isObject(value)) {
      const inner = applied((out[key] as object) ?? {}, value);
      if (Object.keys(inner).length) out[key] = inner;
      else delete out[key];
    } else out[key] = value;
  }
  return out;
}

/** The changes as `updateProjectMetadata` takes them, checked against the manifest they would make. `logo` is the
 *  path to name, null to name none, undefined to keep what is there. */
export function manifestPatch(manifest: ProjectManifest, changes: Partial<ProjectValues>, logo: string | null | undefined): { patch: Record<string, unknown>; issues: Issue[] } {
  const branding = {
    ...(changes.color !== undefined ? { accent: changes.color } : {}),
    ...(logo !== undefined && logo !== (manifest.branding?.logo ?? null) ? { logo } : {}),
  };
  const patch = {
    ...(changes.name !== undefined ? { name: changes.name } : {}),
    ...(changes.description !== undefined ? { purpose: changes.description } : {}),
    ...(changes.status !== undefined ? { status: changes.status } : {}),
    ...(changes.aliases !== undefined ? { aliases: changes.aliases } : {}),
    ...(Object.keys(branding).length ? { branding } : {}),
    ...(changes.defaultTab !== undefined ? { ui: { defaultTab: changes.defaultTab } } : {}),
  };
  const result = ProjectManifestSchema.safeParse(applied(manifest, patch));
  const issues = result.success ? [] : schemaIssues(result.error);
  const current = { name: manifest.name, aliases: manifest.aliases ?? [] } as ProjectValues;
  if ((changes.name !== undefined || changes.aliases) && aliasesAfter(current, changes).length > ALIAS_LIMIT) {
    const field = changes.name === undefined ? "aliases" : "name";
    issues.push({ field, message: `the limit of ${ALIAS_LIMIT} aliases is reached, and a rename keeps the old name as one` });
  }
  return { patch, issues };
}

/** The changes as the task settings store them. A rename keeps the old name as an alias, as project.yaml does, so a
 *  task that is filed under the old name stays in the project. */
export function entryPatch(row: TaskProject, changes: Partial<ProjectValues>): { patch: TaskProjectPatch; issues: Issue[] } {
  const patch: Record<string, unknown> = {
    ...(changes.name !== undefined ? { name: changes.name } : {}),
    ...(changes.description !== undefined ? { description: changes.description } : {}),
    ...(changes.color !== undefined ? { color: changes.color } : {}),
    ...(changes.aliases !== undefined ? { aliases: changes.aliases } : {}),
  };
  const renamed = typeof changes.name === "string" && normalizeProjectName(changes.name) !== normalizeProjectName(row.name);
  const kept = changes.aliases ?? row.aliases ?? [];
  if (renamed && !kept.some((a) => normalizeProjectName(a) === normalizeProjectName(row.name))) patch.aliases = [...kept, row.name];
  const result = TaskProjectSchema.safeParse(applied(row, patch));
  return { patch: patch as TaskProjectPatch, issues: result.success ? [] : schemaIssues(result.error) };
}

const EXTENSION: Record<LogoType, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/svg+xml": "svg" };

/** An uploaded logo under the limits it is read with (lib/project-branding.ts). Dodd names the file, not the browser. */
export function checkLogo(input: unknown): { bytes: Buffer; extension: string } | { issue: Issue } {
  const no = (message: string) => ({ issue: { field: "logo", message } });
  const tooLarge = `it is larger than ${LOGO_MAX_BYTES / 1024} KB`;
  if (!isObject(input) || Object.keys(input).some((key) => key !== "type" && key !== "data")) return no("send { type, data } only; Dodd names the file");
  const { type, data } = input;
  if (typeof type !== "string" || !Object.hasOwn(EXTENSION, type) || typeof data !== "string") return no("a PNG, JPEG, WebP, GIF or SVG image as base64");
  if (data.length > Math.ceil(LOGO_MAX_BYTES / 3) * 4) return no(tooLarge);
  if (data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return no("the image is not valid base64");
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > LOGO_MAX_BYTES) return no(tooLarge);
  const found = sniffImage(bytes);
  if (!found) return no("it is not a PNG, JPEG, WebP, GIF or SVG image");
  if (found !== type) return no(`it is ${found}, not ${type}`);
  return { bytes, extension: EXTENSION[found] };
}
