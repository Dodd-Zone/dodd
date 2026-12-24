// Pack state and the owner's on/off switch (v0.50 package 2.4).
//
// The state comes from module discovery's pack gate (listModules().packs): every contract pack, and any
// pack folder the gate holds. The switch writes only `packOverrides.<id>.enabled` in the private
// `.dodd/machine.yaml`, through the machine registry's own writer (lock, compare-and-swap, the file kept
// out of git), so every other section is preserved. Turning a pack off removes nothing: its configuration,
// caches, `.dodd/packs/<id>/`, run state and history stay where they are, and turning it on loads them again.
// Turning a pack on removes the override when the lock's portable default is already on, so a workspace
// that never turns a pack off keeps no `packOverrides` key (an older core refuses that key).
//
// What a switch reaches at once, and what waits for the next Dodd start (RESTART_NOTE):
// - pages, providers and Inbound sources follow on the next render (the route calls recheckContributions);
// - each supervised service of the pack is restarted through the supervisor's control port: the role re-checks
//   discovery before it launches, so off stops the service and on starts it again (a pack that was off when Dodd
//   started has no role yet: it starts at the next start);
// - switching on records the fire each of the pack's jobs missed while it was off as skipped, as switching one
//   job on does, so the next start does not run it as a catch-up;
// - the running scheduler and dashboard startup hooks keep the job list and hooks they started with.
//
// Only the dashboard's own page may call the switch (app/api/packs/[id]/enabled, same-origin browser
// requests only), with no MCP tool or CLI; the lessons hook's guard blocks an agent's tools that call the route or
// write .dodd/machine.yaml. A process that forges the browser headers can still call it (the accepted limit of the
// lesson and knowledge routes). Only a contract pack whose id comes from its manifest and that is not held for its
// identity is switchable; a switch that could not change whether the pack runs is disabled with the reason.

import fs from "node:fs";
import path from "node:path";
import { coreVersion } from "@dodd/core-lib";
import { readPackOverrides } from "@dodd/core-lib/pack-gate";
import { LOCK_FILE_NAME, isValidPackId, readPackManifestFile, readPacksLockFile } from "@dodd/core-lib/pack-host";
import { settingsUnwritten } from "@/lib/data/read-error";
import { makeLogger } from "@/lib/logger";
import { readMachineRegistry, writeMachineRegistry } from "@dodd/core-lib/project-identity";
import { discoverJobDefinitions, jobSources, listModules, type JobDefinition } from "@dodd/jobs";
import { isPackOff } from "./pack-row";
import { readableRoots } from "./readable-roots";

export const RESTART_NOTE = "Scheduled jobs and dashboard startup hooks follow at the next Dodd start.";

export interface PackStateRow {
  id: string;
  version: string | null;
  state: "active" | "disabled" | "incompatible" | "broken" | "legacy";
  reasons: { code: string; message: string }[];
  modules: string[];
  /** The pack folder. */
  dir: string;
  /** The private override, when one is set. */
  override: boolean | null;
  /** Whether the owner can switch it: a contract pack whose id comes from its manifest and is not held for identity. */
  switchable: boolean;
  /** Why the switch is shown disabled (it could not change whether the pack runs), or null. */
  switchBlocked: string | null;
}

/** Holds about a folder's identity: switching such a row would write an override for an id the gate cannot trust. */
const IDENTITY_HOLDS = new Set(["duplicate-pack", "identity-conflict", "identity-uncertain", "contract-manifest-missing", "invalid-manifest", "overrides-unreadable", "lock-invalid", "module-name-held"]);

/** Whether a switch changes whether the pack runs: off for a running pack, on for one that is only turned off. */
function switchHelps(p: { state: string; reasons: { code: string }[] }): boolean {
  return p.state === "active" || (p.state === "disabled" && p.reasons.every((r) => r.code === "disabled"));
}

export class PackSwitchError extends Error {
  constructor(public readonly code: "invalid" | "unknown-pack" | "no-effect" | "conflict" | "busy", message: string) {
    super(message);
    this.name = "PackSwitchError";
  }
}

