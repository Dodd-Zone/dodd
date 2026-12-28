import fs from "node:fs";
import path from "node:path";
import { parseDocument } from "yaml";
import { TaskProjectSchema } from "@dodd/tasks";
import {
  isMachinePath, MACHINE_FILE, parseMachineRegistry, PROJECT_KEY, ProjectManifestSchema, QUIET_YAML, shownName,
  type MachineRegistry, type ProjectManifest,
} from "@dodd/core-lib/project-identity";
import { findGithubTokens, findJwts } from "@dodd/core-lib/token-shapes";
import { ProjectContextRegistrySchema, REGISTRY_FILE } from "./index.ts";

export const PROJECTS = "content/projects";
const TASK_SETTINGS = "content/tasks/settings.yaml";
const LIMIT = 256 * 1024;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const REPO_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const REMOTE = /^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*$/i;
const LOGIN = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;
// Opaque fields are referenced, never printed. Reject recognizable credentials
// and controls even when pasted into a nominal identity field or file name.
const SENSITIVE = /[\x00-\x1f\x7f]|\b(?:gh[pousr]_|github_pat_|xox[baprs]-|AKIA[A-Z0-9]{16}|sk-(?:proj-)?[a-z0-9_-]{16,})|-----BEGIN .*PRIVATE KEY-----|(?:token|secret|password|credential|api[_-]?key)\s*[:=]|:\/\/[^/\s]+:[^/\s]+@/i;
// A JWT with parts of any length and in any letter case: a needless refusal only asks a question.
const holdsJwt = (value: string) => findJwts(value.replace(/eyj/gi, "eyJ"), [1, 1, 0]).length > 0;
export const mayReport = (value: string) => !SENSITIVE.test(value) && !holdsJwt(value) && !findGithubTokens(value).length;
export const showPath = (value: string) => mayReport(value) ? value : "<withheld>";
export const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const validPath = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 1000 && isMachinePath(value) && mayReport(value);

export type Source = { file: string; field?: string };
export type Question = { code: string; message: string; projects: string[]; sources: Source[] };
export type Retained = { source: Source; target?: string; reason: "preserve-in-place" | "review-value" };
export type Binding = NonNullable<MachineRegistry["projects"]>[string];
export type RepoBinding = NonNullable<Binding["repos"]>[string];
export type Identity = {
  key: string;
  source: Source;
  name?: string;
  aliases?: string[];
  accent?: string;
  slug?: string;
  dirs?: string[];
  primaryDir?: string;
  canonical?: ProjectManifest;
  deferred?: { field: string; target?: string }[];
};
export type Repo = {
  key: string;
  id: string;
  source: Source;
  remote?: string;
  base?: string;
  ghUser?: string;
  protected?: string[];
  worktrees?: boolean;
  canonical?: boolean;
  machine?: boolean;
  deferred?: { field: string; target?: string }[];
};
export const sourceField = (source: Source, field: string): Source => ({
  file: source.file,
  field: source.field ? source.field + "." + field : field,
});

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function repoRemote(value: unknown) {
  if (typeof value !== "string" || !mayReport(value)) return;
  // Handle explicit GitHub destinations only. SSH host aliases, other forges
  // and credential-bearing URLs need an owner mapping.
  const text = value.trim().replace(/\.git$/i, "");
  const name = text.replace(/^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com(?::22)?\/|git@github\.com:)/i, "");
  if (REMOTE.test(name) && mayReport(name)) return name;
}

