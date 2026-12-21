import fs from "node:fs";
import path from "node:path";
import { trimTrailingSeparators, trimTrailingSlashes } from "@dodd/core-lib/trim-text";
import { inventoryState } from "@dodd/core-lib/state-layout";
import {
  MACHINE_FILE, MachineRegistrySchema, normalizeProjectName as norm, ProjectManifestSchema,
  type MachineRegistry, type ProjectManifest,
} from "@dodd/core-lib/project-identity";
import {
  byText, mayReport, PROJECTS, readConversionInputs, showPath, sourceField, validPath,
  type Binding, type Identity, type RepoBinding, type Source,
} from "./conversion-inputs.ts";

type Kind = "key" | "alias" | "repo" | "clone" | "dir" | "account" | "worktree-root";
type Destination = { file: string; field: string; project?: string };
type Ownership = { kind: Kind; value: string; from: Source; to: Destination | null };
type Project = { key: string; manifestPath: string | null; manifest: ProjectManifest | null; needsReview: boolean };
type Candidate<T = string> = { value: T; source: Source };

const unique = <T>(values: T[]) => [...new Set(values)];
const pathKey = (value: string) => {
  const normalized = path.normalize(value);
  const root = path.parse(normalized).root;
  const withoutTrailing = root + (process.platform === "win32" ? trimTrailingSeparators : trimTrailingSlashes)(normalized.slice(root.length));
  return process.platform === "win32" ? withoutTrailing.toLowerCase() : withoutTrailing;
};
const local = (field: string, project?: string): Destination => ({ file: MACHINE_FILE, field, project });