/** Every pack the gate knows about, with its state and the private override. */
export function packStates(coreRoot: string, workspaceRoot: string): PackStateRow[] {
  const moduleRoots = readableRoots(jobSources(coreRoot, workspaceRoot).moduleRoots);
  const { packs } = listModules(moduleRoots, { coreVersion: coreVersion(coreRoot), workspaceRoot, coreRoot });
  const overrides = readPackOverrides(workspaceRoot);
  const rows = new Map<string, PackStateRow>();
  for (const p of packs) {
    if (rows.has(p.id)) continue; // two folders claiming one id are both held; list the id once
    const override = overrides.ok ? (overrides.overrides[p.id]?.enabled ?? null) : null;
    rows.set(p.id, {
      id: p.id,
      version: p.version,
      state: p.state,
      reasons: p.reasons,
      modules: p.modules,
      dir: p.dir,
      override,
      switchable: p.idSource === "manifest" && isValidPackId(p.id) && !p.reasons.some((r) => IDENTITY_HOLDS.has(r.code)),
      switchBlocked: switchHelps(p) ? null : `Turning it ${p.state === "active" ? "off" : "on"} would not change this: ${p.reasons.map((r) => r.message).join("; ") || p.state}`,
    });
  }
  return [...rows.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** The pack of this id when the owner has turned it off (its only reason is the switch), else null: such a pack is
 *  installed, so its pages say so instead of "not found". */
export function turnedOffPack(coreRoot: string, workspaceRoot: string, id: string): PackStateRow | null {
  try {
    const row = packStates(coreRoot, workspaceRoot).find((p) => p.id === id);
    return row && isPackOff(row) ? row : null;
  } catch {
    return null;
  }
}

/** The lock's portable default for a pack: on unless the lock says `enabled: false`. */
function lockDefault(workspaceRoot: string, id: string): boolean {
  const lock = readPacksLockFile(path.join(workspaceRoot, LOCK_FILE_NAME));
  return lock.lock?.packs.get(id)?.enabled !== false;
}

/**
 * Turn a pack on or off for this machine. Writes only packOverrides.<id> in .dodd/machine.yaml and returns the
 * override now in force (null when none). Throws PackSwitchError.
 */
export function setPackEnabled(coreRoot: string, workspaceRoot: string, id: string, enabled: boolean): { id: string; enabled: boolean; override: boolean | null } {
  if (!isValidPackId(id)) throw new PackSwitchError("invalid", "A pack id is lower-case letters, digits and '-'.");
  const known = packStates(coreRoot, workspaceRoot).find((p) => p.id === id);
  if (!known?.switchable) throw new PackSwitchError("unknown-pack", `No contract pack '${id}' with a valid manifest is installed here.`);
  if (known.switchBlocked) throw new PackSwitchError("no-effect", known.switchBlocked);
  let snapshot;
  try {
    snapshot = readMachineRegistry(workspaceRoot);
  } catch (e) {
    throw new PackSwitchError("invalid", (e as Error).message);
  }
  const registry = structuredClone(snapshot.registry);
  const overrides = { ...(registry.packOverrides ?? {}) };
  let override: boolean | null;
  if (!enabled) override = false;
  else if (lockDefault(workspaceRoot, id)) override = null;
  else override = true;
  // Nothing to change: write nothing (and never create .dodd/machine.yaml just to say so).
  if ((overrides[id]?.enabled ?? null) === override) return { id, enabled, override };
  if (override === null) delete overrides[id];
  else overrides[id] = { enabled: override };
  if (Object.keys(overrides).length) registry.packOverrides = overrides;
  else delete registry.packOverrides;
  try {
    writeMachineRegistry(workspaceRoot, registry, snapshot.revision);
  } catch (e) {
    const code = (e as { code?: string }).code;
    const unwritten = settingsUnwritten("computer", e);
    if (unwritten) makeLogger("packs").error("pack switch not written", { id, error: (e as Error).message });
    throw new PackSwitchError(code === "conflict" || code === "busy" ? code : "invalid", unwritten ?? (e as Error).message);
  }
  return { id, enabled, override };
}

/** The service ids a contract pack declares (its manifest's `service` contributions); each runs as role pack-<id>. */
function packServiceIds(dir: string): string[] {
  const read = readPackManifestFile(path.join(dir, "dodd.pack.yaml"));
  return read.manifest?.contributions.filter((c) => c.type === "service").map((c) => c.id) ?? [];
}

/** The pack's jobs as discovery sees them now (the jobs service's own list is fixed when it opens). */
function packJobs(coreRoot: string, workspaceRoot: string, dir: string): JobDefinition[] {
  const inside = (p: string) => !path.relative(dir, p).startsWith("..") && !path.isAbsolute(path.relative(dir, p));
  return discoverJobDefinitions(coreRoot, workspaceRoot).jobs.filter((j) => inside(j.defDir));
}

export type SupervisorRequest = (workspaceRoot: string, urlPath: string) => Promise<{ status: number; timedOut?: boolean } | null>;

/** POST to the workspace supervisor's control port (ops/scripts/lib/service-supervisor.mjs); null when none runs. */
export const supervisorPost: SupervisorRequest = async (workspaceRoot, urlPath) => {
  const runDir = path.join(workspaceRoot, ".dodd", "run");
  let port: number | undefined;
  let token: string;
  try {
    port = JSON.parse(fs.readFileSync(path.join(runDir, "status.json"), "utf8"))?.supervisor?.controlPort;
    token = fs.readFileSync(path.join(runDir, "control-token"), "utf8").trim();
  } catch {
    return null;
  }
  if (!Number.isInteger(port) || !token) return null;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, { method: "POST", headers: { "x-dodd-supervisor-token": token }, signal: AbortSignal.timeout(20_000) });
    return { status: res.status };
  } catch (e) {
    // A role that takes long to become ready (a slow prepare) answers after the timeout: it was accepted.
    return (e as Error)?.name === "TimeoutError" ? { status: 0, timedOut: true } : null;
  }
};