export function readConversionInputs(root: string) {
  const identities: Identity[] = [];
  const repos: Repo[] = [];
  const questions: Question[] = [];
  const retained: Retained[] = [];
  const defaults: { source: Source; wtRoot: string }[] = [];
  const unknownPaths: string[] = [];
  const existingSlugs = new Set<string>();
  const question = (code: string, message: string, sources: Source[], keys: string[] = []) =>
    questions.push({ code, message, projects: [...new Set(keys)].sort(byText), sources });

  function read<T>(file: string, reader: (fullPath: string, stat: fs.Stats) => T): T | undefined {
    try {
      const fullPath = path.join(root, file);
      const stat = fs.lstatSync(fullPath);
      if (stat.isSymbolicLink()) throw new Error("linked path");
      return reader(fullPath, stat);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      const label = showPath(file);
      unknownPaths.push(label);
      question("unreadable-input", "Which valid identity input should replace this unreadable, linked or invalid entry?", [{ file: label }]);
    }
  }

  function yaml(relative: string, decode: (data: unknown, source: Source) => void, legacy = false) {
    read(relative, (file, stat) => {
      if (!stat.isFile() || stat.size > LIMIT || !mayReport(relative)) throw new Error("unreadable input");
      const bytes = fs.readFileSync(file);
      if (bytes.length > LIMIT) throw new Error("oversized input");
      const doc = parseDocument(new TextDecoder("utf-8", { fatal: true }).decode(bytes), QUIET_YAML);
      if (doc.errors.length) throw new Error("invalid YAML");
      // Legacy inputs could contain YAML anchors. Versioned identity documents
      // have the same alias restriction as the shared registry readers.
      const allowAliases = legacy && (!relative.endsWith("/project.yaml") || (!doc.has("version") && doc.has("project")));
      decode(doc.toJS({ maxAliasCount: allowAliases ? 100 : 0 }), { file: relative });
    });
  }

  function children(relative: string, visit: (entry: fs.Dirent) => void) {
    const entries = read(relative, (dir, stat) => {
      if (!stat.isDirectory()) throw new Error("expected a directory");
      return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => byText(a.name, b.name));
    });
    for (const entry of entries ?? []) visit(entry);
  }

  function legacyRepo(key: string, value: unknown, source: Source) {
    const row = object(value);
    if (typeof row?.name !== "string" || !REPO_ID.test(row.name) || !mayReport(row.name)) {
      question("invalid-repository", "Which valid repository ID belongs to this profile entry?", [source], [key]);
      return;
    }
    const remote = repoRemote(row.remote);
    const base = validPath(row.base) ? row.base : undefined;
    const ghUser = typeof row.ghUser === "string" && LOGIN.test(row.ghUser) && mayReport(row.ghUser) ? row.ghUser : undefined;
    if (!remote) question("invalid-remote", "Which GitHub owner/repository should replace this legacy remote?", [sourceField(source, "remote")], [key]);
    if (!base) question("invalid-clone", "Which absolute local checkout should replace this legacy base?", [sourceField(source, "base")], [key]);
    if (row.ghUser !== undefined && !ghUser) question("invalid-account", "Which GitHub account preference should replace this value?", [sourceField(source, "ghUser")], [key]);
    const protectedPaths = Array.isArray(row.protected) && row.protected.every(validPath) ? row.protected : undefined;
    const deferred = ["branchPrefix", "baseRef", "copy", "setup", "verify", "flaky", "review", "landing", "prAssignee", "protectedBranches"]
      .filter(field => Object.hasOwn(row, field)).map(field => ({ field, target: "repos[].packs.worktrees or private override (review)" }));
    if (row.protected !== undefined && !protectedPaths) deferred.push({ field: "protected", target: "machine repos.*.packs.worktrees.protected" });
    if (Object.keys(row).some(field => !["name", "remote", "base", "ghUser", "protected", "worktrees", ...deferred.map(x => x.field)].includes(field))) {
      question("unknown-profile-field", "Which additional settings from this Worktrees entry should be retained?", [source], [key]);
    }
    repos.push({ key, id: row.name, source, remote, base, ghUser, protected: protectedPaths,
      worktrees: typeof row.worktrees === "boolean" ? row.worktrees : undefined, deferred });
  }

  function profile(data: unknown, source: Source, fallback?: string, slug?: string, requireMatchingName = true) {
    const row = object(data);
    const key = row?.project ?? fallback;
    if (typeof key !== "string" || !PROJECT_KEY.test(key) || (requireMatchingName && fallback && row?.project !== undefined && key !== fallback)
      || !Array.isArray(row?.repos) || !row.repos.length) {
      question("invalid-profile", "Which project key and repository list should this Worktrees profile use?", [source]);
      return;
    }
    identities.push({ key, source, slug });
    row.repos.forEach((repo, i) => legacyRepo(key, repo, sourceField(source, "repos." + i)));
  }

  function manifest(data: unknown, source: Source, slug: string) {
    const row = object(data);
    if (row && !Object.hasOwn(row, "version") && Object.hasOwn(row, "project") && !Object.hasOwn(row, "key")) {
      profile(data, source, undefined, SLUG.test(slug) ? slug : undefined);
      return;
    }
    if (!SLUG.test(slug)) throw new Error("invalid slug");
    const parsed = ProjectManifestSchema.parse(data);
    const deferred = ["kind", "purpose", "ui", "knowledge", "packs", "custom"]
      .filter(field => Object.hasOwn(parsed, field))
      .map(field => ({ field }));
    if (parsed.branding?.logo || parsed.branding?.fonts) deferred.push({ field: "branding" });
    identities.push({ key: parsed.key, source, name: parsed.name, aliases: parsed.aliases, slug,
      accent: parsed.branding?.accent, canonical: parsed,
      deferred,
    });
    for (const [i, repo] of (parsed.repos ?? []).entries()) {
      const repoSource = sourceField(source, "repos." + i);
      if (!mayReport(repo.id) || !mayReport(repo.remote)) {
        question("withheld-repository", "Which safe repository identity should replace the withheld value?", [repoSource], [parsed.key]);
        continue;
      }
      repos.push({ key: parsed.key, id: repo.id, remote: repo.remote, source: repoSource, canonical: true,
        deferred: repo.packs ? [{ field: "packs" }] : [],
      });
    }
  }

  function worktreeDefaults(data: unknown, source: Source) {
    const row = object(data);
    if (validPath(row?.wtRoot)) defaults.push({ source: sourceField(source, "wtRoot"), wtRoot: row.wtRoot });
    else question("invalid-worktree-root", "Which absolute worktree root should replace this default?", [sourceField(source, "wtRoot")]);
    if (row && Object.keys(row).some(field => field !== "wtRoot")) {
      retained.push({ source, target: "machine packs.worktrees (other defaults)", reason: "review-value" });
    }
  }

  children("content", entry => {
    if (entry.name === "tasks") children("content/tasks", task => {
      if (task.name !== "settings.yaml") return;
      yaml(TASK_SETTINGS, (data, source) => {
        const rows = object(data)?.projects ?? [];
        if (!Array.isArray(rows)) throw new Error("invalid projects");
        rows.forEach((value, i) => {
          const item = sourceField(source, "projects." + i);
          const parsed = TaskProjectSchema.safeParse(value);
          if (!parsed.success) {
            question("invalid-task-project", "Which valid key and metadata should this task project row use?", [item]);
            return;
          }
          const { key, name, aliases, dir, dirs, link, color, description } = parsed.data;
          const relative = /^projects\/([a-z0-9][a-z0-9-]*)\/?$/.exec(link ?? "");
          identities.push({ key, source: item, name, aliases, slug: relative?.[1], accent: color, primaryDir: dir, dirs,
            deferred: [...(description ? [{ field: "description", target: "manifest purpose" }] : []),
              ...(link && !relative ? [{ field: "link", target: "content ownership review" }] : [])],
          });
        });
      }, true);
    });
    if (entry.name === "projects") children(PROJECTS, project => {
      const relative = PROJECTS + "/" + project.name;
      if (SLUG.test(project.name.toLowerCase())) existingSlugs.add(project.name.toLowerCase());
      if (project.name === "_defaults.yaml") yaml(relative, worktreeDefaults, true);
      else if (!/^[_.]/.test(project.name) && /\.ya?ml$/i.test(project.name)) {
        const stem = project.name.replace(/\.ya?ml$/i, "");
        yaml(relative, (data, source) => profile(data, source, stem, undefined, false), true);
      }
      else if (!/^[_.]/.test(project.name) && (project.isDirectory() || project.isSymbolicLink())) {
        children(relative, file => {
          if (file.name === "project.yaml") yaml(relative + "/project.yaml", (data, source) => manifest(data, source, project.name), true);
        });
      }
    });
  });

  yaml(REGISTRY_FILE, (data, source) => {
    const registry = ProjectContextRegistrySchema.parse(data);
    for (const [key, meta] of Object.entries(registry.projects).sort(([a], [b]) => byText(a, b))) {
      identities.push({ key, source: sourceField(source, "projects." + key), aliases: meta.aliases,
        deferred: ["purpose", "kind", "primary"].filter(field => Object.hasOwn(meta, field)).map(field => ({ field, target: "project metadata review" })),
      });
    }
    // Knowledge scopes and relationships remain intact in their source document.
    retained.push({ source, reason: "preserve-in-place" });
  }, true);

  children("profiles", entry => {
    const file = "profiles/" + entry.name;
    if (entry.name === "_defaults.yaml") yaml(file, worktreeDefaults, true);
    else if (/\.ya?ml$/i.test(entry.name)) yaml(file, (data, source) => profile(data, source, entry.name.replace(/\.ya?ml$/i, "")), true);
  });

  const machine = new Map<string, Binding>();
  children(".dodd", entry => {
    if (entry.name !== "machine.yaml") return;
    yaml(MACHINE_FILE, (data, source) => {
      const { registry, unknownKeys } = parseMachineRegistry(data);
      for (const field of ["providers", "agentHomes", "packs"] as const) {
        if (registry[field]) retained.push({ source: sourceField(source, field), reason: "preserve-in-place" });
      }
      // A top-level key this core does not know stays where it is (the machine registry keeps it on every write).
      for (const field of unknownKeys.map(shownName)) retained.push({ source: sourceField(source, field), reason: "preserve-in-place" });
      const wtRoot = registry.packs?.worktrees?.wtRoot;
      if (validPath(wtRoot)) defaults.push({ source: sourceField(source, "packs.worktrees.wtRoot"), wtRoot });
      else if (wtRoot !== undefined) question("invalid-worktree-root", "Which absolute worktree root should be used?", [sourceField(source, "packs.worktrees.wtRoot")]);
      for (const [key, binding] of Object.entries(registry.projects ?? {})) {
        machine.set(key, binding);
        for (const [id, repo] of Object.entries(binding.repos ?? {})) {
          if (!mayReport(id)) {
            question("withheld-repository", "Which safe repository ID should replace the withheld machine binding?", [sourceField(source, "projects." + key + ".repos")], [key]);
            continue;
          }
          const repoSource = sourceField(source, "projects." + key + ".repos." + id);
          if (repo.base && !validPath(repo.base)) question("invalid-clone", "Which absolute local checkout should replace the withheld base?", [sourceField(repoSource, "base")], [key]);
          if (repo.ghUser && !mayReport(repo.ghUser)) question("invalid-account", "Which GitHub account preference should replace the withheld value?", [sourceField(repoSource, "ghUser")], [key]);
          repos.push({ key, id, source: repoSource, machine: true, base: validPath(repo.base) ? repo.base : undefined,
            ghUser: repo.ghUser && mayReport(repo.ghUser) ? repo.ghUser : undefined,
            deferred: repo.packs ? [{ field: "packs" }] : [],
          });
        }
      }
    });
  });
  return { identities, repos, machine, existingSlugs, defaults, retained, unknownPaths, questions, question };
}
