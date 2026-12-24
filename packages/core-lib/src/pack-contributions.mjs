// Typed mapping of a contract pack's contributions onto the parts of its modules (v0.50 package 2.4).
//
// The gate (pack-gate.mjs) decides whether a pack folder loads at all. In a pack that loads, this
// decides which parts of each module load. Each part must be declared in dodd.pack.yaml as a
// contribution of its type, naming the file that declares it in `entry`. The installed identity a lock
// pins (pack-gate.mjs identityFiles) covers those entries, every file in each job's folder, and the paths a
// contribution lists in `files`; code a part loads from elsewhere is covered only when `files` lists it:
//
//   module part              contribution type   matched by
//   dashboardProvider        provider            entry = the provider file
//   dashboardStartup         startup             entry = the startup file
//   jobs/<name>/             job                 entry = jobs/<name>/config.yaml
//   contributes.pages[]      page                id = the page id, entry = the module manifest
//   contributes.services[]   service             id = the service id, entry = the module manifest
//
// A part with no matching contribution, or whose contribution is off (an optional dependency it
// `needs` is missing), does not load and is reported. A held pack loads nothing. Folders that are
// not contract packs (core, naming-file and unpacked folders) are not mapped: every part loads.
// Contribution ids are unique across all types in a pack, so a page and a service of one pack cannot
// share an id. Reads no file contents; resolves paths (real paths, as the gate compares folders). Selftest: node packages/core-lib/src/pack-contributions.selftest.mjs

import path from "node:path";
import YAML from "yaml";
import { folderKey } from "./pack-gate.mjs";

/** The contribution types that map onto module parts. `tool` and `route` have no module part yet. */
export const MODULE_PART_TYPES = Object.freeze(["provider", "startup", "job", "page", "service"]);

/** Parse a module manifest's text with the full YAML parser (flow mappings, block scalars). Throws on invalid YAML. */
export function parseModuleManifestText(text) {
  // logLevel "error": a warning would print the file's own line. Errors still throw ("silent" drops them).
  return YAML.parse(text, { uniqueKeys: true, logLevel: "error" }) ?? {};
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function declaredIds(list) {
  return Array.isArray(list) ? list.filter((x) => isObject(x) && typeof x.id === "string").map((x) => x.id) : [];
}

/**
 * Decide which parts of one module load.
 *   folder        the gate's pack folder for the module (gatePacks: decisions[i].folder)
 *   moduleDir     the module folder
 *   manifestFile  the module's manifest file (dodd.module.yaml, or the older name)
 *   manifest      the module manifest as parsed (only dashboardProvider, dashboardStartup and contributes are read)
 *   jobs          the job folder names under <moduleDir>/jobs
 * Returns { mapped, provider, startup, jobs, pages, services, problems }. `mapped: false` means the folder is not
 * a contract pack and every part loads. `provider` and `startup` are true when declared and allowed.
 */
export function mapModuleParts({ folder, moduleDir, manifestFile, manifest, jobs = [] }) {
  const m = isObject(manifest) ? manifest : {};
  const contributes = isObject(m.contributes) ? m.contributes : {};
  const pages = declaredIds(contributes.pages);
  const services = declaredIds(contributes.services);
  const hasProvider = isObject(m.dashboardProvider) && typeof m.dashboardProvider.entry === "string";
  const hasStartup = isObject(m.dashboardStartup) && typeof m.dashboardStartup.entry === "string";
  if (!folder || folder.kind !== "contract") {
    return { mapped: false, provider: hasProvider, startup: hasStartup, jobs: [...jobs], pages, services, problems: [] };
  }
  const none = { mapped: true, provider: false, startup: false, jobs: [], pages: [], services: [], problems: [] };
  if (folder.held || !folder.manifest) return none;

  const contributions = folder.manifest.contributions.filter((c) => MODULE_PART_TYPES.includes(c.type));
  const entryKey = (c) => (c.entry ? folderKey(path.resolve(folder.dir, c.entry)) : null);
  const moduleName = typeof m.name === "string" ? m.name : path.basename(moduleDir);
  const problems = [];
  const allow = (type, part, file, id = null) => {
    const key = folderKey(file);
    const c = contributions.find((x) => x.type === type && entryKey(x) === key && (id === null || x.id === id));
    let why = null;
    let code = "undeclared";
    let reason;
    if (!c) {
      const same = id === null ? null : folder.manifest.contributions.find((x) => x.id === id);
      if (same && same.type !== type) why = `has the id of the ${same.type} contribution '${id}' (contribution ids are unique across a pack, so rename one)`;
      else if (same && !same.entry) why = `is contribution '${id}', which names no entry (use the module's dodd.module.yaml)`;
      else why = `is not a ${type} contribution in dodd.pack.yaml`;
    } else {
      const resolved = folder.contributions?.get(c.id);
      if (resolved?.state !== "active") {
        const r = resolved?.reason;
        code = r?.code ?? "disabled";
        reason = r?.message;
        why = `is contribution '${c.id}', which is off (${code}: ${r?.message ?? "disabled"})`;
      }
    }
    if (why) problems.push({ type, part, code, ...(reason ? { reason } : {}), message: `module '${moduleName}' in pack '${folder.id}': ${part} ${why}; it is not loaded` });
    return !why;
  };

  const manifestPath = manifestFile ?? path.join(moduleDir, "dodd.module.yaml");
  return {
    mapped: true,
    provider: hasProvider && allow("provider", "dashboardProvider", path.resolve(moduleDir, m.dashboardProvider.entry)),
    startup: hasStartup && allow("startup", "dashboardStartup", path.resolve(moduleDir, m.dashboardStartup.entry)),
    jobs: jobs.filter((j) => allow("job", `job '${j}'`, path.join(moduleDir, "jobs", j, "config.yaml"))),
    pages: pages.filter((id) => allow("page", `page '${id}'`, manifestPath, id)),
    services: services.filter((id) => allow("service", `service '${id}'`, manifestPath, id)),
    problems,
  };
}

/**
 * The module manifest with the parts the mapping leaves out removed: dashboardProvider and dashboardStartup
 * dropped, contributes.pages and contributes.services filtered by id (a repeated id keeps its first declaration). Other keys are kept. Returns the same
 * object when nothing is removed (an unmapped folder, or every part allowed).
 */
export function applyModuleParts(manifest, mapping) {
  if (!mapping.mapped || !isObject(manifest)) return manifest;
  const out = { ...manifest };
  let changed = false;
  if (!mapping.provider && out.dashboardProvider !== undefined) { delete out.dashboardProvider; changed = true; }
  if (!mapping.startup && out.dashboardStartup !== undefined) { delete out.dashboardStartup; changed = true; }
  if (isObject(out.contributes)) {
    const contributes = { ...out.contributes };
    for (const [kind, keep] of [["pages", mapping.pages], ["services", mapping.services]]) {
      if (!Array.isArray(contributes[kind])) continue;
      const seen = new Set();
      const kept = contributes[kind].filter((x) => isObject(x) && keep.includes(x.id) && !seen.has(x.id) && seen.add(x.id));
      if (kept.length !== contributes[kind].length) { contributes[kind] = kept; changed = true; }
    }
    out.contributes = contributes;
  }
  return changed ? out : manifest;
}