export interface SwitchEffects {
  /** Per service: restarted (the role re-checked the gate), starting (accepted, not ready yet), no-role (starts at the
   *  next start), no-supervisor, failed. */
  services: { id: string; outcome: "restarted" | "starting" | "no-role" | "no-supervisor" | "failed" }[];
  /** Jobs whose fire that passed while the pack was off is recorded as skipped (switching on only). */
  skippedFires: string[];
  restartNote: string;
}

/**
 * What a switch does beyond the override, only when the pack's state actually changed (`wasActive` is its state
 * before the switch): restart its supervised services, and on an off -> on change settle its passed fires (as
 * switching one job on does; re-saving an active pack never swallows a real catch-up).
 */
export async function applySwitchEffects(
  coreRoot: string,
  workspaceRoot: string,
  id: string,
  wasActive: boolean,
  { settle, request = supervisorPost }: { settle: (jobs: JobDefinition[]) => string[]; request?: SupervisorRequest },
): Promise<SwitchEffects> {
  const row = packStates(coreRoot, workspaceRoot).find((p) => p.id === id);
  const active = row?.state === "active";
  const services: SwitchEffects["services"] = [];
  if (active === wasActive) return { services, skippedFires: [], restartNote: RESTART_NOTE };
  for (const sid of row ? packServiceIds(row.dir) : []) {
    const res = await request(workspaceRoot, `/restart/pack-${sid}`);
    services.push({ id: sid, outcome: !res ? "no-supervisor" : res.timedOut ? "starting" : res.status === 200 ? "restarted" : res.status === 404 ? "no-role" : "failed" });
  }
  let skippedFires: string[] = [];
  if (active && row) {
    try {
      skippedFires = settle(packJobs(coreRoot, workspaceRoot, row.dir));
    } catch {
      /* run state unavailable: the next start applies the catch-up policy */
    }
  }
  return { services, skippedFires, restartNote: RESTART_NOTE };
}
