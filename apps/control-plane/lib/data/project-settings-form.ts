import "server-only";

// GET and PUT /api/projects/<KEY>/settings (RD-40). One Save is one result. A settings entry is one file. A
// project.yaml with a new logo is two: the image is written first, under a name made of its bytes so it never
// replaces another file, and project.yaml second. If the second write fails the image is removed again; if the
// process dies between them, an image nothing names is left, which changes nothing.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { PROJECT_KEY, ProjectRegistryError, readMachineRegistry, readProjectDocuments, updateProjectMetadata, type ManifestRecord } from "@dodd/core-lib/project-identity";
import { loadTaskSettings, projectManifestError, recordActivity, saveTaskProject, settingsPath, TaskSettingsConflictError, TaskSettingsInvalidError, type LoadedSettings, type TaskProject } from "@dodd/tasks";
import { CONTENT_ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { isNetworkOrDevicePath } from "@/lib/data/fs-browse";
import { readProjectLogo } from "@/lib/project-branding";
import {
  aliasesAfter, checkLogo, EDITABLE, entryPatch, invalid, manifestPatch, nameClashes, planChanges, ProjectSettingsError, readSaveRequest, takenOver,
  type Issue, type ProjectSettingsForm, type ProjectValues, type SavedProjectSettings,
} from "@/lib/project-settings-form";

/** `unreadable` names the project files and the settings file that can't be read: another project may be in them. */
type Found = { settings: Settings; canonical: ManifestRecord[]; unreadable: string[] } & (
  | { kind: "file"; record: ManifestRecord }
  | { kind: "settings"; row: TaskProject; broken?: { source: string; reason: string } });
type Settings = Pick<LoadedSettings, "projects" | "registered" | "mtime">;

const SETTINGS = "content/tasks/settings.yaml";

/** A store that can't be read is named; its reason holds no path of this PC. */
const unreadable = (source: string, reason: string) => new ProjectSettingsError(422, reason, [{ field: source, message: reason }]);
const changedSince = () => new ProjectSettingsError(409, "The project changed since it was read. Load it again.", undefined, "changed");
const hash = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** Only a file that isn't there is empty. A path below a file is ENOTDIR on Linux. */
const missing = (error: unknown) => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");

/** Whether the task settings file is one the loader can be trusted with: not there, or a file that reads as settings.
 *  It says what is good, not what is damaged, because the loader takes much that is neither for "no projects". */
function soundSettings(): boolean {
  const file = settingsPath(CONTENT_ROOT);
  const there = (entry: string) => fs.lstatSync(entry, { throwIfNoEntry: false });
  if (!there(file)) {
    // Windows says "not there" also below a file, so the nearest thing above must be a folder.
    const above = [path.dirname(file), CONTENT_ROOT].find(there);
    return !above || fs.statSync(above).isDirectory();
  }
  if (!fs.statSync(file).isFile()) return false;
  const bytes = fs.readFileSync(file);
  if (!bytes.length || bytes.includes(0)) return false;
  // A BOM is dropped; bytes that aren't UTF-8 throw.
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  // The loader doesn't end a line at a lone CR: after a comment it would see nothing of the rest.
  if (/\r(?!\n)/.test(text)) return false;
  if (text.split("\n").every((line) => /^\s*(#|$)/.test(line))) return true;
  // Throws on a YAML error.
  const value = yaml.load(text, { schema: yaml.CORE_SCHEMA });
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The task settings, or undefined when their file can't be read. */
function taskSettings(canonical?: ManifestRecord[]): LoadedSettings | undefined {
  try {
    if (!soundSettings()) return undefined;
    const settings = loadTaskSettings(CONTENT_ROOT, canonical);
    return settings.error ? undefined : settings;
  } catch {
    return undefined;
  }
}

function find(key: string): Found | null {
  if (!PROJECT_KEY.test(key)) return null;
  const unread: string[] = [];
  let canonical: ManifestRecord[] = [];
  // Why no project file can be read at all.
  let closed: string | undefined;
  try {
    canonical = readProjectDocuments(WORKSPACE_ROOT, (issue) => unread.push(issue.file)).canonical;
  } catch (error) {
    closed = error instanceof ProjectRegistryError ? error.message : "The project files can't be read.";
    unread.push("content/projects");
  }
  const record = canonical.find(({ manifest }) => manifest.key === key);
  if (record) {
    const settings = taskSettings(canonical);
    if (!settings) unread.push(SETTINGS);
    return { kind: "file", record, settings: settings ?? { projects: [], mtime: 0 }, canonical, unreadable: unread };
  }
  const settings = taskSettings(closed ? [] : undefined);
  if (!settings) throw unreadable(SETTINGS, "The task settings file can't be read.");
  // A broken project.yaml may own this key: the entry is shown, but not edited in that file's place.
  const reason = closed ?? (settings.manifestIssues && projectManifestError(settings, key));
  const broken = reason ? { source: closed ? "content/projects" : "project.yaml", reason } : undefined;
  const row = settings.projects.find((p) => p.key === key);
  if (row) return { kind: "settings", row, settings, canonical, unreadable: unread, broken };
  if (broken) throw unreadable(broken.source, broken.reason);
  return null;
}

/** For an entry, only the entry counts: a change of another project or of a status is no conflict. */
const revisionOf = (found: Found) =>
  found.kind === "file" ? found.record.revision : hash(JSON.stringify(Object.entries(found.row).sort(([a], [b]) => a.localeCompare(b))));

function valuesOf(found: Found): ProjectValues {
  if (found.kind === "settings") {
    const { row } = found;
    return { name: row.name, description: row.description ?? null, status: null, color: row.color ?? null, aliases: row.aliases ?? [], defaultTab: null };
  }
  const { manifest } = found.record;
  return {
    name: manifest.name,
    description: manifest.purpose ?? null,
    status: manifest.status ?? null,
    color: manifest.branding?.accent ?? null,
    aliases: manifest.aliases ?? [],
    defaultTab: manifest.ui?.defaultTab ?? null,
  };
}

/** Undefined when that can't be told. A network folder is not on this PC, and asking about one can send this
 *  account's sign-in to its host. */
function isFolder(dir: string): boolean | undefined {
  if (isNetworkOrDevicePath(dir)) return false;
  try {
    return fs.statSync(dir).isDirectory();
  } catch (error) {
    return missing(error) ? false : undefined;
  }
}

function formOf(key: string, found: Found): Omit<ProjectSettingsForm, "readAt"> {
  const blocked = found.kind === "settings" && found.broken;
  const editable = blocked ? [] : EDITABLE[found.kind].filter((field) => !found.unreadable.length || (field !== "name" && field !== "aliases"));
  const unread: ProjectSettingsForm["unread"] = blocked
    ? [blocked]
    : found.unreadable.map((source) => ({ source, reason: "It can't be read, so the name and the other names can't change." }));
  const base = { key, kind: found.kind, revision: revisionOf(found), values: valuesOf(found), editable };
  if (found.kind === "settings") return { ...base, logo: null, folder: found.row.dir ?? null, repositories: [], unread };
  const { manifest, directory } = found.record;
  const folder = path.join(WORKSPACE_ROOT, directory);
  let bindings: Record<string, { base?: string }> | undefined;
  let bound = true;
  try {
    bindings = readMachineRegistry(WORKSPACE_ROOT).registry.projects?.[key]?.repos;
  } catch {
    bound = false;
    unread.push({ source: ".dodd/machine.yaml", reason: "It can't be read, so the repository folders are not known." });
  }
  // The schema takes `owner/name` only, so a remote never holds a sign-in.
  const repositories = (manifest.repos ?? []).map(({ id, remote }) => {
    const dir = bindings?.[id]?.base ?? null;
    const there = dir ? isFolder(dir) : false;
    if (there === undefined) unread.push({ source: `repository ${id}`, reason: "Its folder can't be read." });
    return { name: id, path: dir, remote, missing: bound && there === false };
  });
  let logo: ProjectSettingsForm["logo"] = null;
  const named = manifest.branding?.logo;
  if (named) {
    const read = readProjectLogo(folder, named);
    logo = { href: read.ok ? `/api/projects/${key}/assets/logo?v=${hash(read.bytes).slice(0, 12)}` : null, path: named };
    if (!read.ok) unread.push({ source: "logo", reason: `${named} can't be shown: ${read.reason}.` });
  }
  return { ...base, logo, folder, repositories, unread };
}

export function loadProjectSettings(key: string): ProjectSettingsForm | null {
  const readAt = new Date().toISOString(), found = find(key);
  return found && { ...formOf(key, found), readAt };
}

/** Whether project.yaml names this image; yes when that can't be told. */
function stillNamed(key: string, relative: string): boolean {
  try {
    const record = readProjectDocuments(WORKSPACE_ROOT, () => {}).canonical.find(({ manifest }) => manifest.key === key);
    return !record || record.manifest.branding?.logo === relative;
  } catch {
    return true;
  }
}

/** Put the image in the project's folder and answer how to take it back. Nothing is overwritten. */
function placeLogo(key: string, folder: string, relative: string, bytes: Buffer): () => void {
  const assets = path.join(folder, path.dirname(relative));
  const file = path.join(folder, relative);
  const at = (p: string) => fs.lstatSync(p, { throwIfNoEntry: false });
  const refuse = (message: string) => invalid([{ field: "logo", message }]);
  let held: fs.Stats | undefined, there: fs.Stats | undefined, same = false;
  try {
    held = at(assets);
    there = held?.isDirectory() ? at(file) : undefined;
    if (there?.isFile()) same = fs.readFileSync(file).equals(bytes);
  } catch {
    throw refuse(`${relative} or its folder can't be read`);
  }
  // lstat: a link, also one to a folder, is no directory.
  if (held && !held.isDirectory()) throw refuse("the project's assets folder is a link or a file");
  if (there) {
    if (!same) throw refuse(`${relative} is already something else`);
    return () => {};
  }
  const dropFolder = () => { if (!held) try { fs.rmdirSync(assets); } catch { /* not empty, or never made */ } };
  try {
    writeFileAtomic(file, bytes);
  } catch (error) {
    dropFolder();
    throw error;
  }
  return () => {
    if (stillNamed(key, relative)) return;
    fs.rmSync(file, { force: true });
    dropFolder();
  };
}

/** The writer's refusal as this route's. */
function refusal(error: unknown, changes: Partial<ProjectValues>): unknown {
  if (!(error instanceof ProjectRegistryError)) return error;
  if (error.code === "busy") return new ProjectSettingsError(503, "Another writer holds the project files. Save again.");
  if (error.reason === "stale") return changedSince();
  const field = error.code === "invalid" ? "(project)" : error.reason === "shadow" || changes.name === undefined ? "aliases" : "name";
  return invalid([{ field, message: error.message }]);
}

export function saveProjectSettings(key: string, body: unknown): SavedProjectSettings {
  const request = readSaveRequest(body);
  const found = find(key);
  if (!found) throw new ProjectSettingsError(404, `No project ${key}.`);
  if (found.kind === "settings" && found.broken) throw unreadable(found.broken.source, found.broken.reason);
  if (request.ifRevision !== revisionOf(found)) throw changedSince();
  const current = valuesOf(found);
  const { changes, issues } = planChanges(found.kind, current, request.patch);
  const clashes = nameClashes(current, changes, found.settings.projects.filter((p) => p.key !== key));
  issues.push(...(clashes.length ? clashes : namingIssues(key, found, current, changes)));
  const warnings = found.kind === "file" ? saveFile(key, found.record, changes, request.logo, issues) : saveEntry(key, found, changes, request.logo, issues);
  return { ...loadProjectSettings(key)!, warnings };
}

/** Why a new name or alias is not safe: a file that can't be read, or an entry that would be gone. */
function namingIssues(key: string, found: Found, current: ProjectValues, changes: Partial<ProjectValues>): Issue[] {
  if (changes.name === undefined && !changes.aliases) return [];
  const field = changes.name === undefined ? "aliases" : "name";
  if (found.unreadable.length) {
    return [{ field, message: `it can't change while ${found.unreadable[0]} can't be read: another project may use it` }];
  }
  const manifestList = found.canonical.map(({ manifest }) => (found.kind === "file" && manifest.key === key ? { key, aliases: aliasesAfter(current, changes) } : manifest));
  const entries = found.kind === "settings"
    ? [{ key, name: changes.name ?? current.name }]
    : found.settings.projects.filter((p) => !found.settings.registered?.[p.key]);
  return takenOver(manifestList, entries).map((message) => ({ field, message }));
}

function saveFile(key: string, record: ManifestRecord, changes: Partial<ProjectValues>, upload: unknown, issues: Issue[]): string[] {
  let named: string | null | undefined;
  let image: { relative: string; bytes: Buffer } | undefined;
  if (upload === null) named = null;
  else if (upload !== undefined) {
    const logo = checkLogo(upload);
    if ("issue" in logo) issues.push(logo.issue);
    else {
      named = `assets/logo-${hash(logo.bytes).slice(0, 16)}.${logo.extension}`;
      image = { relative: named, bytes: logo.bytes };
    }
  }
  const next = manifestPatch(record.manifest, changes, named);
  issues.push(...next.issues);
  if (issues.length) throw invalid(issues);
  const folder = path.join(WORKSPACE_ROOT, record.directory);
  // The same image again, after someone deleted its file, only writes the file.
  const takeBack = image ? placeLogo(key, folder, image.relative, image.bytes) : () => {};
  if (!Object.keys(next.patch).length) return [];
  try {
    const saved = updateProjectMetadata(WORKSPACE_ROOT, key, next.patch, record.revision);
    return saved.warnings.map((file) => `${file} can't be read; nothing was written to it.`);
  } catch (error) {
    takeBack();
    throw refusal(error, changes);
  }
}

function saveEntry(key: string, found: Extract<Found, { kind: "settings" }>, changes: Partial<ProjectValues>, upload: unknown, issues: Issue[]): string[] {
  if (upload !== undefined) issues.push({ field: "logo", message: "a project without a project.yaml can't have a logo" });
  const next = entryPatch(found.row, changes);
  issues.push(...next.issues);
  if (issues.length) throw invalid(issues);
  if (!Object.keys(next.patch).length) return [];
  try {
    saveTaskProject(CONTENT_ROOT, key, next.patch, found.settings.mtime);
  } catch (error) {
    if (error instanceof TaskSettingsConflictError) throw changedSince();
    if (error instanceof TaskSettingsInvalidError) throw invalid(error.issues);
    throw error;
  }
  recordActivity(STATE_ROOT, { kind: "tasks.settings", ref: "settings", title: "Task settings saved", detail: key, href: "/tasks/settings" });
  return [];
}
