import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "./child-process.mjs";
import { isDeepStrictEqual } from "node:util";
import { isMap, isScalar, isSeq, parseDocument, stringify } from "yaml";
import { z } from "zod";
import { folderMemory } from "./file-memory.mjs";
import { writeFileAtomic } from "./fs-atomic.mjs";
import { ELSEWHERE, installHolderGone, thisHolder } from "./lock-owner.mjs";
import { releaseLock, takeLock } from "./locks.mjs";
import { patchYamlText, type YamlPatch } from "./yaml-patch.ts";

export const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;
export const MACHINE_FILE = ".dodd/machine.yaml";
const MANIFEST = "project.yaml";
const PROJECTS = "content/projects";
const LIMIT = 256 * 1024;
/** How every registry file is parsed: a problem comes back as an error, and the reader words the message. */
export const QUIET_YAML = { logLevel: "error" } as const;
const key = z.string().regex(PROJECT_KEY);
const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/i);
const namespace = z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/).refine((s) => s !== "constructor" && s !== "prototype");
const fieldName = z.string().refine((s) => s !== "__proto__");
const portableField = z.string().refine((s) => s !== "__proto__" && portable(s));
// A path may follow a separator, a comma, a colon or a bracket, not only whitespace.
const portable = (s: string) => !/^[A-Za-z]:|^[/\\]|(?:^|[\s,;:=\[{'"(])(?:[/\\](?![\s'"/\\]|$)|[A-Za-z]:[/\\]|\\\\|file:\/|~[/\\])/i.test(s.trim());
const title = z.string().trim().min(1).max(80).refine(portable);
const aliases = z.array(z.string().trim().min(1).max(120).refine(portable)).max(50);
export function isMachinePath(value: string): boolean {
  return !value.includes("\0") && (process.platform === "win32"
    ? /^(?:[A-Za-z]:[/\\]|[/\\]{2}[^/\\]+[/\\][^/\\]+)/.test(value)
    : path.isAbsolute(value));
}
const localPath = z.string().max(1000).refine(isMachinePath);
const relativePath = z.string().min(1).max(500).refine((s) => !/[:\\\x00]/.test(s) && s.split("/").every((part) => part && part !== "." && part !== ".."));
const portableValue: z.ZodType<unknown> = z.lazy(() => z.union([
  z.null(), z.boolean(), z.number().finite(), z.string().refine(portable),
  z.array(portableValue), z.record(portableField, portableValue),
]));
const packSettings = z.record(namespace, z.record(portableField, portableValue));
const privateValue: z.ZodType<unknown> = z.lazy(() => z.union([
  z.null(), z.boolean(), z.number().finite(), z.string(), z.array(privateValue), z.record(fieldName, privateValue),
]));
const privateSettings = z.record(namespace, z.record(fieldName, privateValue));
const gitHubLogin = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/);

export const ProjectManifestSchema = z.object({
  version: z.literal(1),
  key,
  name: title,
  status: z.enum(["active", "paused", "archived"]).optional(),
  kind: z.string().trim().min(1).max(120).refine(portable).optional(),
  purpose: z.string().trim().min(1).max(4000).refine(portable).optional(),
  aliases: aliases.optional(),
  branding: z.object({
    logo: relativePath.optional(),
    accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    fonts: z.object({ display: portableValue.optional(), body: portableValue.optional(), mono: portableValue.optional() }).strict().optional(),
  }).strict().optional(),
  ui: z.object({
    defaultTab: id.optional(),
    nav: z.array(z.object({ id, label: title, path: relativePath }).strict()).optional(),
    widgets: z.array(z.object({ id, label: title, source: portableValue, refreshSec: z.number().int().positive().optional() }).strict()).optional(),
  }).strict().optional(),
  knowledge: z.object({
    primary: z.array(relativePath).optional(),
    extraSources: z.array(relativePath).optional(),
    profiles: z.array(relativePath).optional(),
  }).strict().optional(),
  repos: z.array(z.object({
    id,
    remote: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/),
    packs: packSettings.optional(),
  }).strict()).max(100).optional(),
  packs: packSettings.optional(),
  custom: z.record(portableField, portableValue).optional(),
}).strict().superRefine((manifest, ctx) => {
  const seen = new Set<string>();
  for (const repo of manifest.repos ?? []) {
    const repoKey = repo.id.toLowerCase();
    if (seen.has(repoKey)) ctx.addIssue({ code: "custom", path: ["repos"], message: "Repository IDs must be unique within a project." });
    seen.add(repoKey);
  }
});

const RepoBindingSchema = z.object({
  base: localPath.optional(),
  ghUser: gitHubLogin.optional(),
  packs: privateSettings.optional(),
}).strict();
export const MachineRegistrySchema = z.object({
  version: z.literal(1),
  projects: z.record(key, z.object({
    dirs: z.array(localPath).max(100).optional(),
    repos: z.record(id, RepoBindingSchema).optional(),
    packs: privateSettings.optional(),
  }).strict()).optional(),
  providers: privateSettings.optional(),
  agentHomes: privateSettings.optional(),
  packs: privateSettings.optional(),
  /** This machine's pack host overrides; `enabled` wins over the lock's portable default. */
  packOverrides: z.record(namespace, z.object({ enabled: z.boolean() }).strict()).optional(),
}).strict();

export type ProjectManifest = z.infer<typeof ProjectManifestSchema>;
export type MachineRegistry = z.infer<typeof MachineRegistrySchema>;
export interface ManifestRecord { manifest: ProjectManifest; directory: string; revision: string }
export interface InvalidProjectManifest {
  file: string;
  keys: string[];
  names: string[];
  aliases: string[];
  identityIncomplete: boolean;
  /** Where the YAML mistake is. */
  line?: number;
}
/** The registry as read: the known keys, strictly validated, plus any unknown top-level keys carried through unchanged. */
export type MachineRegistryWithExtras = MachineRegistry & Record<string, unknown>;
export interface MachineSnapshot {
  registry: MachineRegistryWithExtras;
  revision: string | null;
  /** Top-level keys this core does not know (a newer or older core, or a pack, wrote them). Ignored, kept on write. */
  unknownKeys: string[];
}

/** The top-level keys this core validates. */
export const MACHINE_KNOWN_KEYS: readonly string[] = Object.keys(MachineRegistrySchema.shape);
const MAX_UNKNOWN_KEYS = 64;
const warnedUnknown = new Set<string>();

/**
 * Split a machine registry document into the known part (strictly validated; an invalid known key still throws)
 * and the unknown top-level keys, which are carried through as they are: a newer or older core, or a pack, can add a
 * top-level key without breaking this core's read or write. Keys nested inside a known key stay strict.
 */
export function parseMachineRegistry(data: unknown): { registry: MachineRegistryWithExtras; unknownKeys: string[] } {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("The machine registry must be a mapping.");
  const known: Record<string, unknown> = {};
  const extra: [string, unknown][] = [];
  for (const [name, value] of Object.entries(data)) {
    if (MACHINE_KNOWN_KEYS.includes(name)) known[name] = value;
    else extra.push([name, value]);
  }
  if (extra.length > MAX_UNKNOWN_KEYS) throw new Error("The machine registry has too many unknown top-level keys.");
  const registry = MachineRegistrySchema.parse(known);
  // fromEntries defines own properties, so a key such as __proto__ cannot reach the prototype.
  return { registry: Object.assign(Object.fromEntries(extra), registry) as MachineRegistryWithExtras, unknownKeys: extra.map(([name]) => name).sort() };
}

/** One stderr line for the unknown keys this process has not reported yet. Doctor lists them. */
function warnUnknownKeys(keys: string[]) {
  const fresh = keys.filter((key) => !warnedUnknown.has(key));
  if (!fresh.length) return;
  for (const key of fresh) warnedUnknown.add(key);
  console.warn(`[dodd] ${MACHINE_FILE}: ignoring ${fresh.length} unknown top-level key${fresh.length === 1 ? "" : "s"} (kept when the file is written; doctor lists them)`);
}

/** Whether a message shows a name of a file as it stands: a project ID or a short word of letters. */
export const isPlainName = (name: string) => /^(?:[A-Z][A-Z0-9]{1,9}|[A-Za-z][A-Za-z_-]{0,23})$/.test(name);
/** A name of a file for a message: every reader of a registry file uses this one rule. */
export const shownName = (name: string) => (isPlainName(name) ? name : "a name that isn't plain");

/** The line of a YAML mistake, when the parser knows it. */
const lineOf = (error: unknown) => (error as { linePos?: { line: number }[] } | undefined)?.linePos?.[0]?.line;

export class ProjectRegistryError extends Error {
  /** `reason` says which kind of conflict: the file changed since it was read, a name would shadow another project's, or
   *  a project file that cannot be read might own the name. */
  constructor(public readonly code: "invalid" | "conflict" | "busy", message: string, public readonly reason?: "stale" | "shadow" | "unreadable-identity") {
    super(message);
    this.name = "ProjectRegistryError";
  }
}

export const normalizeProjectName = (value: string) => value.trim().replace(/^@/, "").toLocaleLowerCase("en-US");

/** Keys take precedence over display names and explicitly declared aliases. */
export function projectMatches<T extends { key: string; name: string; aliases?: string[] }>(projects: readonly T[], query: string): T[] {
  const name = normalizeProjectName(query);
  const exact = projects.filter((project) => normalizeProjectName(project.key) === name);
  return exact.length ? exact : projects.filter((project) => [project.name, ...(project.aliases ?? [])].some((value) => normalizeProjectName(value) === name));
}

function inspect(root: string, relative: string): fs.Stats | undefined {
  let current = root;
  let stat: fs.Stats | undefined;
  for (const part of relative.split("/")) {
    current = path.join(current, part);
    try { stat = fs.lstatSync(current); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error("Symbolic link in registry path.");
  }
  return stat;
}

function readDocument(root: string, relative: string, legacyProfile = false, onParse?: (doc: ReturnType<typeof parseDocument>) => void) {
  const stat = inspect(root, relative);
  if (!stat) return undefined;
  if (!stat.isFile() || stat.size > LIMIT) throw new Error("Registry needs a regular file within the size limit.");
  const bytes = fs.readFileSync(path.join(root, relative));
  if (bytes.length > LIMIT) throw new Error("Registry exceeds the size limit.");
  const parsed = parseDocument(new TextDecoder("utf-8", { fatal: true }).decode(bytes), QUIET_YAML);
  onParse?.(parsed);
  if (parsed.errors.length) throw parsed.errors[0];
  const legacy = legacyProfile && !parsed.has("version") && parsed.has("project") && !parsed.has("key");
  return { data: parsed.toJS({ maxAliasCount: legacy ? 100 : 0 }) as unknown, legacy, revision: createHash("sha256").update(bytes).digest("hex") };
}

// Read only literal identity fields from the bounded YAML syntax tree. They can
// exclude unsafe write targets even if the full document cannot be validated.
function invalidManifest(file: string, decoded: boolean, doc?: ReturnType<typeof parseDocument>): InvalidProjectManifest {
  const values = (field: string) => isMap(doc?.contents)
    ? doc.contents.items.filter(({ key }) => isScalar(key) && key.value === field).map(({ value }) => value)
    : [];
  const strings = (nodes: unknown[]) => nodes.flatMap((node) =>
    isScalar(node) && typeof node.value === "string" && node.value.trim() && portable(node.value) ? [node.value] : []);
  const keys = strings(values("key"));
  return {
    file, keys, names: strings(values("name")),
    aliases: strings(values("aliases").flatMap((node) => isSeq(node) ? node.items : [node])),
    identityIncomplete: !decoded || keys.length !== 1 || !PROJECT_KEY.test(keys[0]),
    line: lineOf(doc?.errors[0]),
  };
}

export function invalidManifestMessage(file: string, line?: number): string {
  return `Project manifest ${file} is invalid${line ? ` (line ${line})` : ""}.`;
}

/** Also used by Worktrees, which owns validation of the unversioned profile. */
export function readProjectDocuments(workspaceRoot: string, onInvalid?: (manifest: InvalidProjectManifest) => void): {
  canonical: ManifestRecord[];
  legacy: { directory: string; data: unknown }[];
} {
  try {
    const canonical: ManifestRecord[] = [], legacy: { directory: string; data: unknown }[] = [];
    if (!inspect(workspaceRoot, PROJECTS)) return { canonical, legacy };
    const entries = fs.readdirSync(path.join(workspaceRoot, PROJECTS), { withFileTypes: true });
    const seen = new Set<string>();
    // One page asks for the projects dozens of times. Only a whole file is kept: a damaged one is read, and named, each time.
    const known = folderMemory("project-documents", path.resolve(workspaceRoot));
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || /^[_.]/.test(entry.name)) continue;
      const directory = `${PROJECTS}/${entry.name}`;
      const file = `${directory}/${MANIFEST}`;
      let parsed: ReturnType<typeof parseDocument> | undefined;
      let decoded = false;
      let record: ManifestRecord;
      try {
        // The folders above are looked at once, before the loop; a link in place of the file is refused on every call.
        const stat = fs.lstatSync(path.join(workspaceRoot, file), { throwIfNoEntry: false });
        if (!stat) continue;
        if (stat.isSymbolicLink()) throw new Error("Symbolic link in registry path.");
        const doc = known.read(path.join(workspaceRoot, file), (): { legacy: unknown } | { record: ManifestRecord } | undefined => {
          const read = readDocument(workspaceRoot, file, true, onInvalid ? (value) => { parsed = value; } : undefined);
          if (!read) return undefined;
          decoded = true;
          if (read.legacy) return { legacy: read.data };
          if (!/^[a-z0-9][a-z0-9-]*$/.test(entry.name)) throw new Error("Canonical project folders need a lowercase slug.");
          return { record: { directory, manifest: ProjectManifestSchema.parse(read.data), revision: read.revision } };
        });
        if (!doc) continue;
        // The caller gets its own copy: nothing it changes reaches the next one.
        if ("legacy" in doc) {
          legacy.push({ directory, data: structuredClone(doc.legacy) });
          continue;
        }
        record = structuredClone(doc.record);
      } catch (error) {
        if (!onInvalid) throw new ProjectRegistryError("invalid", invalidManifestMessage(file, lineOf(error)));
        onInvalid(invalidManifest(file, decoded, parsed));
        continue;
      }
      if (seen.has(record.manifest.key)) throw new ProjectRegistryError("conflict", `Duplicate project key ${record.manifest.key} in project manifests.`);
      seen.add(record.manifest.key);
      canonical.push(record);
    }
    known.done();
    return { canonical, legacy };
  } catch (error) {
    if (error instanceof ProjectRegistryError) throw error;
    throw new ProjectRegistryError("invalid", "Project manifests must be valid, safe version 1 files or legacy Worktrees profiles.");
  }
}

export function readMachineRegistry(workspaceRoot: string): MachineSnapshot {
  try {
    const doc = readDocument(workspaceRoot, MACHINE_FILE);
    if (!doc) return { registry: { version: 1 }, revision: null, unknownKeys: [] };
    const { registry, unknownKeys } = parseMachineRegistry(doc.data);
    warnUnknownKeys(unknownKeys);
    return { registry, revision: doc.revision, unknownKeys };
  } catch (error) {
    const line = lineOf(error);
    throw new ProjectRegistryError("invalid", `The private machine registry (${MACHINE_FILE}${line ? `, line ${line}` : ""}) must be a valid, safe version 1 file.`);
  }
}

export function withProjectRegistryLock<T>(workspaceRoot: string, operation: () => T): T {
  const root = fs.realpathSync(workspaceRoot);
  const lock = path.join(root, ".dodd", "locks", "project-identity.lock");
  inspect(root, ".dodd/locks/project-identity.lock");
  const acquired = takeLock(lock, thisHolder(), {
    isStale: (holder) => "pid" in holder && Number.isSafeInteger(holder.pid) && (holder.pid as number) > 0 && installHolderGone(holder),
  });
  if (acquired.ok === false) {
    const pid = (acquired.holder as { pid?: unknown } | null)?.pid;
    throw new ProjectRegistryError("busy", `Another writer holds the lock of the project files (${Number.isSafeInteger(pid) ? `process ${pid}` : "its process can't be told"}). Try again. If it stays and ${Number.isSafeInteger(pid) ? "that process isn't Dodd, and no Dodd runs" : "no Dodd runs here,"} ${ELSEWHERE}, it is safe to delete .dodd/locks/project-identity.lock.`);
  }
  try { return operation(); } finally { releaseLock(lock); }
}

function writeDocument(file: string, data: unknown, mode?: number) {
  const text = stringify(data, { aliasDuplicateObjects: false });
  if (Buffer.byteLength(text) > LIMIT) throw new ProjectRegistryError("invalid", "The registry exceeds the size limit.");
  writeFileAtomic(file, text, "utf8", mode);
}

/** The file's own text with the patches applied one after the other to the lines they change, every other byte as it was. Null when that
 *  isn't certain, or the text would not say exactly what `proposed` says (the whole file between braces): nothing is written then. */
function patched(file: string, proposed: MachineRegistryWithExtras, patches: readonly YamlPatch[]): string | null {
  try {
    const bytes = fs.readFileSync(file);
    const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    const text = patches.reduce((of, patch) => patchYamlText(of, patch, { strict: true }), new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (Buffer.byteLength(text) > LIMIT) return null;
    const written = parseDocument(text, QUIET_YAML);
    if (written.errors.length) return null;
    const { registry } = parseMachineRegistry(written.toJS({ maxAliasCount: 0 }));
    return isDeepStrictEqual(registry, proposed) ? (bom ? `\uFEFF${text}` : text) : null;
  } catch {
    return null;
  }
}

/** Whole-registry compare-and-swap. Read and preserve sections owned by other callers.
 *  `patches`: what of the document changed (YAML patches, patchYamlText), for a writer that changes those lines of the owner's file and
 *  nothing else, or nothing at all. */
export function writeMachineRegistry(workspaceRoot: string, input: unknown, ifRevision: string | null, patches?: readonly YamlPatch[]): MachineSnapshot {
  let proposed: MachineRegistryWithExtras;
  try {
    proposed = parseMachineRegistry(input).registry;
  } catch {
    throw new ProjectRegistryError("invalid", "The proposed machine registry does not match version 1.");
  }
  const ignore = spawnSync("git", ["-C", workspaceRoot, "check-ignore", "-q", "--", MACHINE_FILE],
    { encoding: "utf8", windowsHide: true, env: { ...process.env, LC_ALL: "C" } });
  if (ignore.status !== 0 && !(ignore.status === 128 && ignore.stderr?.includes("not a git repository"))) {
    throw new ProjectRegistryError("invalid", "Git must be available and the machine registry must be ignored in a Git workspace.");
  }
  return withProjectRegistryLock(workspaceRoot, () => {
    const current = readMachineRegistry(workspaceRoot);
    if (current.revision !== ifRevision) throw new ProjectRegistryError("conflict", "The machine registry changed since it was read.");
    // Unknown top-level keys are kept: the proposal's own, and any the file has that the proposal does not name.
    const keep = Object.fromEntries(current.unknownKeys.filter((name) => !(name in proposed)).map((name) => [name, current.registry[name]]));
    const file = path.join(workspaceRoot, MACHINE_FILE);
    const whole = Object.assign(keep, proposed) as MachineRegistryWithExtras;
    const text = patches && current.revision !== null ? patched(file, whole, patches) : null;
    if (text === null && patches && current.revision !== null) throw new ProjectRegistryError("invalid", `Edit the file by hand: this can't be changed in ${MACHINE_FILE} without touching other lines.`);
    if (text === null) writeDocument(file, whole, 0o600);
    else writeFileAtomic(file, text, "utf8", 0o600);
    return readMachineRegistry(workspaceRoot);
  });
}

/** The metadata an editor may change. A `null` removes an optional field; an absent key is kept. */
const nullable = <T extends z.ZodTypeAny>(schema: T) => schema.nullable().optional();
const ProjectMetadataPatch = z.object({
  name: title.optional(),
  status: nullable(z.enum(["active", "paused", "archived"])),
  kind: nullable(z.string().trim().min(1).max(120).refine(portable)),
  purpose: nullable(z.string().trim().min(1).max(4000).refine(portable)),
  aliases: aliases.optional(),
  branding: nullable(z.object({
    logo: nullable(relativePath),
    accent: nullable(z.string().regex(/^#[0-9a-fA-F]{6}$/)),
    fonts: nullable(z.object({ display: nullable(portableValue), body: nullable(portableValue), mono: nullable(portableValue) }).strict()),
  }).strict()),
  ui: z.object({ defaultTab: nullable(id) }).strict().optional(),
}).strict();

export type ProjectMetadataResult = ManifestRecord & {
  /** The project files that could not be read while this one was edited. Nothing was written to them. */
  warnings: string[];
};

/** Patch core metadata in place: comments, key order, untouched lines, a byte-order mark and the line ending
 *  survive, and only this project's file is written. The key, prior aliases and both levels of pack data are kept.
 *  Another project's invalid file does not block the edit; because its names are unknown, a new name or alias is
 *  refused while its key cannot be read, and the keys and aliases that can be read still count for the shadow check. */
export function updateProjectMetadata(workspaceRoot: string, projectKey: string, input: unknown, ifRevision: string): ProjectMetadataResult {
  const patch = ProjectMetadataPatch.safeParse(input);
  if (!patch.success) throw new ProjectRegistryError("invalid", "The project metadata patch is invalid.");
  const stale = () => new ProjectRegistryError("conflict", "The project manifest changed since it was read.", "stale");
  return withProjectRegistryLock(workspaceRoot, () => {
    const invalid: InvalidProjectManifest[] = [];
    const { canonical } = readProjectDocuments(workspaceRoot, (issue) => invalid.push(issue));
    const listed = canonical.find(({ manifest }) => manifest.key === projectKey);
    if (!listed) throw stale();
    // One read serves the revision check and the patch, so an outside edit in between is a conflict.
    const file = path.join(workspaceRoot, listed.directory, MANIFEST);
    const bytes = fs.readFileSync(file);
    if (createHash("sha256").update(bytes).digest("hex") !== ifRevision) throw stale();
    const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    const original = new TextDecoder("utf-8", { fatal: true }).decode(bytes); // the decoder drops the mark
    const parsed = ProjectManifestSchema.safeParse(parseDocument(original, QUIET_YAML).toJS({ maxAliasCount: 0 }));
    if (!parsed.success || parsed.data.key !== projectKey) throw stale();
    const current = parsed.data;
    const renames = patch.data.name !== undefined || patch.data.aliases !== undefined;
    const unreadable = invalid.filter((issue) => issue.identityIncomplete);
    if (renames && unreadable.length) {
      throw new ProjectRegistryError("conflict", `A name or alias cannot change while ${unreadable.map(({ file: f }) => f).join(", ")} cannot be read: it may use that name. Fix the file first; other fields can still be saved.`, "unreadable-identity");
    }
    const oldName = patch.data.name && patch.data.name !== current.name ? [current.name] : [];
    const nextAliases = [...new Map([...(current.aliases ?? []), ...oldName, ...(patch.data.aliases ?? [])].map((alias) => [normalizeProjectName(alias), alias])).values()];
    const others = new Set([
      ...canonical.filter(({ manifest }) => manifest.key !== projectKey).map(({ manifest }) => manifest.key),
      ...invalid.flatMap((issue) => [...issue.keys, ...issue.aliases]),
    ].map(normalizeProjectName));
    if (nextAliases.some((alias) => others.has(normalizeProjectName(alias)))) {
      throw new ProjectRegistryError("conflict", "An alias would shadow another project's key or alias.", "shadow");
    }
    const { aliases: _aliases, ...rest } = patch.data;
    const text = patchYamlText(original, { ...rest, ...(patch.data.aliases || oldName.length ? { aliases: nextAliases } : {}) });
    const source = parseDocument(original, QUIET_YAML).contents, edited = parseDocument(text, QUIET_YAML);
    // The patch works on whole lines: a mapping written between braces would lose or break fields.
    if ((isMap(source) && source.flow) || edited.errors.length) throw new ProjectRegistryError("invalid", "This project.yaml can't be changed here, for example when it is written between braces. Edit the file by hand.");
    const next = ProjectManifestSchema.safeParse(edited.toJS({ maxAliasCount: 0 }));
    if (!next.success || next.data.key !== projectKey) throw new ProjectRegistryError("invalid", "The edited project manifest is invalid.");
    if (Buffer.byteLength(text) > LIMIT) throw new ProjectRegistryError("invalid", "The registry exceeds the size limit.");
    writeFileAtomic(file, bom ? `\uFEFF${text}` : text, "utf8");
    const written = readProjectDocuments(workspaceRoot, () => {}).canonical.find(({ manifest }) => manifest.key === projectKey)!;
    return { ...written, warnings: invalid.map((issue) => issue.file) };
  });
}
