import "server-only";

// GET and PUT /api/projects/<KEY>/settings (RD-40). One Save is one result. A settings entry is one file. A
// project.yaml with a new logo is two: the image is written first, under a name made of its bytes so it never
// replaces another file, and project.yaml second. If the second write fails the image is removed again; if the
// process dies between them, an image nothing names is left, which changes nothing.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { PROJECT_KEY, ProjectRegistryError, readMachineRegistry, readProjectDocuments, updateProjectMetadata, type InvalidProjectManifest, type ManifestRecord } from "@dodd/core-lib/project-identity";
import { loadTaskSettings, projectManifestError, recordActivity, saveTaskProject, TaskSettingsConflictError, TaskSettingsInvalidError, type LoadedSettings, type TaskProject } from "@dodd/tasks";
import { CONTENT_ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { isNetworkOrDevicePath } from "@/lib/data/fs-browse";
import { readProjectLogo } from "@/lib/project-branding";
import {
  checkLogo, EDITABLE, entryPatch, invalid, manifestPatch, nameClashes, planChanges, ProjectSettingsError, readSaveRequest,
  type Issue, type ProjectSettingsForm, type ProjectValues, type SavedProjectSettings,
} from "@/lib/project-settings-form";

type Found =
  | { kind: "file"; record: ManifestRecord; settings: LoadedSettings }
  | { kind: "settings"; row: TaskProject; settings: LoadedSettings; broken?: string };

/** A store that can't be read is named; its reason holds no path of this PC. */
const unreadable = (source: string, reason: string) => new ProjectSettingsError(422, reason, [{ field: source, message: reason }]);
const changedSince = () => new ProjectSettingsError(409, "The project changed since it was read. Load it again.", undefined, "changed");
const hash = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

function manifests(onInvalid: (issue: InvalidProjectManifest) => void = () => {}): ManifestRecord[] {
  try {
    return readProjectDocuments(WORKSPACE_ROOT, onInvalid).canonical;
  } catch (error) {
    throw unreadable("content/projects", error instanceof ProjectRegistryError ? error.message : "The project files can't be read.");
  }
}

function find(key: string): Found | null {
  if (!PROJECT_KEY.test(key)) return null;
  const canonical = manifests();
  const record = canonical.find(({ manifest }) => manifest.key === key);
  if (record) return { kind: "file", record, settings: loadTaskSettings(CONTENT_ROOT, canonical) };
  const settings = loadTaskSettings(CONTENT_ROOT);
  if (settings.error) throw unreadable("content/tasks/settings.yaml", "The task settings file can't be read.");
  // A broken project.yaml may own this key: the entry is shown, but not edited in that file's place.
  const broken = settings.manifestIssues && projectManifestError(settings, key);
  const row = settings.projects.find((p) => p.key === key);
  if (row) return { kind: "settings", row, settings, broken };
  if (broken) throw unreadable("project.yaml", broken);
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

/** A network folder is not on this PC, and asking about one can send this account's sign-in to its host. */
function isFolder(dir: string): boolean {
  if (isNetworkOrDevicePath(dir)) return false;
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function formOf(key: string, found: Found): ProjectSettingsForm {
  const base = { key, kind: found.kind, revision: revisionOf(found), values: valuesOf(found), editable: EDITABLE[found.kind] };
  if (found.kind === "settings") {
    const unread = found.broken ? [{ source: "project.yaml", reason: found.broken }] : [];
    return { ...base, ...(found.broken ? { editable: [] } : {}), logo: null, folder: found.row.dir ?? null, repositories: [], unread };
  }
  const { manifest, directory } = found.record;
  const folder = path.join(WORKSPACE_ROOT, directory);
  const unread: ProjectSettingsForm["unread"] = [];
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
    return { name: id, path: dir, remote, missing: bound && !(dir && isFolder(dir)) };
  });
  let logo: ProjectSettingsForm["logo"] = null;
  const named = manifest.branding?.logo;
  if (named) {
    const read = readProjectLogo(folder, named);
    if (read.ok) logo = { href: `/api/projects/${key}/assets/logo?v=${hash(read.bytes).slice(0, 12)}`, path: named };
    else unread.push({ source: "logo", reason: `${named} can't be shown: ${read.reason}.` });
  }
  return { ...base, logo, folder, repositories, unread };
}

export function loadProjectSettings(key: string): ProjectSettingsForm | null {
  const found = find(key);
  return found && formOf(key, found);
}

/** Whether project.yaml names this image; yes when that can't be told. */
function stillNamed(key: string, relative: string): boolean {
  try {
    const record = manifests().find(({ manifest }) => manifest.key === key);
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
  const held = at(assets);
  // lstat: a link, also one to a folder, is no directory.
  if (held && !held.isDirectory()) throw invalid([{ field: "logo", message: "the project's assets folder is a link or a file" }]);
  const there = held && at(file);
  if (there) {
    if (!there.isFile() || !fs.readFileSync(file).equals(bytes)) throw invalid([{ field: "logo", message: `${relative} is already something else` }]);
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
  if (found.kind === "settings" && found.broken) throw unreadable("project.yaml", found.broken);
  if (request.ifRevision !== revisionOf(found)) throw changedSince();
  const current = valuesOf(found);
  const { changes, issues } = planChanges(found.kind, current, request.patch);
  issues.push(...nameClashes(current, changes, found.settings.projects.filter((p) => p.key !== key)));
  const warnings = found.kind === "file" ? saveFile(key, found.record, changes, request.logo, issues) : saveEntry(key, found, changes, request.logo, issues);
  return { ...loadProjectSettings(key)!, warnings };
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
  // As for a project.yaml: a new name may be one that a file that can't be read uses.
  const broken = found.settings.manifestIssues?.invalid[0];
  if (broken && (next.patch.name !== undefined || next.patch.aliases)) {
    issues.push({ field: next.patch.name !== undefined ? "name" : "aliases", message: `it can't change while ${broken.file} can't be read: that project may use it` });
  }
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
