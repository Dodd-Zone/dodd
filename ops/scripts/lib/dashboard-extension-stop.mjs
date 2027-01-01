import fs from "node:fs";
import path from "node:path";
import { execFileSync, moduleNeeds } from "../../../packages/core-lib/src/child-process.mjs";
import { windowsPowerShell } from "../../../packages/core-lib/src/program-paths.mjs";
import { fileURLToPath } from "node:url";
import { configFileOf } from "./legacy-names.mjs";
import { yamlLib } from "./migrations.mjs";

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

// The pack host gate (v0.50 package 2.4): a module's stopEntry runs only while its pack loads and, in a contract
// pack, while dodd.pack.yaml declares its dashboardStartup as an active `startup` contribution, so an update never
// runs code from a held pack (for example one whose installed identity no longer matches its lock). Loaded lazily;
// without dependencies the dependency-free fallback holds every pack folder it cannot rule out, and a core without
// even the fallback (an older or partial checkout) runs no stop script at all. All of it is imported lazily, so
// upgrade.mjs loads in any core layout.
let packGate = null;
let packParts = null;
let fallbackHeldRoots = null;
try {
  packGate = await import("../../../packages/core-lib/src/pack-gate.mjs");
  packParts = await import("../../../packages/core-lib/src/pack-contributions.mjs");
} catch {
  packGate = null;
  packParts = null;
}
try {
  ({ fallbackHeldRoots } = await import("../../../packages/core-lib/src/pack-gate-fallback.mjs"));
} catch {
  fallbackHeldRoots = null;
}

const runPowerShell = (entry, workspace, moduleDir) => execFileSync(windowsPowerShell(), ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", entry, "-Workspace", workspace], {
  windowsHide: true, stdio: "ignore", timeout: 10_000,
  env: { ...process.env, DODD_HOME: workspace }, needs: moduleNeeds(moduleDir),
});

/**
 * Before an update replaces the core, run each installed module's dashboardStartup.stopEntry (Windows .ps1 only).
 * `opts.core` is the core the gate checks against; `opts.platform` and `opts.run` exist for the self-test.
 */
export function stopDashboardExtensions(workspace, yaml, report, { core = CORE, platform = process.platform, run = runPowerShell } = {}) {
  if (!workspace || platform !== "win32") return;
  workspace = path.resolve(workspace);
  let roots;
  try {
    roots = yaml.parse(fs.readFileSync(configFileOf(workspace), "utf8"))?.moduleRoots;
  } catch {
    return;
  }
  if (!Array.isArray(roots)) return;
  const candidates = [];
  for (const root of roots.filter(root => typeof root === "string")) {
    const full = path.resolve(workspace, root);
    let entries;
    try { entries = fs.readdirSync(full, { withFileTypes: true }); } catch { continue; }
    for (const candidate of entries) {
      if (!candidate.isDirectory() && !candidate.isSymbolicLink()) continue;
      try {
        const dir = fs.realpathSync(path.join(full, candidate.name));
        const manifestFile = path.join(dir, "dodd.module.yaml");
        const manifest = yaml.parse(fs.readFileSync(manifestFile, "utf8"));
        candidates.push({ name: candidate.name, root: full, dir, manifestFile, manifest });
      } catch {
        // An unavailable optional desktop component must not block the update.
      }
    }
  }
  let allowed;
  if (packGate && packParts) {
    let coreVersion = null;
    try { coreVersion = JSON.parse(fs.readFileSync(path.join(core, "package.json"), "utf8")).version ?? null; } catch { /* unchecked */ }
    const { decisions } = packGate.gatePacks({
      workspaceRoot: workspace, coreRoot: core, coreVersion,
      modules: candidates.map((c) => ({ name: c.name, root: c.root, aliases: typeof c.manifest?.name === "string" && c.manifest.name !== c.name ? [c.manifest.name] : [] })),
    });
    allowed = (c, i) => !decisions[i].held
      && packParts.mapModuleParts({ folder: decisions[i].folder, moduleDir: c.dir, manifestFile: c.manifestFile, manifest: c.manifest }).startup;
  } else if (fallbackHeldRoots) {
    const held = fallbackHeldRoots(workspace, core, candidates.map((c) => c.root));
    allowed = (c) => !held.has(c.root);
  } else {
    allowed = () => false; // no gate at all: run no pack code
  }
  candidates.forEach((c, i) => {
    const declaration = c.manifest?.dashboardStartup;
    if (declaration?.version !== 1 || typeof declaration.stopEntry !== "string") return;
    try {
      if (!allowed(c, i)) {
        report(`Dashboard extension ${c.name} not stopped: its pack is held or does not declare its startup; its code is not run.`);
        return;
      }
      const entry = fs.realpathSync(path.resolve(c.dir, declaration.stopEntry));
      if (!entry.startsWith(c.dir + path.sep) || path.extname(entry) !== ".ps1") return;
      run(entry, workspace, c.dir);
      report(`Stopped dashboard extension ${c.name}.`);
    } catch (error) {
      if (Number.isInteger(error?.status) && error.status !== 0) {
        report(`Dashboard extension ${c.name}: stop script failed (exit ${error.status})`);
      }
      // An unavailable optional desktop component must not block the update.
    }
  });
}

/**
 * After a deliberate dashboard stop (stop-running, Ctrl+C or a stop signal to the launcher, the supervisor's
 * stop), stop the detached desktop extensions the dashboard started, through the same gated stopEntry an update
 * runs, so none is left watching a dead port. A crash does not call this: the health widget then shows the
 * dashboard as down. Never throws. `opts` as for stopDashboardExtensions.
 */
export function stopDashboardExtensionsAfterStop(workspace, report, opts = {}) {
  try {
    stopDashboardExtensions(workspace, yamlLib(opts.core ?? CORE), report, opts);
  } catch (error) {
    report(`Dashboard extensions not stopped: ${error?.message ?? error}`);
  }
}