function groupBy<T>(items: T[], keyOf: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

const aliasFields = (row: Identity) => [
  ...(row.name ? [{ value: row.name, source: sourceField(row.source, "name") }] : []),
  ...(row.aliases ?? []).map((value, i) => ({ value, source: sourceField(row.source, "aliases." + i) })),
];

function sameOrNested(a: string, b: string): boolean {
  const inside = (parent: string, child: string) => {
    const rel = path.relative(parent, child);
    return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
  };
  return inside(a, b) || inside(b, a);
}

/** Reconcile project identity from explicit files with a read-only filesystem pass. */
export function previewConversion(workspace: string) {
  const root = path.resolve(workspace);
  if (!fs.lstatSync(root).isDirectory()) throw new Error("A regular workspace directory is required.");
  const input = readConversionInputs(root);
  const { question } = input;
  const ownership: Ownership[] = [];
  const map = (kind: Kind, value: string, from: Source, to: Destination | null) => {
    ownership.push({ kind, value: showPath(value), from, to });
  };
  const raw = groupBy(input.identities, row => row.key);
  const canonical = input.identities.filter(row => row.canonical);
  const owner = new Map<string, string | null>();

  for (const [key, rows] of raw) {
    const names = rows.flatMap(row => row.name ? [norm(row.name)] : []);
    const claims = canonical.filter(row => row.key !== key && row.aliases?.some(alias =>
      norm(alias) === norm(key) || names.includes(norm(alias))));
    const keys = unique(claims.map(row => row.key));
    const registered = rows.some(row => row.canonical);
    const claim = keys.at(0);
    // Only an explicit canonical alias can absorb a legacy key. A canonical
    // key, or independent directory evidence, keeps its own identity.
    const slugs = rows.flatMap(row => row.slug ? [row.slug] : []);
    const contradictorySlug = slugs.some(slug => !claims.some(row => row.slug === slug));
    if (!registered && (keys.length > 1 || (keys.length === 1 && contradictorySlug))) {
      owner.set(key, null);
      question("ambiguous-legacy-key", "Which project owns this legacy key and its references?", [...rows, ...claims].map(row => row.source), [key, ...keys]);
    } else {
      owner.set(key, !registered && claim ? claim : key);
    }
  }

  const groups = groupBy(input.identities.filter(row => owner.get(row.key)), row => owner.get(row.key)!);
  const keys = [...groups.keys()].sort(byText);
  const choices = new Map<string, string | null>();
  for (const key of keys) {
    const rows = groups.get(key)!;
    const registered = rows.filter(row => row.canonical);
    const taskRows = rows.filter(row => row.source.file === "content/tasks/settings.yaml" && row.key === key);
    const slugs = unique(rows.flatMap(row => row.slug ? [row.slug] : []));
    if (taskRows.length > 1) question("duplicate-task-key", "Which task project row supplies this key's metadata?", taskRows.map(row => row.source), [key]);
    const slug = registered[0]?.slug ?? slugs[0] ?? key.toLowerCase();
    const directory = PROJECTS + "/" + slug;
    const occupied = !slugs.length && input.existingSlugs.has(slug);
    const unreadable = input.unknownPaths.some(item => [PROJECTS, directory, directory + "/project.yaml"].includes(item));
    if (registered.length > 1 || slugs.length > 1 || occupied || unreadable) {
      question("manifest-location", "Which directory should hold this project's canonical manifest?", rows.map(row => row.source), [key]);
      choices.set(key, null);
    } else {
      choices.set(key, PROJECTS + "/" + slug + "/project.yaml");
    }
  }
  for (const [file, claims] of groupBy(keys.filter(key => choices.get(key)), key => choices.get(key)!.toLowerCase())) {
    if (claims.length < 2) continue;
    for (const key of claims) choices.set(key, null);
    question("manifest-location", "Which project should own the proposed manifest path?", [{ file }], claims);
  }

  const aliases = new Map<string, Candidate[]>();
  for (const key of keys) {
    const rows = groups.get(key)!;
    aliases.set(key, rows.flatMap(row => [
      ...aliasFields(row),
      ...(row.key !== key ? [{ value: row.key, source: row.source }] : []),
    ]));
  }
  const labels = keys.flatMap(key => [
    { key, candidate: { value: key, source: groups.get(key)![0].source } },
    ...aliases.get(key)!.map(candidate => ({ key, candidate })),
  ]);
  const disputedLabels = new Set<string>();
  for (const [label, items] of groupBy(labels, item => norm(item.candidate.value))) {
    const claims = unique(items.map(item => item.key));
    if (claims.length < 2) continue;
    disputedLabels.add(label);
    question("identity-collision", "Which project should own this shared name, key or alias?", items.map(item => item.candidate.source), claims);
  }

  const dirs = new Map<string, Candidate[]>();
  for (const key of input.machine.keys()) {
    if (!owner.get(key)) question("orphan-machine-project", "Which project owns this machine binding?", [{ file: MACHINE_FILE, field: "projects." + key }], [key]);
  }
  const dirSources = [
    ...input.identities.flatMap(row => [
      ...(row.primaryDir ? [{ key: row.key, value: row.primaryDir, source: sourceField(row.source, "dir") }] : []),
      ...(row.dirs ?? []).map((value, i) => ({ key: row.key, value, source: sourceField(row.source, "dirs." + i) })),
    ]),
    ...[...input.machine].flatMap(([key, binding]) => (binding.dirs ?? []).map((value, i) =>
      ({ key, value, source: { file: MACHINE_FILE, field: "projects." + key + ".dirs." + i } }))),
  ];
  for (const candidate of dirSources) {
    const key = owner.get(candidate.key);
    if (!validPath(candidate.value)) {
      question("invalid-directory", "Which absolute local directory should replace this binding?", [candidate.source], [candidate.key]);
      continue;
    }
    if (!key) {
      map("dir", candidate.value, candidate.source, null);
      continue;
    }
    dirs.set(key, [...(dirs.get(key) ?? []), candidate]);
  }
  const proposedRepos = new Map<string, NonNullable<ProjectManifest["repos"]>>();
  const bindings = new Map<string, Binding>();
  const proposedClones: { key: string; id: string; candidates: Candidate[]; binding: RepoBinding }[] = [];

  const repoInputs = groupBy(input.repos, repo => owner.get(repo.key) ?? "");
  for (const [key, repos] of repoInputs) {
    const repoGroups = groupBy(repos.filter(row => !row.machine), row => row.id.toLowerCase());
    const register = repos.filter(row => row.canonical);
    // A renamed legacy repository follows the unique canonical remote if its
    // ID does not already claim a canonical entry.
    for (const [id, rows] of repoGroups) {
      if (rows.some(row => row.canonical || !row.remote)) continue;
      const matches = register.filter(repo => rows.every(row => norm(row.remote!) === norm(repo.remote!)));
      if (matches.length === 1) {
        const target = matches[0].id.toLowerCase();
        repoGroups.get(target)!.push(...rows);
        repoGroups.delete(id);
      } else if (matches.length > 1) {
        question("ambiguous-repository", "Which registered repository owns this legacy repository reference?", rows.map(row => row.source), key ? [key] : []);
        repoGroups.delete(id);
        for (const row of rows) {
          map("repo", row.id, row.source, null);
          map("repo", row.remote!, sourceField(row.source, "remote"), null);
          if (row.base) map("clone", row.base, sourceField(row.source, "base"), null);
          if (row.ghUser) map("account", row.ghUser, sourceField(row.source, "ghUser"), null);
          for (const value of row.protected ?? []) map("dir", value, sourceField(row.source, "protected"), null);
        }
      }
    }

    const repoList: NonNullable<ProjectManifest["repos"]> = [];
    const bindingList: [string, RepoBinding][] = [];
    for (const [, rows] of [...repoGroups].sort(([a], [b]) => byText(a, b))) {
      const first = rows.find(row => row.canonical) ?? rows[0];
      const id = first.id;
      const names = new Set(rows.map(row => row.id.toLowerCase()));
      const machines = repos.filter(row => row.machine && names.has(row.id.toLowerCase()) && rows.some(repo => repo.id === row.id));
      const candidates = [...machines, ...rows];
      const remotes = unique(rows.flatMap(row => row.remote ? [row.remote.toLowerCase()] : []));
      const manifestPath = choices.get(key);
      const remote = first.remote ?? rows.find(row => row.remote)?.remote;
      const valid = !!(key && manifestPath && remotes.length === 1 && remote);
      const repoDest = valid ? { file: manifestPath, field: "repos." + id, project: key } : null;
      const machineField = "projects." + key + ".repos." + id;
      if (remotes.length > 1) question("repository-remote-conflict", "Which remote belongs to this repository ID?", rows.map(row => sourceField(row.source, "remote")), key ? [key] : []);
      if (repoDest) repoList.push({ id, remote: remote! });
      for (const row of rows) {
        map("repo", row.id, row.source, repoDest);
        if (row.remote) map("repo", row.remote, sourceField(row.source, "remote"), repoDest);
      }
      for (const row of machines) map("repo", row.id, row.source, valid ? local(machineField, key) : null);
      const variants = (field: "base" | "ghUser") => candidates.flatMap(row =>
        row[field] ? [{ value: row[field], source: sourceField(row.source, field) }] : []);
      const bases = variants("base"), accounts = variants("ghUser");
      const disagree = <T>(values: Candidate<T>[], normalize: (value: T) => string) => unique(values.map(row => normalize(row.value))).length > 1;
      const cloneConflict = disagree(bases, pathKey);
      const accountConflict = disagree(accounts, norm);
      const flags = unique(candidates.flatMap(row => row.worktrees === undefined ? [] : [row.worktrees]));
      const protectedPaths = unique(candidates.flatMap(row => row.protected ?? []));
      if (cloneConflict) question("clone-conflict", "Which local checkout is the base for this repository?", bases.map(row => row.source), key ? [key] : []);
      const reservedBase = bases.some(base => [...protectedPaths, ...input.defaults.map(row => row.wtRoot)].some(value => pathKey(base.value) === pathKey(value)));
      if (reservedBase) question("reserved-clone", "Which checkout should be the base given the protected paths and worktree roots?", bases.map(row => row.source), key ? [key] : []);
      if (accountConflict) question("account-conflict", "Which GitHub account should this repository use?", accounts.map(row => row.source), key ? [key] : []);
      if (flags.length > 1) question("worktrees-conflict", "Should Worktrees manage this repository?", rows.map(row => row.source), key ? [key] : []);
      const machineRepo: RepoBinding = {};
      if (valid && bases.length && !cloneConflict && !reservedBase) {
        machineRepo.base = bases[0].value;
        proposedClones.push({ key, id, binding: machineRepo, candidates: bases });
      } else for (const row of bases) map("clone", row.value, row.source, null);
      if (valid && accounts.length && !accountConflict) machineRepo.ghUser = accounts[0].value;
      for (const row of accounts) map("account", row.value, row.source, machineRepo.ghUser ? local(machineField + ".ghUser", key) : null);
      if (valid && protectedPaths.length) machineRepo.packs = { worktrees: { protected: protectedPaths } };
      for (const row of candidates) {
        for (const value of row.protected ?? []) {
          map("dir", value, sourceField(row.source, "protected"), valid ? local(machineField + ".packs.worktrees.protected", key) : null);
        }
      }
      if (repoDest && rows.some(row => !row.canonical) && !rows.some(row => row.canonical && row.deferred?.length)) {
        // A legacy profile opts the repo in. Preserve explicit disablement.
        repoList.at(-1)!.packs = { worktrees: flags.length === 1 ? { worktrees: flags[0] } : {} };
      }
      if (valid && Object.keys(machineRepo).length) bindingList.push([id, machineRepo]);
    }
    if (key) {
      proposedRepos.set(key, repoList);
      bindings.set(key, { repos: Object.fromEntries(bindingList) });
    }
    for (const repo of repos) {
      for (const value of repo.deferred ?? []) {
        input.retained.push({ source: sourceField(repo.source, value.field), target: value.target,
          reason: value.target ? "review-value" : "preserve-in-place" });
      }
      if (!repo.machine) continue;
      const attached = [...repoGroups.values()].some(rows => rows.some(row => row.id === repo.id));
      if (attached && key) continue;
      if (key) question("orphan-machine-repo", "Which exact repository ID owns this machine binding?", [repo.source], [key]);
      map("repo", repo.id, repo.source, null);
      if (repo.base) map("clone", repo.base, sourceField(repo.source, "base"), null);
      if (repo.ghUser) map("account", repo.ghUser, sourceField(repo.source, "ghUser"), null);
    }
  }

  for (const clone of proposedClones) {
    const { key, id, binding, candidates } = clone;
    const base = pathKey(candidates[0].value);
    const otherClones = proposedClones.filter(row => row !== clone && sameOrNested(base, pathKey(row.candidates[0].value)));
    const otherDirs = [...dirs].flatMap(([ownerKey, paths]) => ownerKey === key ? [] :
      paths.filter(row => sameOrNested(base, pathKey(row.value))).map(row => ({ key: ownerKey, source: row.source })));
    const conflict = otherClones.length || otherDirs.length;
    if (conflict) {
      question("overlapping-clone", "Which repository or project should own this overlapping checkout?", [
        ...candidates.map(row => row.source), ...otherClones.flatMap(row => row.candidates.map(x => x.source)), ...otherDirs.map(row => row.source),
      ], [key, ...otherClones.map(row => row.key), ...otherDirs.map(row => row.key)]);
      delete binding.base;
    }
    for (const row of candidates) map("clone", row.value, row.source, conflict ? null : local("projects." + key + ".repos." + id + ".base", key));
  }

  const projects: Project[] = [];
  for (const key of keys) {
    const rows = groups.get(key)!;
    const registered = rows.find(row => row.canonical)?.canonical;
    const task = rows.find(row => row.key === key && row.name);
    const slug = choices.get(key) ?? null;
    const name = registered?.name ?? task?.name ?? key;
    const accent = registered?.branding?.accent ?? task?.accent;
    const aliasList = new Map<string, string>();
    for (const alias of aliases.get(key)!) {
      const label = norm(alias.value);
      if (label === norm(key) || label === norm(name)) continue;
      const safe = mayReport(alias.value) && ProjectManifestSchema.safeParse({ version: 1, key, name: key, aliases: [alias.value] }).success;
      if (!safe) question("invalid-alias", "Which safe alias should replace this withheld value?", [alias.source], [key]);
      if (safe && !disputedLabels.has(label)) aliasList.set(label, aliasList.get(label) ?? alias.value);
    }
    const repos = proposedRepos.get(key);
    const proposed = ProjectManifestSchema.safeParse({
      version: 1, key, name, status: registered?.status,
      ...(accent ? { branding: { accent } } : {}),
      ...(aliasList.size ? { aliases: [...aliasList.values()] } : {}),
      ...(repos?.length ? { repos } : {}),
    });
    if (!proposed.success || !mayReport(name)) question("invalid-manifest", "Which safe name or metadata should this proposed manifest use?", rows.map(row => row.source), [key]);
    const manifest = slug && proposed.success && mayReport(name) ? proposed.data : null;
    if (!manifest && slug) for (const row of ownership) {
      if (row.to?.file === slug && row.to.project === key) row.to = null;
    }
    const manifestTarget = (field: string) => manifest ? { file: slug!, field, project: key } : null;
    for (const row of rows) {
      map("key", row.key, row.source, row.key === key ? manifestTarget("key") :
        (aliasList.has(norm(row.key)) ? manifestTarget("aliases") : null));
      for (const alias of aliasFields(row)) {
        const label = norm(alias.value);
        const field = label === norm(name) ? "name" : label === norm(key) ? "key" : aliasList.has(label) ? "aliases" : null;
        if (mayReport(alias.value)) map("alias", alias.value, alias.source, field && !disputedLabels.has(label) ? manifestTarget(field) : null);
      }
      for (const value of row.deferred ?? []) {
        input.retained.push({ source: sourceField(row.source, value.field), target: value.target,
          reason: value.target ? "review-value" : "preserve-in-place" });
      }
    }
    const pathList = new Map<string, string>();
    for (const row of dirs.get(key) ?? []) {
      const normalized = pathKey(row.value);
      const overlap = [...dirs].flatMap(([other, paths]) => other === key ? [] :
        paths.filter(item => sameOrNested(normalized, pathKey(item.value))).map(item => ({ other, ...item })));
      if (overlap.length) question("overlapping-directory", "Which project owns this overlapping directory?", [row.source, ...overlap.map(item => item.source)], [key, ...overlap.map(item => item.other)]);
      else pathList.set(normalized, pathList.get(normalized) ?? row.value);
      map("dir", row.value, row.source, !overlap.length ? local("projects." + key + ".dirs", key) : null);
    }
    const binding = bindings.get(key) ?? {};
    const repoBindings = Object.entries(binding.repos ?? {}).filter(([, value]) => Object.keys(value).length);
    bindings.set(key, {
      ...(pathList.size ? { dirs: [...pathList.values()] } : {}),
      ...(repoBindings.length ? { repos: Object.fromEntries(repoBindings) } : {}),
    });
    projects.push({ key, manifestPath: slug, manifest, needsReview: false });
  }
  for (const [key, rows] of raw) {
    if (owner.get(key)) continue;
    for (const row of rows) {
      map("key", key, row.source, null);
      for (const alias of aliasFields(row)) {
        if (mayReport(alias.value)) map("alias", alias.value, alias.source, null);
      }
    }
  }
  for (const [key, binding] of input.machine) {
    if (!binding.packs) continue;
    const target = owner.get(key);
    input.retained.push({ source: { file: MACHINE_FILE, field: "projects." + key + ".packs" },
      ...(target && target !== key ? { target: "machine projects." + target + ".packs", reason: "review-value" as const } : { reason: "preserve-in-place" as const }),
    });
  }
  const roots = unique(input.defaults.map(row => pathKey(row.wtRoot)));
  if (roots.length > 1) question("worktree-root-conflict", "Which local directory should hold new worktrees?", input.defaults.map(row => row.source));
  for (const row of input.defaults) map("worktree-root", row.wtRoot, row.source, roots.length === 1 ? local("packs.worktrees.wtRoot") : null);
  const wtRoot = roots.length === 1 ? input.defaults[0].wtRoot : undefined;
  const machineProjects = Object.fromEntries(keys.flatMap(key => {
    const binding = bindings.get(key)!;
    if (MachineRegistrySchema.safeParse({ version: 1, projects: { [key]: binding } }).success) {
      return Object.keys(binding).length ? [[key, binding]] : [];
    }
    question("invalid-machine-proposal", "Which local bindings should be retained within the machine registry limits?", groups.get(key)!.map(row => row.source), [key]);
    for (const row of ownership) if (row.to?.file === MACHINE_FILE && row.to.project === key) row.to = null;
    return [];
  }));
  const machineRegistry: MachineRegistry = {
    version: 1,
    ...(Object.keys(machineProjects).length ? { projects: machineProjects } : {}),
    ...(wtRoot ? { packs: { worktrees: { wtRoot } } } : {}),
  };
  for (const project of projects) {
    project.needsReview = input.questions.some(item => item.projects.includes(project.key));
  }
  const state = [".dodd", ".jarvis"].map(name => inventoryState(path.join(root, name))).filter(doc => doc.present);
  const unknownPaths = unique([...input.unknownPaths, ...state.flatMap(doc => doc.unknown.map(rel => showPath(doc.root + "/" + rel)))]).sort(byText);
  return {
    schema: "dodd.conversion-preview/1",
    projects,
    machineRegistry: { path: MACHINE_FILE, content: machineRegistry },
    ownership,
    ownerQuestions: input.questions,
    retained: input.retained,
    unknownPaths,
    state: state.map(doc => ({
      root: doc.root,
      entries: doc.entries.map(entry => ({ ...entry, path: showPath(entry.path), ...(entry.owner ? { owner: showPath(entry.owner) } : {}) })),
    })),
  };
}
