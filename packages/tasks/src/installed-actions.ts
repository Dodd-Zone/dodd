import { createHash } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { ActionError, bindActionGrant } from "@dodd/core-lib/actions";
import { gatePacks, installedIdentity } from "@dodd/core-lib/pack-gate";
import type { ArtifactIdentity } from "@dodd/core-lib/pack-host";
import { resolveWorkspace } from "@dodd/core-lib/workspace";
import { taskActionContext, taskGetAction } from "./actions.ts";

type Candidate = Parameters<typeof gatePacks>[0]["modules"][number];

export type InstalledActionHost = {
  workspaceRoot: string;
  coreRoot: string;
  coreVersion: string;
  /** The host supplies fresh candidates from all its module roots. */
  readCandidates: (workspaceRoot: string) => Candidate[];
};

type InstalledTaskSubject = {
  packId: string;
  version: string;
  artifact: ArtifactIdentity;
  workspace: string;
};

export type InstalledTaskGrant = InstalledTaskSubject & {
  action: string;
  projects: readonly string[];
};

function physicalDirectory(dir: string): string {
  const physical = realpathSync.native(dir);
  if (!statSync(physical).isDirectory()) throw new Error("Expected a directory.");
  return physical;
}

/** Shared identity for the installed handle and its private grant store. */
export function installedTaskWorkspace(root: string) {
  const workspaceRoot = physicalDirectory(root);
  const workspace = resolveWorkspace(workspaceRoot, { DODD_HOME: workspaceRoot } as unknown as NodeJS.ProcessEnv);
  const paths = {
    contentDir: physicalDirectory(workspace.contentDir),
    stateDir: physicalDirectory(workspace.stateDir),
  };
  // Keep native path casing so distinct directories on a case-sensitive volume stay distinct.
  const key = createHash("sha256").update(JSON.stringify([paths.contentDir, paths.stateDir])).digest("hex");
  return { workspaceRoot, paths, key };
}

function resolveSubject(host: InstalledActionHost, packId: string) {
  try {
    const { workspaceRoot, paths, key } = installedTaskWorkspace(host.workspaceRoot);
    const gate = gatePacks({
      workspaceRoot,
      coreRoot: host.coreRoot,
      coreVersion: host.coreVersion,
      modules: host.readCandidates(workspaceRoot),
    });
    const match = gate.decisions.find(({ held, folder }) =>
      !held && folder.state === "active" && folder.idSource === "manifest" && folder.id === packId);
    const folder = match?.folder;
    if (!folder?.manifest) return null;
    const artifact = folder.artifact ?? installedIdentity(folder.dir, folder.manifest);
    if (!artifact) return null;
    const subject: InstalledTaskSubject = { packId, version: folder.manifest.version, artifact, workspace: key };
    return { subject, paths };
  } catch {
    return null;
  }
}

/** Read the subject for a host-issued grant. Only the task handle reaches the pack. */
export function installedTaskSubject(host: InstalledActionHost, packId: string): InstalledTaskSubject | null {
  return resolveSubject(host, packId)?.subject ?? null;
}

function sameSubject(a: InstalledTaskSubject, b: InstalledTaskSubject): boolean {
  return a.packId === b.packId && a.version === b.version && a.workspace === b.workspace &&
    a.artifact.algorithm === b.artifact.algorithm && a.artifact.digest === b.artifact.digest &&
    a.artifact.bytes === b.artifact.bytes;
}

/**
 * The pack's task.get grant as it stands now: the gate must report the pack active and the stored
 * grant must name this action and the pack's current version, artifact and workspace. Any doubt is null.
 */
export function currentInstalledTaskGrant(
  host: InstalledActionHost,
  packId: string,
  readGrant: () => InstalledTaskGrant | null,
  /** The pack's subject, when the caller already resolved it for this request (null: not active). */
  resolved?: InstalledTaskSubject | null,
): { subject: InstalledTaskSubject; projects: string[] } | null {
  try {
    const current = resolved === undefined ? resolveSubject(host, packId) : resolved && { subject: resolved };
    if (!current) return null;
    const grant = readGrant();
    if (!grant || grant.action !== taskGetAction.metadata.id || !sameSubject(grant, current.subject)) return null;
    if (!Array.isArray(grant.projects) || grant.projects.some((project) => typeof project !== "string" || !project.length)) {
      return null;
    }
    return { subject: current.subject, projects: [...grant.projects] };
  } catch {
    return null;
  }
}

/**
 * Whether one pack MCP tool holds its own exposure grant (owner decision Q36) for the pack as the
 * gate sees it now: active, same version, artifact and workspace. Any doubt is false.
 */
export function currentInstalledToolGrant(
  host: InstalledActionHost,
  packId: string,
  tool: string,
  readToolGrant: () => (InstalledTaskSubject & { tool: string }) | null,
  /** The pack's subject, when the caller already resolved it for this request (null: not active). */
  resolved?: InstalledTaskSubject | null,
): boolean {
  try {
    const current = resolved === undefined ? resolveSubject(host, packId) : resolved && { subject: resolved };
    const grant = current ? readToolGrant() : null;
    return !!current && !!grant && grant.tool === tool && sameSubject(grant, current.subject);
  } catch {
    return false;
  }
}

/** Host-only binding for the existing task read. The grant source comes from the host. */
export function bindInstalledTaskGet(
  host: InstalledActionHost,
  packId: string,
  readGrant: () => InstalledTaskGrant | null,
) {
  const bound = resolveSubject(host, packId);
  if (!bound) {
    return Object.freeze({
      available: () => false,
      invoke: (_input: unknown): never => { throw new ActionError("out-of-scope"); },
    });
  }

  const { actor: _, ...context } = taskActionContext(bound.paths, null);
  const handle = bindActionGrant(taskGetAction, context, () => {
    const current = currentInstalledTaskGrant(host, packId, readGrant);
    if (!current || !sameSubject(current.subject, bound.subject)) return null;
    return {
      kind: "granted", id: packId, workspace: context.workspace,
      actions: [taskGetAction.metadata.id], projects: current.projects,
    };
  });

  return Object.freeze({
    available: handle.available,
    invoke(input: unknown) {
      try {
        return handle.invoke(input);
      } catch (error) {
        if (error instanceof ActionError && error.code === "unauthenticated") throw new ActionError("out-of-scope");
        throw error;
      }
    },
  });
}
